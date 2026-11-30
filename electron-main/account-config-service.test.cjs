const test = require('node:test');
const assert = require('node:assert/strict');
const Ajv = require('ajv');
const { AccountConfigService } = require('./account-config-service.cjs');
const { ACCOUNT_TOOL_DEFINITIONS, ACCOUNT_TOOLS_VERSION } = require('../shared/account-tools.cjs');

const KEY = 'sk-fixture-credential-one-only';
const CHECKED_AT = '2026-10-26T01:00:00.000Z';
const clone = value => structuredClone(value);
const entry = (model, kind = 'image', patch = {}) => ({ id: `catalog.${model}`, kind,
    catalog: { model, hosts: ['ai.ravenhash.org'], enabled: true }, ...patch });
const account = (id, model, patch = {}) => ({ id, name: id, capability: 'image', type: 'openai',
    endpoint: 'https://ai.ravenhash.org/v1', model, apiKey: KEY, modelCatalog: 'remote',
    modelAvailability: { models: [model], checkedAt: CHECKED_AT }, ...patch });

function harness() {
    const h = {
        config: { revision: 7, providers: [account('gpt', 'gpt-image-2'), account('mj', 'mj_imagine', { apiKey: 'sk-mj-fixture-secret' })],
            globalConfig: { imageProviderId: 'mj::model:gpt-image-2', unrelated: 'keep' } },
        catalog: { catalogMode: 'remote', catalogScope: { hosts: ['ai.ravenhash.org'], kinds: ['image', 'video', 'text'] },
            models: [entry('gpt-image-2'), entry('gpt-image-2.5-sunburst'), entry('mj_imagine'), entry('video', 'video')] },
        fetches: [], commits: [], models: ['gpt-image-2.5-sunburst', 'gpt-image-2'],
        fetchModels: async provider => { h.fetches.push(clone(provider)); return { success: true, models: h.models }; },
        commit: async command => {
            if (h.config.revision !== command.baseRevision) throw Object.assign(new Error('private conflict detail'), { code: 'ACCOUNT_CONFIG_CONFLICT' });
            h.commits.push(clone(command));
            const provider = h.config.providers.find(provider => provider.id === command.accountId);
            if (command.action === 'verify') provider.modelAvailability = { models: command.models, checkedAt: command.checkedAt };
            else h.config.globalConfig[`${command.kind}ProviderId`] = command.providerId;
            h.config.revision++;
            return { success: true };
        }
    };
    h.service = new AccountConfigService({ loadConfig: () => h.config, loadModelConfig: () => h.catalog,
        fetchModels: provider => h.fetchModels(provider), commit: command => h.commit(command), now: () => Date.parse(CHECKED_AT) + 60000 });
    return h;
}

test('account tools expose bounded schemas without credential or endpoint mutation fields', () => {
    assert.equal(ACCOUNT_TOOLS_VERSION, 1);
    assert.equal(ACCOUNT_TOOL_DEFINITIONS[0].annotations.readOnlyHint, true);
    for (const definition of ACCOUNT_TOOL_DEFINITIONS) {
        assert.equal(definition.inputSchema.additionalProperties, false);
        assert.equal(definition.inputSchema.properties.apiKey, undefined);
        assert.equal(definition.inputSchema.properties.endpoint, undefined);
        const validate = new Ajv().compile(definition.inputSchema);
        assert.equal(validate({ apiKey: KEY, endpoint: 'https://attacker.example' }), false);
    }
});

test('listing only returns explicit metadata and verified model choices, never keys or private URL components', async () => {
    const h = harness();
    h.config.providers[0].name = 'GPT ' + KEY;
    h.config.providers[0].endpoint += '?key=' + KEY + '#private';
    h.config.providers[0].private = { secret: KEY };
    h.config.providers.push(account('unverified', 'gpt-image-2', { modelAvailability: undefined }));
    h.config.providers.push(account('text', 'chat', { capability: 'text' }));
    const result = await h.service.list({ kind: 'image' });
    assert.equal(result.revision, 7);
    assert.equal(result.accounts.length, 3);
    assert.equal(result.accounts[0].endpoint, 'https://ai.ravenhash.org/v1');
    assert.deepEqual(result.accounts[0].models, ['gpt-image-2']);
    assert.deepEqual(result.accounts[1].models, ['mj_imagine']);
    assert.deepEqual(result.accounts[2].models, []);
    assert.equal(result.accounts[2].verifiedAt, null);
    assert.equal(result.accounts[1].selected, true);
    assert.doesNotMatch(JSON.stringify(result), /sk-|private|\?key|apiKey/);
    assert.equal(h.fetches.length, 0);
    assert.equal(h.commits.length, 0);
});

