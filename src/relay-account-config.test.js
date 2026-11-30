import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRelayAccount, mergeRelayAccounts, synchronizeRelayAccounts } from './relay-account-config.js';
import { expandCatalogProviders } from '../shared/model-catalog.mjs';

const catalog = { catalogMode: 'remote', defaultModels: { video: 'second' }, models: ['first', 'second'].map(model => ({
    id: model, kind: 'video', catalog: { model, hosts: ['art.ravenhash.org', 'ai.ravenhash.org'] }
})) };
const account = { site: 'ai', userId: 'user1', username: 'Fixture', tokenId: '1', apiKey: 'sk-fixtureOnly123' };

test('different keys create only authorized roles and select the first available key for each role', () => {
    const mixed = { catalogMode: 'remote', models: ['image', 'text'].map(kind => ({ id: kind, kind,
        catalog: { model: kind, hosts: ['ai.ravenhash.org'] } })) };
    const keys = ['text', 'image'].map((model, index) => ({ ...account, site: 'ai', tokenId: String(index + 1),
        modelAvailability: { models: [model], checkedAt: '2026-10-13' } }));
    const linked = mergeRelayAccounts({}, mixed, keys);
    assert.deepEqual(linked.providers.map(provider => provider.capability), ['text', 'image']);
    assert.equal(linked.globalConfig.textProviderId, linked.providers[0].id);
    assert.equal(linked.globalConfig.imageProviderId, linked.providers[1].id);
    assert.throws(() => mergeRelayAccount(linked, mixed, { ...keys[0], modelAvailability: { models: [] } }), /没有可用模型/);
    assert.equal(linked.providers.length, 2);
});

test('login imports the correct station and CONFIG models without changing unrelated API accounts', () => {
    const config = { providers: [{ id: 'custom', apiKey: 'keep', endpoint: 'https://example.test' }], globalConfig: { custom: true } };
    const original = structuredClone(config);
    const linked = mergeRelayAccount(config, catalog, account);
    assert.deepEqual(config, original);
    assert.deepEqual(linked.providers[0], config.providers[0]);
    assert.equal(linked.providers[1].endpoint, 'https://ai.ravenhash.org/v1');
    assert.equal(linked.providers[1].model, 'second');
    assert.equal(linked.providers[1].modelCatalog, 'remote');
    assert.equal(linked.globalConfig.videoProviderId, linked.providers[1].id);
    assert.equal(linked.globalConfig.custom, true);
});

test('reconnection updates the same account and preserves its manual model selection', () => {
    const config = mergeRelayAccount({}, catalog, account);
    config.providers[0].name = 'My account';
    config.globalConfig.videoProviderId += '::model:first';
    config.globalConfig.videoProviderSelection = 'manual';
    const updated = mergeRelayAccount(config, catalog, { ...account, apiKey: 'sk-newFixtureOnly123' });
    assert.equal(updated.providers.length, 1);
    assert.equal(updated.providers[0].name, 'My account');
    assert.equal(updated.providers[0].apiKey, 'sk-newFixtureOnly123');
    assert.deepEqual(updated.globalConfig, config.globalConfig);
});

test('site and account switches preserve old providers used by existing tasks', () => {
    const first = { providers: [{ id: 'legacy-art', capability: 'video', model: 'first',
        endpoint: 'https://art.ravenhash.org/v1', apiKey: 'sk-fixtureOnly123',
        relayAccount: { ...account, site: 'art' } }], globalConfig: { videoProviderId: 'legacy-art' } };
    const second = mergeRelayAccount(first, catalog, { ...account, site: 'ai' });
    const third = mergeRelayAccount(second, catalog, { ...account, userId: 'user2' });
    assert.equal(third.providers.length, 3);
    assert.deepEqual(third.providers[0], first.providers[0]);
    assert.equal(third.providers[1].endpoint, 'https://ai.ravenhash.org/v1');
    assert.equal(third.globalConfig.videoProviderId, third.providers[2].id);
});

test('no arbitrary host, missing catalog or malformed credential is imported', () => {
    for (const invalid of [{ site: 'other' }, { userId: '../other' }, { tokenId: 'oops' }, { apiKey: 'masked***' }]) {
        assert.throws(() => mergeRelayAccount({}, catalog, { ...account, ...invalid }));
    }
    assert.throws(() => mergeRelayAccount({}, { models: [] }, account));
    assert.throws(() => mergeRelayAccount({}, { catalogMode: 'remote', models: [] }, account));
});

test('image login creates only the model roles actually published for the image station', () => {
    const imageCatalog = { catalogMode: 'remote', models: [{ id: 'image', kind: 'image',
        catalog: { model: 'image-model', hosts: ['ai.ravenhash.org'] } }] };
    const linked = mergeRelayAccount({}, imageCatalog, { ...account, site: 'ai' });
    assert.equal(linked.providers.length, 1);
    assert.equal(linked.providers[0].capability, 'image');
    assert.equal(linked.providers[0].endpoint, 'https://ai.ravenhash.org/v1');
    assert.equal(linked.globalConfig.imageProviderId, linked.providers[0].id);
    assert.equal(linked.globalConfig.videoProviderId, undefined);
});

