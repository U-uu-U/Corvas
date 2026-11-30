import test from 'node:test';
import assert from 'node:assert/strict';
import { addMofangSss } from './publish-mofang-sss.mjs';

test('SSS publication preserves retired entries and installs only the reviewed contract', () => {
    const template = { id: 'old', kind: 'video', catalog: { model: 'sd2.5-n', hosts: ['ai.ravenhash.org'], enabled: false },
        presentation: { visible: true, routeGroup: 'mofang-video' }, options: { ratio: { type: 'enum', values: ['16:9','9:16'] } },
        salePrices: [{ host: 'ai.ravenhash.org' }], pricing: { amount: 8 } };
    const original = { models: [template, { id: 'unrelated' }], defaultModels: { video: 'old' } };
    const next = addMofangSss(original);
    assert.deepEqual(next.models.slice(0, 2), original.models);
    const added = next.models.at(-1);
    assert.equal(added.catalog.model, 'sd2.5-sss');
    assert.equal(added.catalog.enabled, true);
    assert.equal(added.options.duration.min, 5);
    assert.equal(added.options.duration.max, 30);
    assert.equal(added.options.resolutionTier.value, '720p');
    assert.equal(added.pricing.amount, 6.5);
    assert.equal(added.salePrices, undefined);
    assert.equal(next.defaultModels.video, added.id);
    assert.throws(() => addMofangSss({ models: [{ ...template, catalog: { ...template.catalog, enabled: true } }] }), /Disable/);
});
