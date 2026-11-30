const Ajv = require('ajv');
const { createHash } = require('node:crypto');
const { ACCOUNT_TOOL_DEFINITIONS } = require('../shared/account-tools.cjs');

const KINDS = ['image', 'video', 'text'];
const MESSAGES = Object.freeze({
    INVALID_ARGUMENTS: '账号操作参数无效',
    ACCOUNT_CONFIG_UNAVAILABLE: '本机账号配置暂时无法读取',
    ACCOUNT_CONFIG_CONFLICT: '账号配置已变化，请重新读取后操作',
    ACCOUNT_NOT_FOUND: '所选账号已不存在，请重新读取账号列表',
    ACCOUNT_MODEL_UNAVAILABLE: '所选模型未通过账号权限核验，或当前已停用，请先刷新模型权限',
    ACCOUNT_UNAVAILABLE: '所选账号未启用、缺少 Key 或地址不可用',
    ACCOUNT_VERIFY_FAILED: '模型权限核验失败，原账号配置已保留',
    ACCOUNT_COMMIT_FAILED: '账号配置未能确认保存，请重新读取配置状态',
    MODEL_CONFIG_UNAVAILABLE: '当前模型目录尚未就绪，请刷新 CONFIG 后重试'
});
const COMMIT_CODES = new Set(['ACCOUNT_CONFIG_CONFLICT', 'ACCOUNT_MODEL_UNAVAILABLE', 'ACCOUNT_NOT_FOUND', 'ACCOUNT_COMMIT_FAILED']);
const validators = new Map(ACCOUNT_TOOL_DEFINITIONS.map(definition => [definition.name,
    new Ajv({ allErrors: true }).compile(definition.inputSchema)]));
const modules = Promise.all([import('../shared/model-catalog.mjs'), import('../src/provider-capabilities.js'),
    import('../shared/video-generation-availability.mjs')]).then(parts => Object.assign({}, ...parts));

const fail = (code, status = 400) => Object.assign(new Error(MESSAGES[code]), { code, status, publicMessage: MESSAGES[code] });
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const secretsOf = config => config.providers.map(provider => provider?.apiKey).filter(value => typeof value === 'string' && value.length > 0);

function publicText(value, secrets, limit = 200) {
    let text = typeof value === 'string' ? value : '';
    for (const secret of secrets) {
        text = text.split(secret).join('[credential omitted]').split(encodeURIComponent(secret)).join('[credential omitted]');
    }
    return text.replace(/\b(?:sk-|oc_live_)[A-Za-z0-9_-]+/g, '[credential omitted]')
        .replace(/\b(?:Bearer|Basic)\s+[^\s]+/gi, '[credential omitted]').slice(0, limit);
}

function endpointUrl(provider) {
    try {
        const url = new URL(provider.endpoint);
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
    } catch { return null; }
}

