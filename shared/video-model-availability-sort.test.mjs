import test from 'node:test';
import assert from 'node:assert/strict';
import {
    describeModelPlazaRate,
    resolveModelPlazaRate,
    sortVideoProviderRows,
    sortVideoProviders
} from './video-model-availability-sort.mjs';

const NOW = Date.parse('2026-12-07T10:00:00.000Z');
const VALID_UNTIL = '2026-12-07T10:03:00.000Z';
const EXPIRED_UNTIL = '2026-12-07T09:59:00.000Z';

test('resolveModelPlazaRate matches host, group override, case-insensitive model name, and freshness', () => {
    const snapshot = {
        success: true,
        host: 'vids.ravenhash.org',
        fetchedAt: '2026-12-07T10:00:00.000Z',
        validUntil: VALID_UNTIL,
        models: {
            'seedance-933': { rate5m: 92, rate5h: 90, rate24h: 88, avgDurationSeconds: 200, validUntil: VALID_UNTIL }
        },
        byGroup: {
            VIP: {
                'seedance-933': { rate5m: 99, rate5h: 97, rate24h: 95, avgDurationSeconds: 150, validUntil: VALID_UNTIL }
            }
        }
    };

    const vipRate = resolveModelPlazaRate({
        endpoint: 'https://vids.ravenhash.org/v1',
        model: 'Seedance-933',
        relayAccount: { group: 'VIP' }
    }, snapshot, NOW);
    assert.equal(vipRate.rate5m, 99);

    const defaultRate = resolveModelPlazaRate({
        endpoint: 'https://vids.ravenhash.org/v1',
        model: 'seedance-933'
    }, snapshot, NOW);
    assert.equal(defaultRate.rate5m, 92);

    const otherHost = resolveModelPlazaRate({
        endpoint: 'https://ai.ravenhash.org/v1',
        model: 'seedance-933'
    }, snapshot, NOW);
    assert.equal(otherHost, null);

    const stale = resolveModelPlazaRate({
        endpoint: 'https://vids.ravenhash.org/v1',
        model: 'seedance-933'
    }, { ...snapshot, validUntil: EXPIRED_UNTIL }, NOW);
    assert.equal(stale, null);
});

test('describeModelPlazaRate formats window percentages, levels, and duration', () => {
    const summary = describeModelPlazaRate({
        rate5m: 95.4,
        rate5h: 78,
        rate24h: 62.5,
        avgDurationSeconds: 245,
        validUntil: VALID_UNTIL
    }, NOW);
    assert.equal(summary.hasAnyRate, true);
    assert.equal(summary.level, 'high');
    assert.equal(summary.durationText, '均耗 4.1m');
    assert.deepEqual(summary.windows.map(item => [item.label, item.text, item.level]), [
        ['5分', '95.4%', 'high'],
        ['5时', '78%', 'medium'],
        ['24时', '62.5%', 'low']
    ]);
});

test('sortVideoProviders orders higher Model Plaza availability first and breaks ties by secondary windows and speed', () => {
    const providers = [
        { id: 'low', model: 'low-model', routeOrder: 1, modelPlazaRate: { rate5m: 65, rate5h: 70, rate24h: 80, avgDurationSeconds: 120, validUntil: VALID_UNTIL } },
        { id: 'none', model: 'no-data', routeOrder: 0, modelPlazaRate: null },
        { id: 'slow-100', model: 'slow-100', routeOrder: 2, modelPlazaRate: { rate5m: 100, rate5h: 98, rate24h: 95, avgDurationSeconds: 420, validUntil: VALID_UNTIL } },
        { id: 'fast-100', model: 'fast-100', routeOrder: 3, modelPlazaRate: { rate5m: 100, rate5h: 98, rate24h: 95, avgDurationSeconds: 180, validUntil: VALID_UNTIL } },
        { id: 'fallback-5h', model: 'only-5h', routeOrder: 4, modelPlazaRate: { rate5m: null, rate5h: 92, rate24h: 90, avgDurationSeconds: 200, validUntil: VALID_UNTIL } },
        { id: 'health-only', model: 'health-only', routeOrder: 5, generationHealth: { state: 'available', successCount: 9, failureCount: 1, averageSeconds: 300, validUntil: VALID_UNTIL } }
    ];

    const byAvailability = sortVideoProviders(providers, { sortBy: 'availability', now: NOW });
    assert.deepEqual(byAvailability.map(p => p.id), [
        'fast-100',
        'slow-100',
        'fallback-5h',
        'health-only',
        'low',
        'none'
    ]);

    const byDefault = sortVideoProviders(providers, { sortBy: 'default', now: NOW });
    assert.deepEqual(byDefault.map(p => p.id), [
        'none',
        'low',
        'slow-100',
        'fast-100',
        'fallback-5h',
        'health-only'
    ]);
});

test('sortVideoProviderRows sorts routes within each group and groups by highest availability', () => {
    const groupA = [
        { id: 'a1', routeGroupOrder: 0, routeOrder: 1, modelPlazaRate: { rate5m: 72, rate5h: 75, rate24h: 80, validUntil: VALID_UNTIL } },
        { id: 'a2', routeGroupOrder: 0, routeOrder: 2, modelPlazaRate: { rate5m: 85, rate5h: 82, rate24h: 80, validUntil: VALID_UNTIL } }
    ];
    const groupB = [
        { id: 'b1', routeGroupOrder: 1, routeOrder: 1, modelPlazaRate: { rate5m: 96, rate5h: 95, rate24h: 94, validUntil: VALID_UNTIL } },
        { id: 'b2', routeGroupOrder: 1, routeOrder: 2, modelPlazaRate: null }
    ];

    const sortedAvailability = sortVideoProviderRows([groupA, groupB], { sortBy: 'availability', now: NOW });
    assert.deepEqual(sortedAvailability.map(row => row.map(item => item.id)), [
        ['b1', 'b2'],
        ['a2', 'a1']
    ]);

    const sortedDefault = sortVideoProviderRows([groupA, groupB], { sortBy: 'default', now: NOW });
    assert.deepEqual(sortedDefault.map(row => row.map(item => item.id)), [
        ['a1', 'a2'],
        ['b1', 'b2']
    ]);
});
