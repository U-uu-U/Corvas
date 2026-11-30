import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNewApiIntegration, newApiHealthRecords, projectNewApiPrices } from './lib/newapi-integration.mjs';
import { projectCatalogForClient } from './lib/catalog-client-projection.mjs';
import { migrateNewApiSites } from './migrate-newapi-sites.mjs';
import { expandCatalogProviders } from '../shared/model-catalog.mjs';
import { getModelPresentation } from '../shared/model-presentation.mjs';
import health from './lib/generation-health-core.cjs';

test('New API prices use group multipliers and never replace expression billing with a guessed price', () => {
    const site = projectNewApiPrices({ success: true, group_ratio: { image: 3, video: 1 }, data: [
        { model_name: 'image', quota_type: 1, model_price: 0.06, enable_groups: ['image', 'private'] },
        { model_name: 'video', quota_type: 1, model_price: 8, enable_groups: ['video'] },
        { model_name: 'text', quota_type: 0, model_ratio: 37.5, billing_mode: 'tiered_expr', enable_groups: ['video'] }
    ] }, { usd_exchange_rate: 1 });
    assert.deepEqual(site.models.map(model => [model.status, model.prices.map(price => price.amount)]),
        [['known', [0.18]], ['known', [8]], ['unknown', []]]);
    assert.match(site.models[0].reason, /未公开分组/);
    const pricing = { ...site.models[0], host: site.host, kind: 'sale', source: 'fixture', updatedAt: site.checkedAt };
    delete pricing.model; delete pricing.active; delete pricing.reason;
    const entry = { salePrices: [pricing] };
    assert.equal(getModelPresentation(entry, { endpoint: 'https://ai.ravenhash.org/v1', relayAccount: { group: 'image' } }).price.amount, 0.18);
    assert.equal(getModelPresentation(entry, { endpoint: 'https://ai.ravenhash.org/v1', relayAccount: { group: 'private' } }).salePricing.status, 'unknown');
});

test('New API task statistics use terminal timestamps, exclude prompt rejections and ignore async submission latency', () => {
    const now = 1792406000000;
    const task = { task_id: 't1', properties: { origin_model_name: 'video' }, status: 'SUCCESS', submit_time: now / 1000 - 600, finish_time: now / 1000 - 300 };
    const records = newApiHealthRecords([task, { ...task, task_id: 't2', finish_time: 0 },
        { ...task, task_id: 't3', status: 'FAILURE', fail_reason: 'prompt violates content policy' }],
    [{ id: 1, type: 2, model_name: 'video', use_time: 1, created_at: now / 1000 - 1 }]);
    const metric = health.aggregateGenerationHealth({ records }, { now }).models[0];
    assert.equal(metric.successCount, 2);
    assert.equal(metric.durationSamples, 1);
    assert.equal(metric.averageSeconds, 300);
    assert.equal(metric.excludedCount, 1);
});

test('catalog migration preserves art rules, removes cart routes and adds actual New API models only', () => {
    const original = { catalogMode: 'remote', catalogScope: { hosts: ['art.ravenhash.org', 'cart.ravenhash.org'], kinds: ['video'] }, models: [
        { id: 'both', kind: 'video', catalog: { model: 'video', hosts: ['art.ravenhash.org', 'cart.ravenhash.org'], enabled: false }, options: { duration: { value: 7 } } },
        { id: 'retired', kind: 'video', catalog: { model: 'retired', hosts: ['cart.ravenhash.org'] } },
        { id: 'image', kind: 'image', catalog: { model: 'gpt-image-2', hosts: ['ai.ravenhash.org'] } }
    ] };
    const before = structuredClone(original);
    const { config, added } = migrateNewApiSites(original, { success: true, data: [
        { model_name: 'gpt-image-2.5-flare', supported_endpoint_types: ['image-generation'] },
        { model_name: 'text', supported_endpoint_types: ['openai'] },
        { model_name: 'unadapted-video', supported_endpoint_types: ['openai', 'openai-video'] }
    ] });
    assert.deepEqual(original, before);
    assert.deepEqual(added, ['gpt-image-2.5-flare', 'text']);
    assert.deepEqual(config.models[0].catalog, { model: 'video', hosts: ['art.ravenhash.org'], enabled: false });
    assert.deepEqual(config.models[0].options, original.models[0].options);
    assert.equal(config.models.some(entry => entry.id === 'retired'), false);
    const oldAccount = { id: 'saved-cart', endpoint: 'https://cart.ravenhash.org/v1', model: 'retired', apiKey: 'do-not-rebind' };
    assert.deepEqual(expandCatalogProviders(config, [oldAccount]), []);
    assert.deepEqual(expandCatalogProviders({}, [oldAccount]), []);
    assert.equal(oldAccount.apiKey, 'do-not-rebind');
    assert.deepEqual(config.catalogScope.kinds, ['video']);
    assert.deepEqual(config.catalogScopes, [
        { hosts: ['art.ravenhash.org'], kinds: ['video'] },
        { hosts: ['ai.ravenhash.org'], kinds: ['image', 'video', 'text'] }
    ]);
    assert.deepEqual(migrateNewApiSites(config, { success: true, data: [] }).config.catalogScopes, config.catalogScopes);
});

