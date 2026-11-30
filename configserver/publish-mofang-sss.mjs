import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfigStore } from './lib/store.mjs';
import { createValidator } from './lib/validate.mjs';

const OLD = new Set(['sd2.5-n-480p', 'sd2.5-n', 'sd2.5-nb']);
const MODEL = 'sd2.5-sss';
export function addMofangSss(original) {
    const config = structuredClone(original);
    assert.ok(config.models.filter(entry => OLD.has(entry.catalog?.model)).every(entry => entry.catalog.enabled === false),
        'Disable the old models with catalog-control before publishing SSS');
    const template = config.models.find(entry => entry.catalog?.model === 'sd2.5-n' && entry.catalog.hosts.includes('ai.ravenhash.org'));
    assert.ok(template, 'Expected the reviewed New API 720p template');
    assert.ok(!config.models.some(entry => entry.catalog?.model === MODEL), 'SSS already exists; review before replacing');
    const entry = structuredClone(template);
    Object.assign(entry, { id: 'newapi.video.sd2.5-sss', label: 'Seedance 2.5 SSS', channel: 'New API', route: 'Seedance 2.5 SSS',
        match: { model: ['^sd2\\.5-sss$'], endpoint: '^https://ai\\.ravenhash\\.org(?::443)?(?:/|$)' },
        catalog: { model: MODEL, hosts: ['ai.ravenhash.org'], enabled: true },
        presentation: { ...entry.presentation, label: 'Seedance 2.5 SSS', routeLabel: 'Seedance 2.5 SSS',
            routeModelLabel: MODEL, visible: true, routeOrder: 0 },
        options: { ...entry.options, duration: { type: 'range', min: 5, max: 30, integer: true, default: 5, unit: 'second', field: 'duration' },
            resolutionTier: { type: 'fixed', value: '720p', field: 'resolution' } },
        pricing: { status: 'known', hosts: ['ai.ravenhash.org'], amount: 6.5, currency: 'CNY', unit: 'request', kind: 'sale',
            source: 'New API configured model price', updatedAt: new Date().toISOString() },
        notes: '720p；5-30秒；最多30图/10视频/10音频；6.5元/条。' });
    for (const field of ['salePrices', 'generationHealth', 'generationHealthTimings']) delete entry[field];
    config.models.push(entry);
    const previousDefault = config.models.find(model => model.id === config.defaultModels?.video);
    if (OLD.has(previousDefault?.catalog?.model)) config.defaultModels.video = entry.id;
    return config;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const root = path.dirname(fileURLToPath(import.meta.url));
    const dataDir = process.env.CONFIG_DATA_DIR || '/var/lib/flow-config';
    const store = createConfigStore({ dataDir });
    const before = store.current();
    const config = addMofangSss(before.config);
    const validator = await createValidator({ schemaPath: path.join(root, 'schema/model-config.schema.json') });
    const validation = validator.validate(config);
    assert.ok(validation.ok, validation.errors.join('; '));
    const response = await fetch('https://ai.ravenhash.org/api/pricing', { signal: AbortSignal.timeout(20000) });
    assert.ok(response.ok);
    const pricing = await response.json();
    const row = pricing.data.find(row => row.model_name === MODEL);
    assert.ok(row && row.model_price === 6.5 && row.enable_groups.includes('Seedance 2.5 N-NB'));
    assert.ok(!pricing.data.some(row => OLD.has(row.model_name)), 'Old relay models are still active');
    let saved, backup;
    if (process.argv.includes('--apply')) {
        assert.ok(validator.mode === 'schema' || process.env.ALLOW_DEGRADED_VALIDATOR === '1',
            'Refusing to publish with degraded validator; install ajv or set ALLOW_DEGRADED_VALIDATOR=1');
        assert.equal(store.current().name, before.name, 'CONFIG changed concurrently');
        backup = path.join(dataDir, 'operations', `mofang-sss-${Date.now()}`);
        fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(backup, 'before.json'), before.text, { mode: 0o600 });
        saved = store.save(config, { actor: 'codex', note: 'Publish sd2.5-sss 720p / 5-30s at CNY 6.5; old N tiers remain disabled' });
    }
    console.log(JSON.stringify({ applied: Boolean(saved), revision: saved?.revision || before.config.revision,
        model: MODEL, saleCny: 6.5, backup }));
}
