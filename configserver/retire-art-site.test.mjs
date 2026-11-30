import test from 'node:test';
import assert from 'node:assert/strict';
import { retireArtSite } from './retire-art-site.mjs';

test('art retirement archives exclusive routes, preserves other hosts and blocks legacy fallback', () => {
    const entry = (id, hosts) => ({ id, kind: 'video', catalog: { model: id, hosts, enabled: true },
        presentation: { routeGroup: id }, options: { duration: { type: 'fixed', value: 5 } } });
    const original = { catalogMode: 'remote', catalogScope: { hosts: ['art.ravenhash.org', 'ai.ravenhash.org'], kinds: ['video'] },
        catalogScopes: [{ hosts: ['art.ravenhash.org'], kinds: ['video'] }, { hosts: ['ai.ravenhash.org'], kinds: ['image', 'video', 'text'] }],
        catalogGroups: [{ id: 'old' }, { id: 'shared' }, { id: 'intentional-empty' }], defaultModels: { video: 'old', image: 'keep' },
        models: [entry('old', ['art.ravenhash.org']), entry('keep', ['ai.ravenhash.org']),
            { ...entry('shared', ['art.ravenhash.org', 'ai.ravenhash.org']),
                pricing: { hosts: ['art.ravenhash.org'], amount: 20 },
                salePrices: [{ host: 'art.ravenhash.org', amount: 20 }, { host: 'ai.ravenhash.org', amount: 10 }] },
            entry('external', ['art.ravenhash.org', 'supplier.test']), { id: 'ravenhash-video.seedance-2.0', kind: 'video' }] };
    const baseline = structuredClone(original);
    const { config, archived } = retireArtSite(original);
    assert.deepEqual(original, baseline);
    assert.deepEqual(archived.map(entry => entry.id), ['old', 'ravenhash-video.seedance-2.0']);
    assert.deepEqual(config.models[0], original.models[1]);
    assert.deepEqual(config.models[1].catalog.hosts, ['ai.ravenhash.org']);
    assert.equal(config.models[1].pricing, undefined);
    assert.deepEqual(config.models[1].salePrices, [{ host: 'ai.ravenhash.org', amount: 10 }]);
    assert.deepEqual(config.models[1].options, original.models[2].options);
    assert.deepEqual(config.models[2].catalog.hosts, ['supplier.test']);
    assert.deepEqual(config.catalogGroups.map(group => group.id), ['shared', 'intentional-empty']);
    assert.deepEqual(config.defaultModels, { image: 'keep' });
    assert.ok(config.catalogScope.hosts.includes('art.ravenhash.org'));
    assert.deepEqual(config.catalogScopes.at(-1), { hosts: ['art.ravenhash.org', 'cart.ravenhash.org'], kinds: ['image', 'video', 'text'] });
    assert.deepEqual(retireArtSite(config).config, config);
    assert.deepEqual(retireArtSite(config).archived, []);
});