test('AI station video import keeps its existing image account and filters by key permission', () => {
    const mixed = { catalogMode: 'remote', models: [
        { id: 'image', kind: 'image', catalog: { model: 'gpt-image-2', hosts: ['ai.ravenhash.org'] } },
        { id: 'video', kind: 'video', catalog: { model: 'b_seedance_v2.0', hosts: ['ai.ravenhash.org'] } }
    ] };
    const image = { id: 'image-existing', capability: 'image', model: 'gpt-image-2', apiKey: 'fixture-image' };
    const result = mergeRelayAccount({ providers: [image], globalConfig: { imageProviderId: image.id } }, mixed,
        { ...account, site: 'ai', modelAvailability: { models: ['b_seedance_v2.0'] } });
    assert.deepEqual(result.providers[0], image);
    assert.equal(result.providers.length, 2);
    assert.equal(result.providers[1].capability, 'video');
    assert.equal(result.providers[1].endpoint, 'https://ai.ravenhash.org/v1');
    assert.equal(result.providers[1].model, 'b_seedance_v2.0');
    assert.equal(result.globalConfig.imageProviderId, image.id);
});

test('multiple keys have separate providers and reimport preserves legacy IDs and bindings', () => {
    const first = mergeRelayAccount({}, catalog, account);
    first.providers[0].id = 'legacy-provider-id';
    first.globalConfig.videoProviderId = 'legacy-provider-id::model:first';
    const second = { ...account, tokenId: '2', tokenName: 'Second Key', apiKey: 'sk-secondFixture123' };
    const config = mergeRelayAccounts(first, catalog, [account, second]);
    assert.equal(config.providers.length, 2);
    assert.equal(config.providers[0].id, 'legacy-provider-id');
    assert.notEqual(config.providers[0].id, config.providers[1].id);
    assert.ok(config.providers[1].name.includes('Second Key'));
    assert.equal(config.globalConfig.videoProviderId, 'legacy-provider-id::model:first');
    const again = mergeRelayAccounts(config, catalog, [account, second]);
    assert.deepEqual(again, config);
    assert.throws(() => mergeRelayAccounts(config, catalog, [account, { ...second, apiKey: 'bad' }]));
    assert.equal(config.providers[1].apiKey, 'sk-secondFixture123');
});

test('saving an empty selection unbinds only that website user and preserves encrypted history identities', () => {
    const first = mergeRelayAccount({}, catalog, account);
    const config = mergeRelayAccount(first, catalog, { ...account, userId: 'other' });
    const result = synchronizeRelayAccounts(config, catalog, { mode: 'selection', site: 'ai', userId: account.userId,
        tokenIds: [], accounts: [] });
    assert.equal(result.providers[0].id, first.providers[0].id);
    assert.equal(result.providers[0].apiKey, first.providers[0].apiKey);
    assert.equal(result.providers[0].relayAccount.enabled, false);
    assert.deepEqual(result.providers[1], config.providers[1]);
    assert.equal(expandCatalogProviders(catalog, result.providers).some(provider => provider.sourceProviderId === first.providers[0].id), false);
    const selectedAgain = synchronizeRelayAccounts(result, catalog, { mode: 'selection', site: 'ai', userId: account.userId,
        tokenIds: ['1'], accounts: [account] });
    assert.equal(selectedAgain.providers[0].relayAccount.enabled, true);
    assert.equal(selectedAgain.providers[0].id, first.providers[0].id);
});

test('refresh deactivates removed Keys and updates model permissions without importing unselected Keys', () => {
    const second = { ...account, tokenId: '2', apiKey: 'sk-fixtureTwoOnly' };
    const config = mergeRelayAccounts({}, catalog, [account, second]);
    const result = synchronizeRelayAccounts(config, catalog, { mode: 'refresh', site: 'ai', userId: account.userId,
        tokenIds: ['1', '2'], accounts: [{ ...account, group: 'new-group', modelAvailability: { models: [] } }],
        unavailableTokens: [{ id: '2', reason: '已停用' }] });
    assert.equal(result.providers[0].relayAccount.group, 'new-group');
    assert.deepEqual(result.providers[0].modelAvailability.models, []);
    assert.equal(result.providers[1].relayAccount.enabled, false);
    assert.equal(result.providers[1].relayAccount.disabledReason, '已停用');
    assert.deepEqual(expandCatalogProviders(catalog, result.providers), []);
    assert.equal(result.globalConfig.videoProviderId, '');
    assert.throws(() => synchronizeRelayAccounts(config, catalog, { mode: 'refresh', site: 'ai', userId: account.userId,
        tokenIds: ['3'], accounts: [{ ...account, tokenId: '3' }] }), /unselected/);
    assert.throws(() => synchronizeRelayAccounts(config, catalog, { mode: 'selection', site: 'art', userId: account.userId,
        tokenIds: ['1'], accounts: [account] }), /Invalid/);
    assert.equal(config.providers[1].relayAccount.enabled, undefined);
});

test('retired art credentials cannot be newly imported or rebound to New API', () => {
    const original = { providers: [{ id: 'art-history', endpoint: 'https://art.ravenhash.org/v1', apiKey: 'saved-art-key' }] };
    const baseline = structuredClone(original);
    assert.throws(() => mergeRelayAccount(original, catalog, { ...account, site: 'art' }), /Invalid/);
    assert.deepEqual(original, baseline);
});