test('wrong-key and unverified model selections fail before any commit or network call', async () => {
    const h = harness();
    const original = clone(h.config);
    await assert.rejects(h.service.select({ accountId: 'mj', model: 'gpt-image-2', kind: 'image', baseRevision: 7 }), { code: 'ACCOUNT_MODEL_UNAVAILABLE' });
    h.config.providers[0].modelAvailability = undefined;
    await assert.rejects(h.service.select({ accountId: 'gpt', model: 'gpt-image-2', kind: 'image', baseRevision: 7 }), { code: 'ACCOUNT_MODEL_UNAVAILABLE' });
    assert.equal(h.commits.length, 0);
    assert.equal(h.fetches.length, 0);
    assert.deepEqual(h.config.globalConfig, original.globalConfig);
});

test('select commits the expanded provider identity and preserves all credentials and unrelated defaults', async () => {
    const h = harness();
    const originalProviders = clone(h.config.providers);
    const result = await h.service.select({ accountId: 'gpt', model: 'gpt-image-2', kind: 'image', baseRevision: 7 });
    assert.deepEqual(h.commits, [{ action: 'select', accountId: 'gpt', model: 'gpt-image-2', kind: 'image',
        providerId: 'gpt::model:gpt-image-2', baseRevision: 7 }]);
    assert.equal(result.defaults.image, 'gpt::model:gpt-image-2');
    assert.equal(result.revision, 8);
    assert.deepEqual(h.config.providers, originalProviders);
    assert.equal(h.config.globalConfig.unrelated, 'keep');
    assert.equal(h.fetches.length, 0);
});

test('verification uses the existing account, commits only sanitized permissions, and keeps the default selection', async () => {
    const h = harness();
    const result = await h.service.verify({ accountId: 'gpt', baseRevision: 7 });
    assert.equal(h.fetches[0].apiKey, KEY);
    assert.equal(h.fetches[0].endpoint, 'https://ai.ravenhash.org/v1');
    assert.deepEqual(h.commits[0], { action: 'verify', accountId: 'gpt', models: ['gpt-image-2', 'gpt-image-2.5-sunburst'],
        checkedAt: '2026-10-26T01:01:00.000Z', baseRevision: 7 });
    assert.equal(result.defaults.image, 'mj::model:gpt-image-2');
    assert.equal(h.config.providers.length, 2);
    assert.doesNotMatch(JSON.stringify(result), /sk-|apiKey/);
    assert.doesNotMatch(JSON.stringify(h.commits), /sk-|apiKey|endpoint/);
});

test('stale revisions and unsupported input cannot refresh or import credentials', async () => {
    const h = harness();
    for (const action of ['verify', 'select']) {
        const input = { accountId: 'gpt', baseRevision: 6, ...(action === 'select' ? { model: 'gpt-image-2', kind: 'image' } : {}) };
        await assert.rejects(h.service[action](input), { code: 'ACCOUNT_CONFIG_CONFLICT' });
    }
    await assert.rejects(h.service.verify({ accountId: 'gpt', baseRevision: 7, apiKey: 'sk-new-key' }), { code: 'INVALID_ARGUMENTS' });
    await assert.rejects(h.service.verify({ accountId: 'gpt', baseRevision: 7, endpoint: 'https://attacker.example' }), { code: 'INVALID_ARGUMENTS' });
    await assert.rejects(h.service.verify({ accountId: 'new-account', baseRevision: 7 }), { code: 'ACCOUNT_NOT_FOUND' });
    assert.equal(h.fetches.length, 0);
    assert.equal(h.commits.length, 0);
});

