import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAccountCommand } from './account-config-command.js';

const catalog = { catalogMode: 'remote', models: ['gpt-image-2', 'mj_imagine'].map(model => ({
    id: model, kind: 'image', catalog: { model, hosts: ['ai.ravenhash.org'], enabled: true }
})) };
const config = { revision: 4, providers: [{ id: 'gpt', name: 'GPT', capability: 'image', apiKey: 'private-gpt',
    endpoint: 'https://ai.ravenhash.org/v1', model: 'gpt-image-2', modelAvailability: { models: ['gpt-image-2'], checkedAt: '2026-10-26T00:00:00Z' } },
{ id: 'mj', capability: 'image', apiKey: 'private-mj', endpoint: 'https://ai.ravenhash.org/v1', model: 'mj_imagine',
    modelAvailability: { models: ['mj_imagine'], checkedAt: '2026-10-26T00:00:00Z' } }],
globalConfig: { imageProviderId: 'mj::model:gpt-image-2', textProviderId: 'preserve-text', custom: true } };

test('MCP selection changes only the requested default and cannot pair GPT with a Midjourney Key', () => {
    const before = structuredClone(config);
    const command = { action: 'select', accountId: 'gpt', model: 'gpt-image-2', kind: 'image', providerId: 'gpt::model:gpt-image-2', baseRevision: 4 };
    const next = applyAccountCommand(config, catalog, command);
    assert.deepEqual(config, before);
    assert.deepEqual(next.providers, config.providers);
    assert.deepEqual(next.globalConfig, { ...config.globalConfig, imageProviderId: command.providerId });
    assert.throws(() => applyAccountCommand(config, catalog, { ...command, accountId: 'mj', providerId: 'mj::model:gpt-image-2' }), { code: 'ACCOUNT_MODEL_UNAVAILABLE' });
    assert.throws(() => applyAccountCommand(config, catalog, { ...command, baseRevision: 3 }), { code: 'ACCOUNT_CONFIG_CONFLICT' });
    assert.throws(() => applyAccountCommand(config, catalog, { ...command, kind: 'text' }), { code: 'ACCOUNT_MODEL_UNAVAILABLE' });
});

test('MCP verification updates only one account permission snapshot and preserves credentials', () => {
    const next = applyAccountCommand(config, catalog, { action: 'verify', accountId: 'mj', models: [], checkedAt: '2026-10-26T00:01:00Z', baseRevision: 4 });
    assert.deepEqual(next.providers[0], config.providers[0]);
    assert.equal(next.providers[1].apiKey, config.providers[1].apiKey);
    assert.equal(next.providers[1].endpoint, config.providers[1].endpoint);
    assert.deepEqual(next.providers[1].modelAvailability.models, []);
    assert.deepEqual(next.globalConfig, config.globalConfig);
    assert.throws(() => applyAccountCommand(config, catalog, { action: 'verify', accountId: 'missing', models: [], checkedAt: '2026-10-26T00:01:00Z', baseRevision: 4 }), { code: 'ACCOUNT_NOT_FOUND' });
});