function verifiedAt(provider) {
    const time = Date.parse(provider?.modelAvailability?.checkedAt);
    return Array.isArray(provider?.modelAvailability?.models) && Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function validateInput(action, input) {
    if (!validators.get(`flow_canvas.account.${action}`)?.(input)) throw fail('INVALID_ARGUMENTS');
}

class AccountConfigService {
    constructor({ loadConfig, loadModelConfig, fetchModels, commit, now = Date.now } = {}) {
        if (![loadConfig, loadModelConfig, fetchModels, commit, now].every(value => typeof value === 'function')) {
            throw new TypeError('AccountConfigService requires configuration readers, a model verifier and a renderer commit callback');
        }
        Object.assign(this, { loadConfig, loadModelConfig, fetchModels, commit, now });
    }

    async readConfig() {
        try {
            const config = structuredClone(await this.loadConfig());
            if (!config || !Array.isArray(config.providers) || !Number.isSafeInteger(config.revision) || config.revision < 0) throw new Error();
            return config;
        } catch { throw fail('ACCOUNT_CONFIG_UNAVAILABLE', 503); }
    }

    async readCatalog() {
        try {
            const config = structuredClone(await this.loadModelConfig());
            if (!config || !Array.isArray(config.models)) throw new Error();
            return config;
        } catch { throw fail('MODEL_CONFIG_UNAVAILABLE', 503); }
    }

    account(config, id, revision) {
        if (config.revision !== revision) throw fail('ACCOUNT_CONFIG_CONFLICT', 409);
        const matches = config.providers.filter(provider => provider?.id === id);
        if (matches.length !== 1) throw fail('ACCOUNT_NOT_FOUND', 404);
        return matches[0];
    }

    async requireAvailable(provider) {
        const helpers = await modules;
        if (typeof provider.apiKey !== 'string' || !provider.apiKey.trim() || !endpointUrl(provider)
            || provider.enabled === false || provider.relayAccount?.enabled === false || provider.relayAccount?.selected === false
            || helpers.isRetiredProvider(provider)) throw fail('ACCOUNT_UNAVAILABLE');
    }

    async allowedProviders(config, provider) {
        const helpers = await modules;
        if (!verifiedAt(provider)) return [];
        return helpers.expandCatalogProviders(config, [provider]).filter(option => {
            const kind = helpers.inferProviderCapability(option);
            return kind !== 'text' || helpers.canUseTextProvider(option);
        }).filter(option => helpers.inferProviderCapability(option) !== 'video' || helpers.isVideoGenerationAvailable(option, config));
    }

    async project(config, catalog, kind) {
        const helpers = await modules;
        const secrets = secretsOf(config);
        const defaults = Object.fromEntries(KINDS.map(key => [key,
            publicText(config.globalConfig?.[`${key}ProviderId`], secrets, 400) || null]));
        const accounts = [];
        for (const provider of config.providers) {
            if (!provider || typeof provider.id !== 'string') continue;
            const capability = helpers.inferProviderCapability(provider);
            if (kind && capability !== kind) continue;
            const url = endpointUrl(provider);
            let models = [];
            try { await this.requireAvailable(provider); models = (await this.allowedProviders(catalog, provider)).map(option => option.model); }
            catch (error) { if (error.code !== 'ACCOUNT_UNAVAILABLE') throw error; }
            accounts.push({ id: publicText(provider.id, secrets), name: publicText(provider.name, secrets, 120), kind: capability,
                endpoint: url ? publicText(url.origin + url.pathname, secrets, 2048) : '',
                models: [...new Set(models.map(model => publicText(model, secrets)))], verifiedAt: verifiedAt(provider),
                selected: KINDS.some(key => config.globalConfig?.[`${key}ProviderId`] === provider.id
                    || String(config.globalConfig?.[`${key}ProviderId`] || '').startsWith(`${provider.id}::model:`)) });
        }
        return { revision: config.revision, defaults, accounts };
    }

    async list(input = {}) {
        validateInput('list', input);
        const [config, catalog] = await Promise.all([this.readConfig(), this.readCatalog()]);
        return this.project(config, catalog, input.kind);
    }

    async sendCommit(command) {
        let result;
        try { result = await this.commit(structuredClone(command)); }
        catch (error) { throw fail(COMMIT_CODES.has(error?.code) ? error.code : 'ACCOUNT_COMMIT_FAILED', error?.code === 'ACCOUNT_CONFIG_CONFLICT' ? 409 : 503); }
        if (result !== undefined && result?.success !== true && result?.ok !== true) {
            const code = COMMIT_CODES.has(result?.code) ? result.code : 'ACCOUNT_COMMIT_FAILED';
            throw fail(code, code === 'ACCOUNT_CONFIG_CONFLICT' ? 409 : 503);
        }
    }

    async verify(input) {
        validateInput('verify', input);
        const before = await this.readConfig();
        const provider = this.account(before, input.accountId, input.baseRevision);
        await this.requireAvailable(provider);
        const identity = fingerprint(provider);
        let result;
        try { result = await this.fetchModels(structuredClone(provider)); }
        catch { throw fail('ACCOUNT_VERIFY_FAILED', 502); }
        const values = Array.isArray(result) ? result : result?.success === true ? result.models : null;
        const secrets = secretsOf(before);
        if (!Array.isArray(values) || values.length > 5000 || values.some(value => typeof value !== 'string'
            || !/^\S{1,200}$/.test(value) || secrets.some(secret => value.includes(secret)) || /^(?:sk-|oc_live_)/.test(value))) {
            throw fail('ACCOUNT_VERIFY_FAILED', 502);
        }
        const models = [...new Set(values)].sort();
        const latest = await this.readConfig();
        if (fingerprint(this.account(latest, input.accountId, input.baseRevision)) !== identity) throw fail('ACCOUNT_CONFIG_CONFLICT', 409);
        const checkedAt = new Date(this.now()).toISOString();
        await this.sendCommit({ action: 'verify', accountId: provider.id, models, checkedAt, baseRevision: input.baseRevision });
        const saved = await this.readConfig();
        const savedProvider = saved.providers.find(account => account?.id === provider.id);
        if (saved.revision < input.baseRevision || savedProvider?.apiKey !== provider.apiKey || savedProvider?.endpoint !== provider.endpoint
            || JSON.stringify(savedProvider?.modelAvailability?.models) !== JSON.stringify(models)
            || verifiedAt(savedProvider) !== checkedAt) throw fail('ACCOUNT_COMMIT_FAILED', 503);
        return this.project(saved, await this.readCatalog());
    }

    async select(input) {
        validateInput('select', input);
        const before = await this.readConfig();
        const provider = this.account(before, input.accountId, input.baseRevision);
        await this.requireAvailable(provider);
        const helpers = await modules;
        const catalog = await this.readCatalog();
        const selected = (await this.allowedProviders(catalog, provider))
            .find(option => option.model === input.model && helpers.inferProviderCapability(option) === input.kind);
        if (!selected) throw fail('ACCOUNT_MODEL_UNAVAILABLE');
        const latest = await this.readConfig();
        if (fingerprint(this.account(latest, input.accountId, input.baseRevision)) !== fingerprint(provider)) throw fail('ACCOUNT_CONFIG_CONFLICT', 409);
        const current = (await this.allowedProviders(await this.readCatalog(), provider))
            .find(option => option.id === selected.id && option.model === input.model && helpers.inferProviderCapability(option) === input.kind);
        if (!current) throw fail('ACCOUNT_MODEL_UNAVAILABLE');
        await this.sendCommit({ action: 'select', accountId: provider.id, model: input.model, kind: input.kind,
            providerId: selected.id, baseRevision: input.baseRevision });
        const saved = await this.readConfig();
        const savedProvider = saved.providers.find(account => account?.id === provider.id);
        if (saved.revision < input.baseRevision || saved.globalConfig?.[`${input.kind}ProviderId`] !== selected.id
            || savedProvider?.apiKey !== provider.apiKey || savedProvider?.endpoint !== provider.endpoint) throw fail('ACCOUNT_COMMIT_FAILED', 503);
        return this.project(saved, await this.readCatalog());
    }

    async execute(name, input = {}) {
        const action = String(name || '').replace(/^flow_canvas\.account\./, '');
        if (!['list', 'verify', 'select'].includes(action) || name !== `flow_canvas.account.${action}`) throw fail('INVALID_ARGUMENTS');
        return this[action](input);
    }
}

module.exports = { AccountConfigService };