test('network failures and malformed model responses preserve saved permissions and conceal raw errors', async () => {
    for (const response of [null, { success: false, error: KEY }, { success: true, models: [KEY] }, { success: true, models: ['bad model'] }]) {
        const h = harness(), before = clone(h.config);
        h.fetchModels = async () => { if (response === null) throw new Error('secret ' + KEY); return response; };
        await assert.rejects(h.service.verify({ accountId: 'gpt', baseRevision: 7 }), error =>
            error.code === 'ACCOUNT_VERIFY_FAILED' && !error.message.includes(KEY));
        assert.deepEqual(h.config, before);
        assert.equal(h.commits.length, 0);
    }
});

test('verification rejects account changes during the permission request, even if revision was not advanced', async () => {
    for (const mutate of [h => h.config.revision++, h => { h.config.providers[0].apiKey = 'changed'; },
        h => { h.config.providers[0].endpoint = 'https://different.example/v1'; }]) {
        const h = harness();
        h.fetchModels = async () => { mutate(h); return ['gpt-image-2']; };
        await assert.rejects(h.service.verify({ accountId: 'gpt', baseRevision: 7 }), { code: 'ACCOUNT_CONFIG_CONFLICT' });
        assert.equal(h.commits.length, 0);
    }
});

test('current call switches, hidden routes, capability and suspended accounts constrain selection', async () => {
    for (const mutate of [h => { h.catalog.models[0].catalog.enabled = false; },
        h => { h.catalog.models[0].presentation = { visible: false }; },
        h => { h.config.providers[0].capability = 'video'; }]) {
        const h = harness(); mutate(h);
        await assert.rejects(h.service.select({ accountId: 'gpt', model: 'gpt-image-2', kind: 'image', baseRevision: 7 }), { code: 'ACCOUNT_MODEL_UNAVAILABLE' });
        assert.equal(h.commits.length, 0);
    }
    const h = harness(); h.config.providers[0].relayAccount = { enabled: false };
    await assert.rejects(h.service.verify({ accountId: 'gpt', baseRevision: 7 }), { code: 'ACCOUNT_UNAVAILABLE' });
    assert.deepEqual((await h.service.list()).accounts[0].models, []);
});

test('commit failures preserve allowlisted causes and a false ACK cannot masquerade as a saved choice', async () => {
    const h = harness();
    h.commit = async () => { throw Object.assign(new Error(KEY), { code: 'ACCOUNT_CONFIG_CONFLICT' }); };
    await assert.rejects(h.service.select({ accountId: 'gpt', model: 'gpt-image-2', kind: 'image', baseRevision: 7 }), error =>
        error.code === 'ACCOUNT_CONFIG_CONFLICT' && !error.message.includes(KEY));
    h.commit = async () => ({ success: false, code: 'ACCOUNT_CONFIG_CONFLICT', error: KEY });
    await assert.rejects(h.service.select({ accountId: 'gpt', model: 'gpt-image-2', kind: 'image', baseRevision: 7 }), error =>
        error.code === 'ACCOUNT_CONFIG_CONFLICT' && error.status === 409 && !error.message.includes(KEY));
    h.commit = async () => ({ success: false, error: KEY });
    await assert.rejects(h.service.select({ accountId: 'gpt', model: 'gpt-image-2', kind: 'image', baseRevision: 7 }), { code: 'ACCOUNT_COMMIT_FAILED' });
    h.commit = async () => undefined;
    await assert.rejects(h.service.select({ accountId: 'gpt', model: 'gpt-image-2', kind: 'image', baseRevision: 7 }), { code: 'ACCOUNT_COMMIT_FAILED' });
});

test('empty verified permissions remove selectable models without inventing a fallback', async () => {
    const h = harness(); h.models = [];
    const result = await h.service.verify({ accountId: 'gpt', baseRevision: 7 });
    assert.deepEqual(result.accounts[0].models, []);
    await assert.rejects(h.service.select({ accountId: 'gpt', model: 'gpt-image-2', kind: 'image', baseRevision: 8 }), { code: 'ACCOUNT_MODEL_UNAVAILABLE' });
});
