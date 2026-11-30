import assert from 'node:assert/strict';
import fs from 'node:fs';
import process from 'node:process';
import console from 'node:console';
import { URL } from 'node:url';
import { createConfigStore } from '/srv/flow-config/lib/store.mjs';
import { createValidator } from '/srv/flow-config/lib/validate.mjs';

const specs = JSON.parse(fs.readFileSync(new URL('./models.json', import.meta.url), 'utf8'));
const hosts = ['art.ravenhash.org', 'ai.ravenhash.org'];
const store = createConfigStore({ dataDir: '/var/lib/flow-config' });
const before = store.current(), config = globalThis.structuredClone(before.config);
const existing = config.models.filter(entry => specs.some(spec => entry.catalog?.model === spec.model));
assert.equal(existing.length, 0, 'Target catalog already exists; inspect before updating');
let group = config.catalogGroups.find(group => group.id === 'seedance25-backup');
if (!group) {
    group = { id: 'mofang-video', kind: 'video', label: 'Seedance 2.5 备用渠道', order: 30, scope: 'catalog', description: '' };
    config.catalogGroups.push(group);
}
const order = Math.max(0, ...config.models.filter(entry => entry.presentation?.routeGroup === group.id).map(entry => entry.presentation.routeOrder || 0)) + 1;
for (const [index, spec] of specs.entries()) config.models.push({
    id: 'ravenhash-video.mofang-' + (index ? 'nb' : 'n'), kind: 'video', label: spec.label, route: spec.label, channel: 'RavenHash视频', priority: 140,
    match: { model: ['^' + spec.model.replaceAll('.', '\\.') + '$'], endpoint: '^https://(?:art|ai)\\.ravenhash\\.org(?::443)?(?:/|$)' },
    catalog: { model: spec.model, hosts, enabled: true },
    presentation: { label: spec.label, routeLabel: spec.label, routeModelLabel: spec.model, routeGroup: group.id,
        routeGroupLabel: group.label, routeGroupOrder: group.order, routeOrder: order + index,
        routeGroupAlways: true, routeGroupScope: 'catalog', visible: true },
    parameters: { accepts: ['model', 'prompt', 'duration', 'seconds', 'ratio', 'aspect_ratio', 'resolution', 'images', 'image_urls', 'videos', 'video_urls', 'audio_urls'], required: ['model', 'prompt'] },
    options: { duration: { type: 'range', min: 4, max: 30, integer: true, default: 5, unit: 'second', field: 'duration' },
        ratio: { type: 'enum', values: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], default: '16:9', field: 'ratio' },
        resolutionTier: { type: 'fixed', value: spec.resolution, field: 'resolution' } },
    capabilities: { referenceImages: { supported: true, max: 30 }, referenceVideos: { supported: true, max: 10 },
        referenceAudios: { supported: true, max: 10 }, face: { supported: false }, webSearch: { supported: false },
        cameraFixed: { supported: false }, generatedAudio: { supported: false }, watermark: { supported: false } },
    parameterRules: { version: 1, rules: [] }, prompt: { required: true }, limits: { concurrency: 1 },
    pricing: { status: 'known', hosts, amount: spec.saleCny, currency: 'CNY', unit: 'request', kind: 'sale', source: 'Configured site sales price', updatedAt: new Date().toISOString() },
    notes: `${spec.resolution}；4-30秒；30图/10视频/10音频；${spec.saleCny}元/次`
});
if (config.catalogScope?.hosts && !config.catalogScope.hosts.includes('ai.ravenhash.org')) config.catalogScope.hosts.push('ai.ravenhash.org');
assert.deepEqual(config.models.slice(0, -2), before.config.models);
assert.ok(!config.models.slice(-2).some(entry => entry.catalog.hosts.includes('cart.ravenhash.org')));
const validator = await createValidator({ schemaPath: '/srv/flow-config/schema/model-config.schema.json' });
const checked = validator.validate(config); assert.equal(checked.ok, true, checked.errors.join('; '));
let saved = null;
if (process.argv.includes('--apply')) {
    assert.equal(store.current().name, before.name, 'CONFIG changed concurrently');
    const backup = `/var/lib/flow-config/operations/mofang-video-${Date.now()}`;
    fs.mkdirSync(backup, { mode: 0o700 }); fs.writeFileSync(backup + '/before.json', before.text, { mode: 0o600 });
    saved = store.save(config, { actor: 'codex', note: 'Add N/NB on art and ai only; CNY 8/20 per request' });
}
console.log(JSON.stringify({ applied: Boolean(saved), revision: saved?.revision, version: saved?.name, hosts,
    models: specs.map(spec => ({ model: spec.model, saleCny: spec.saleCny })) }));
