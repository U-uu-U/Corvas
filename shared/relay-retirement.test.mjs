import test from 'node:test';
import assert from 'node:assert/strict';
import sites from './relay-sites.cjs';
import { expandCatalogProviders } from './model-catalog.mjs';

test('retired art is never selectable from cached or missing CONFIG and preserves saved identities', () => {
    const art = { id: 'art-history', endpoint: 'https://art.ravenhash.org/v1', model: 'old', apiKey: 'private-fixture',
        models: ['old'], capability: 'video' };
    const active = { ...art, id: 'newapi', endpoint: 'https://ai.ravenhash.org/v1' };
    const providers = [art, active], baseline = structuredClone(providers);
    const staleConfig = { catalogMode: 'remote', models: [{ id: 'old', kind: 'video',
        catalog: { model: 'old', hosts: ['art.ravenhash.org', 'ai.ravenhash.org'], enabled: true } }] };
    for (const config of [undefined, staleConfig]) {
        for (const includeHidden of [false, true]) {
            assert.deepEqual(expandCatalogProviders(config, providers, { includeHidden }).map(value => value.sourceProviderId), ['newapi']);
        }
    }
    assert.deepEqual(Object.keys(sites.ACTIVE_SITES), [sites.PRIMARY_SITE]);
    assert.equal(sites.SITES.art.origin, 'https://art.ravenhash.org');
    assert.deepEqual(providers, baseline);
    assert.equal(sites.isRetiredRelay('https://art.ravenhash.org.example/v1'), false);
});
