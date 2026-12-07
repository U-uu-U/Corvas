const test = require('node:test');
const assert = require('node:assert/strict');
const { parseModelPlazaAvailability, createModelPlazaService } = require('./model-plaza-service.cjs');

test('parseModelPlazaAvailability extracts sanitized success rates from Sub2API model plaza envelope', () => {
    const now = Date.parse('2026-12-07T10:00:00.000Z');
    const parsed = parseModelPlazaAvailability({
        code: 0,
        data: {
            groups: [
                {
                    id: 3,
                    name: '企业视频分组',
                    models: [
                        {
                            name: 'seedance-933',
                            success_rate: { rate_5m: 98.456, rate_5h: 92, rate_24h: 89.5, avg_duration_seconds: 245.26 }
                        },
                        {
                            name: 'seedance2.0-fast',
                            success_rate: { rate_5m: null, rate_5h: 76.5, rate_24h: 80, avg_duration_seconds: 120 }
                        },
                        {
                            name: 'invalid-rate-model',
                            success_rate: { rate_5m: 150, rate_5h: -5, rate_24h: 'NaN', avg_duration_seconds: -10 }
                        }
                    ]
                },
                {
                    id: 4,
                    name: '备用分组',
                    models: [
                        {
                            name: 'seedance2.0-fast',
                            success_rate: { rate_5m: 91, rate_5h: 88, rate_24h: 85, avg_duration_seconds: 95 }
                        }
                    ]
                }
            ]
        }
    }, { host: 'vids.ravenhash.org', now, ttlMs: 180000 });

    assert.equal(parsed.host, 'vids.ravenhash.org');
    assert.equal(parsed.fetchedAt, '2026-12-07T10:00:00.000Z');
    assert.equal(parsed.validUntil, '2026-12-07T10:03:00.000Z');
    assert.equal(parsed.models['seedance-933'].rate5m, 98.46);
    assert.equal(parsed.models['seedance-933'].rate5h, 92);
    assert.equal(parsed.models['seedance-933'].rate24h, 89.5);
    assert.equal(parsed.models['seedance-933'].avgDurationSeconds, 245.3);
    // Richer duplicate entry with 5m rate wins in merged models map, while byGroup keeps per-group stats.
    assert.equal(parsed.models['seedance2.0-fast'].rate5m, 91);
    assert.equal(parsed.byGroup['企业视频分组']['seedance2.0-fast'].rate5m, null);
    assert.equal(parsed.byGroup['企业视频分组']['seedance2.0-fast'].rate5h, 76.5);
    assert.equal(parsed.byGroup['备用分组']['seedance2.0-fast'].rate5m, 91);
    assert.equal(parsed.models['invalid-rate-model'], undefined);
});

test('createModelPlazaService caches results, coalesces concurrent requests, and handles authRequired', async () => {
    let clock = Date.parse('2026-12-07T10:00:00.000Z');
    let authToken = '';
    let calls = 0;
    const service = createModelPlazaService({
        now: () => clock,
        cacheMs: 60000,
        getSite: site => site === 'vids' ? { origin: 'https://vids.ravenhash.org' } : null,
        getAuth: async () => authToken,
        getFetch: async () => async (url, init) => {
            calls += 1;
            assert.equal(url, 'https://vids.ravenhash.org/api/v1/model-plaza');
            if (!init.headers.Authorization) {
                return { ok: false, status: 401, body: { cancel: async () => {} } };
            }
            assert.equal(init.headers.Authorization, 'Bearer jwt-secret');
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({
                    code: 0,
                    data: {
                        groups: [{
                            name: '企业站',
                            models: [{ name: 'seedance-933', success_rate: { rate_5m: 96, rate_5h: 94, rate_24h: 91, avg_duration_seconds: 180 } }]
                        }]
                    }
                })
            };
        }
    });

    const unauth = await service.fetchSite('vids');
    assert.equal(unauth.success, false);
    assert.equal(unauth.authRequired, true);
    assert.equal(calls, 1);

    // 401 is not cached so signing in immediately succeeds on next fetch.
    authToken = 'jwt-secret';
    const [first, second] = await Promise.all([service.fetchSite('vids'), service.fetchSite('vids')]);
    assert.equal(calls, 2);
    assert.equal(first.success, true);
    assert.equal(second.models['seedance-933'].rate5m, 96);

    // Cached within cacheMs.
    clock += 30000;
    const cached = await service.fetchSite('vids');
    assert.equal(calls, 2);
    assert.equal(cached.models['seedance-933'].rate5m, 96);

    // Force refresh bypasses cache.
    await service.fetchSite('vids', { force: true });
    assert.equal(calls, 3);
});
