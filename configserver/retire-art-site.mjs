import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfigStore } from './lib/store.mjs';
import { createValidator } from './lib/validate.mjs';

const RETIRED = new Set(['art.ravenhash.org', 'cart.ravenhash.org']);
const LEGACY_TEMPLATES = new Set(['ravenhash-video.seedance-2.0', 'ravenhash-video.minimax-h3']);

export function retireArtSite(original) {
    const config = structuredClone(original);
    const archived = [], updated = [];
    config.models = config.models.filter(entry => {
        const hosts = entry.catalog?.hosts;
        if (LEGACY_TEMPLATES.has(entry.id) || hosts?.length && hosts.every(host => RETIRED.has(host))) {
            archived.push(entry);
            return false;
        }
        if (hosts?.some(host => RETIRED.has(host))) {
            entry.catalog.hosts = hosts.filter(host => !RETIRED.has(host));
            updated.push(entry.id);
        }
        if (entry.pricing?.hosts) {
            entry.pricing.hosts = entry.pricing.hosts.filter(host => !RETIRED.has(host));
            if (!entry.pricing.hosts.length) delete entry.pricing;
        }
        for (const field of ['salePrices', 'generationHealth', 'generationHealthTimings']) {
            if (!Array.isArray(entry[field])) continue;
            entry[field] = entry[field].filter(value => !RETIRED.has(value.host));
            if (!entry[field].length) delete entry[field];
        }
        return true;
    });
    // Empty managed scopes prevent older clients from reviving saved local routes.
    if (config.catalogMode === 'remote') {
        const scope = config.catalogScope || { hosts: [], kinds: ['video'] };
        config.catalogScope = { ...scope, hosts: [...new Set([...scope.hosts, ...RETIRED])] };
        const scopes = config.catalogScopes || [scope];
        config.catalogScopes = scopes.map(value => ({ ...value, hosts: value.hosts.filter(host => !RETIRED.has(host)) }))
            .filter(value => value.hosts.length);
        config.catalogScopes.push({ hosts: [...RETIRED], kinds: ['image', 'video', 'text'] });
    }
    const retiredGroups = new Set(archived.map(entry => entry.presentation?.routeGroup).filter(Boolean));
    const retainedGroups = new Set(config.models.map(entry => entry.presentation?.routeGroup).filter(Boolean));
    if (config.catalogGroups) config.catalogGroups = config.catalogGroups.filter(group =>
        !retiredGroups.has(group.id) || retainedGroups.has(group.id));
    for (const [kind, id] of Object.entries(config.defaultModels || {})) {
        if (archived.some(entry => entry.id === id)) delete config.defaultModels[kind];
    }
    return { config, archived, updated };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const dataDir = process.env.CONFIG_DATA_DIR || '/var/lib/flow-config';
    const root = path.dirname(fileURLToPath(import.meta.url));
    const store = createConfigStore({ dataDir });
    const before = store.current();
    assert.ok(before, 'Current CONFIG is unavailable');
    const { config, archived, updated } = retireArtSite(before.config);
    const validator = await createValidator({ schemaPath: path.join(root, 'schema/model-config.schema.json') });
    const validation = validator.validate(config);
    assert.ok(validation.ok, validation.errors.join('; '));
    const changed = JSON.stringify(config) !== JSON.stringify(before.config);
    let saved, receipt;
    if (process.argv.includes('--apply') && changed) {
        assert.ok(validator.mode === 'schema' || process.env.ALLOW_DEGRADED_VALIDATOR === '1',
            'Refusing to publish with degraded validator; install ajv or set ALLOW_DEGRADED_VALIDATOR=1');
        assert.equal(store.current().name, before.name, 'CONFIG changed concurrently');
        receipt = path.join(dataDir, 'operations', `retire-art-${Date.now()}`);
        fs.mkdirSync(receipt, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(receipt, 'before.json'), before.text, { mode: 0o600 });
        fs.writeFileSync(path.join(receipt, 'archived-models.json'), JSON.stringify(archived, null, 2), { mode: 0o600 });
        saved = store.save(config, { actor: 'codex', note: 'Temporarily retire art catalog bindings; preserve New API and independent providers' });
        assert.ok(store.current().config.models.every(entry => !entry.catalog?.hosts.some(host => RETIRED.has(host))));
    }
    const result = { applied: Boolean(saved), changed, revision: saved?.revision || before.config.revision,
        archived: archived.map(entry => entry.id), updated, receipt, modelCount: config.models.length };
    if (receipt) fs.writeFileSync(path.join(receipt, 'receipt.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
    console.log(JSON.stringify(result));
}