test('legacy clients receive compatible metadata and a retired-host scope that prevents local model resurrection', () => {
    const config = { catalogMode: 'remote', catalogScope: { hosts: ['art.ravenhash.org', 'ai.ravenhash.org'], kinds: ['video'] }, models: [{
        id: 'ai', catalog: { model: 'video', hosts: ['ai.ravenhash.org'] }, pricing: { amount: 8 },
        salePrices: [{ host: 'ai.ravenhash.org' }], generationHealth: [{ host: 'ai.ravenhash.org' }]
    }] };
    const legacy = projectCatalogForClient(config);
    assert.equal(legacy.models[0].salePrices, undefined);
    assert.equal(legacy.models[0].generationHealth, undefined);
    assert.equal(legacy.models[0].pricing.amount, 8);
    assert.ok(legacy.catalogScope.hosts.includes('cart.ravenhash.org'));
    assert.deepEqual(legacy.catalogScope.kinds, ['video']);
    assert.equal(projectCatalogForClient(config, 'relay-ai'), config);
});

test('New API diagnostic lookup enforces exact IDs and never exposes admin credentials or raw task data', async t => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'newapi-integration-'));
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(dataDir, 'newapi-admin-credentials.json'), JSON.stringify({ token: 'fixture-admin-credential-only', userId: 1, origin: 'https://untrusted.example' }));
    const client = createNewApiIntegration({ dataDir, fetchImpl: async (url, options) => {
        assert.equal(new URL(url).origin, 'https://ai.ravenhash.org');
        assert.equal(options.method, 'GET');
        assert.equal(options.redirect, 'error');
        assert.equal(options.headers['New-Api-User'], '1');
        return Response.json({ success: true, data: { total: 2, items: [
            { request_id: 'fc_correct', created_at: 1792406000, model_name: 'model', type: 5, content: 'invalid aspect ratio', token: 'private' },
            { request_id: 'other', content: 'unrelated user' }
        ] } });
    } });
    const result = await client.diagnostics('fc_correct');
    assert.equal(result.status, 200);
    assert.equal(result.body.record.relayLog.rows.length, 1);
    assert.doesNotMatch(JSON.stringify(result), /credential|private|unrelated/);
    assert.equal((await client.diagnostics('missing')).status, 404);
});

test('image health has a bounded per-model query and rejected filters cannot become no-data or healthy', async t => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'newapi-health-models-'));
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(dataDir, 'newapi-admin-credentials.json'), JSON.stringify({ token: 'fixture-admin-credential-only', userId: 1 }));
    const now = 1792406000000;
    const imageQueries = [];
    const integration = createNewApiIntegration({ dataDir, now: () => now, fetchImpl: async (address, options) => {
        const url = new URL(address);
        assert.equal(url.origin, 'https://ai.ravenhash.org');
        assert.equal(options.method, 'GET');
        assert.equal(options.redirect, 'error');
        assert.equal(Boolean(options.headers.Authorization), ['/api/task', '/api/log/'].includes(url.pathname));
        if (url.pathname === '/api/pricing') return Response.json({ success: true, data: [], group_ratio: {} });
        if (url.pathname === '/api/status') return Response.json({ success: true, data: { usd_exchange_rate: 1 } });
        if (url.pathname === '/api/task') return Response.json({ success: true, data: { items: [], total: 0 } });
        assert.equal(url.pathname, '/api/log/');
        const model = url.searchParams.get('model_name');
        assert.ok(model, 'Global text traffic must not compete with image samples');
        assert.equal(url.searchParams.get('p'), '1', 'Each image model reads at most 100 records per refresh');
        imageQueries.push(model);
        const item = { id: 1, request_id: 'r1', model_name: model, type: 2, use_time: 30, created_at: now / 1000 - 300 };
        if (model === 'gpt-image-2') return Response.json({ success: true, data: { total: 10000,
            items: Array.from({ length: 100 }, (_, i) => ({ ...item, id: i + 1, request_id: `r${i}` })) } });
        if (model === 'gpt-image-2.5-flare') return Response.json({ success: true, data: { total: 1,
            items: [{ ...item, model_name: 'unrelated-text-model' }] } });
        return Response.json({ success: true, data: { items: [], total: 0 } });
    } });
    await integration.refresh();
    assert.equal(imageQueries.length, 4);
    const image = integration.state.health.models.find(model => model.model === 'gpt-image-2');
    assert.equal(image.state, 'available');
    assert.equal(image.samples.length, 10);
    assert.equal(image.averageSeconds, 30);
    assert.equal(integration.state.health.truncated, true);
    assert.equal(integration.state.health.models.find(model => model.model === 'gpt-image-2.5-flare').reason, 'unavailable');
    assert.equal(integration.state.health.models.some(model => model.model === 'unrelated-text-model'), false);
});

test('allowPublicRefresh refreshes public prices without admin credentials or admin API calls', async t => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'newapi-public-refresh-'));
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    const seen = [];
    const integration = createNewApiIntegration({ dataDir, allowPublicRefresh: true, fetchImpl: async address => {
        const url = new URL(address);
        seen.push(url.pathname);
        if (url.pathname === '/api/pricing') return Response.json({ success: true, group_ratio: { default: 1 }, data: [{ model_name: 'video', quota_type: 1, model_price: 5, enable_groups: ['default'] }] });
        if (url.pathname === '/api/status') return Response.json({ success: true, data: { usd_exchange_rate: 1 } });
        throw new Error(`Unexpected admin route ${url.pathname}`);
    } });
    await integration.refresh();
    assert.deepEqual(seen.sort(), ['/api/pricing', '/api/status']);
    assert.equal(integration.state.prices.models[0].prices[0].amount, 5);
    assert.equal(integration.state.health, null);
});
