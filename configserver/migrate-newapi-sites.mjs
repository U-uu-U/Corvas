import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createConfigStore } from './lib/store.mjs';
import { createValidator } from './lib/validate.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const AI = 'ai.ravenhash.org', CART = 'cart.ravenhash.org';
const exact = value => '^' + value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';

export function migrateNewApiSites(original, pricing) {
    assert.ok(Array.isArray(pricing?.data) && pricing.success === true, 'New API catalog unavailable');
    const config = structuredClone(original);
    const legacyScope = config.catalogScope || { hosts: [], kinds: ['video'] };
    const previousScopes = config.catalogScopes || [legacyScope];
    config.catalogScope = { ...legacyScope, hosts: [...new Set([...legacyScope.hosts.filter(host => host !== CART), AI])] };
    // The legacy envelope cannot express per-host kinds. Preserve its original
    // boundary while newer clients opt New API into all three capabilities.
    config.catalogScopes = previousScopes.map(scope => ({ ...scope,
        hosts: scope.hosts.filter(host => host !== CART && host !== AI) })).filter(scope => scope.hosts.length);
    config.catalogScopes.push({ hosts: [AI], kinds: ['image', 'video', 'text'] });
    config.models = config.models.filter(entry => !(entry.catalog?.hosts?.length && entry.catalog.hosts.every(host => host === CART)));
    for (const entry of config.models) {
        if (entry.catalog) entry.catalog.hosts = entry.catalog.hosts.filter(host => host !== CART);
        if (entry.pricing?.hosts) {
            entry.pricing.hosts = entry.pricing.hosts.filter(host => host !== CART);
            if (!entry.pricing.hosts.length) delete entry.pricing;
        }
        for (const field of ['salePrices', 'generationHealth', 'generationHealthTimings']) delete entry[field];
    }
    const template = config.models.find(entry => entry.catalog?.model === 'gpt-image-2');
    const added = [];
    for (const row of pricing.data) {
        const model = row.model_name;
        assert.ok(typeof model === 'string' && /^\S{1,200}$/.test(model), 'Invalid model name');
        if (config.models.some(entry => entry.catalog?.model === model && entry.catalog.hosts.includes(AI))) continue;
        const image = model === 'gpt-image-2.5-flare';
        if (!image && (!row.supported_endpoint_types?.includes('openai') || row.supported_endpoint_types.includes('openai-video') || row.supported_endpoint_types.includes('image-generation') || model === 'mj_imagine')) continue;
        const entry = image ? structuredClone(template) : {
            kind: 'text', parameters: { accepts: ['model', 'messages', 'tools', 'stream'], required: ['model', 'messages'] },
            prompt: { required: false }, notes: 'New API 已启用模型；可用范围以用户所选 API Key 的权限为准。'
        };
        assert.ok(entry, 'Image template missing');
        Object.assign(entry, { id: `newapi.${image ? 'image' : 'text'}.${model}`, label: model, channel: 'New API', route: 'New API', priority: 160,
            match: { model: [exact(model)], endpoint: '^https://ai\\.ravenhash\\.org(?::443)?(?:/|$)' },
            catalog: { model, hosts: [AI], enabled: true },
            presentation: { label: model, visible: true,
                ...(!image ? { routeGroup: 'newapi-text', routeGroupLabel: 'New API 文字模型', routeLabel: model,
                    routeGroupScope: 'catalog', routeGroupAlways: true, routeGroupOrder: 0, routeOrder: added.length } : {}) } });
        delete entry.pricing;
        config.models.push(entry); added.push(model);
    }
    config.catalogGroups ||= [];
    if (!config.catalogGroups.some(group => group.id === 'newapi-text')) config.catalogGroups.push({ id: 'newapi-text',
        kind: 'text', label: 'New API 文字模型', scope: 'catalog', order: 0 });
    for (const [kind, id] of Object.entries(config.defaultModels || {})) {
        if (!config.models.some(entry => entry.id === id && entry.catalog?.enabled !== false)) delete config.defaultModels[kind];
    }
    return { config, added };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const dataDir = process.env.CONFIG_DATA_DIR || '/var/lib/flow-config';
    const store = createConfigStore({ dataDir });
    const before = store.current();
    const response = await fetch('https://ai.ravenhash.org/api/pricing', { signal: AbortSignal.timeout(20000) });
    assert.ok(response.ok, 'New API pricing unavailable');
    const { config, added } = migrateNewApiSites(before.config, await response.json());
    const validator = await createValidator({ schemaPath: path.join(root, 'schema/model-config.schema.json') });
    const result = validator.validate(config); assert.ok(result.ok, result.errors.join('; '));
    let saved;
    if (process.argv.includes('--apply')) {
        assert.ok(validator.mode === 'schema' || process.env.ALLOW_DEGRADED_VALIDATOR === '1',
            'Refusing to publish with degraded validator; install ajv or set ALLOW_DEGRADED_VALIDATOR=1');
        assert.equal(store.current().name, before.name, 'CONFIG changed concurrently');
        const backup = path.join(dataDir, 'operations', `newapi-sites-${Date.now()}`);
        fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(backup, 'before.json'), before.text, { mode: 0o600 });
        const priceFile = path.join(dataDir, 'admin-model-prices.json');
        let nextPrices = null;
        if (fs.existsSync(priceFile)) {
            fs.copyFileSync(priceFile, path.join(backup, 'admin-model-prices.json'));
            const prices = JSON.parse(fs.readFileSync(priceFile, 'utf8'));
            prices.sites = prices.sites.filter(site => site.host !== CART);
            nextPrices = prices;
        }
        saved = store.save(config, { actor: 'codex', note: 'Retire cart from active catalog; add enabled New API image and text models' });
        if (nextPrices) {
            const tmp = `${priceFile}.${process.pid}.${Date.now()}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(nextPrices), { mode: 0o600 });
            fs.renameSync(tmp, priceFile);
        }
    }
    console.log(JSON.stringify({ applied: Boolean(saved), revision: saved?.revision, added,
        counts: Object.fromEntries(['image', 'video', 'text'].map(kind => [kind, config.models.filter(entry => entry.kind === kind && entry.catalog?.hosts.includes(AI)).length])) }));
}
