'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSiteBaseUrl, probeSite, buildSiteSyncPlan } = require('./site-probe.cjs');

test('normalizeSiteBaseUrl strips API paths and enforces private-network guard unless allowLocal is set', () => {
    const clean = normalizeSiteBaseUrl('https://sub.example.com/v1/chat/completions');
    assert.deepEqual(clean, {
        origin: 'https://sub.example.com',
        originRoot: 'https://sub.example.com',
        host: 'sub.example.com',
        apiBasePath: '/v1'
    });

    const bare = normalizeSiteBaseUrl('relay.example.com/v1beta/models');
    assert.equal(bare.origin, 'https://relay.example.com');
    assert.equal(bare.host, 'relay.example.com');

    for (const blocked of [
        'http://127.0.0.1:8080/v1',
        'http://localhost:3000',
        'http://10.0.0.5/v1',
        'http://192.168.1.20/v1',
        'https://user:pass@example.com/v1',
        'file:///etc/passwd'
    ]) {
        assert.throws(() => normalizeSiteBaseUrl(blocked), /站点地址|安全限制|HTTP/);
    }

    const local = normalizeSiteBaseUrl('http://127.0.0.1:8080/v1', { allowLocal: true });
    assert.equal(local.origin, 'http://127.0.0.1:8080');
});

test('probeSite identifies New API pricing and auth-gated pricing with /v1/models endpoint types', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({ url, method: init.method });
        const pathname = new URL(url).pathname;
        if (pathname === '/api/pricing') {
            return new Response(JSON.stringify({ code: 'AUTH_UNAUTHORIZED', success: false }), { status: 401 });
        }
        if (pathname === '/api/status') {
            return Response.json({
                success: true,
                data: { system_name: 'CorvusEnterprise', version: 'v1.0.0', usd_exchange_rate: 1, quota_per_unit: 500000 }
            });
        }
        if (pathname === '/v1/models') {
            return Response.json({
                object: 'list',
                data: [
                    { id: 'claude-sonnet-4-6', owned_by: 'newapi', supported_endpoint_types: ['openai', 'anthropic', 'gemini'] },
                    { id: 'claude-native-only', owned_by: 'newapi', supported_endpoint_types: ['anthropic'] },
                    { id: 'sd2.5-sss', owned_by: 'newapi', supported_endpoint_types: ['openai-video'] }
                ]
            });
        }
        return new Response('', { status: 404 });
    };

    const result = await probeSite({
        baseUrl: 'https://dist.example.com/v1',
        apiKey: 'sk-test123456',
        fetchImpl
    });

    assert.equal(result.adapterType, 'newapi');
    assert.equal(result.siteTitle, 'CorvusEnterprise');
    assert.equal(result.keyVerified, true);
    assert.ok(calls.every(call => call.method === 'GET'));
    const multiText = result.models.find(m => m.modelId === 'claude-sonnet-4-6');
    const anthropicOnly = result.models.find(m => m.modelId === 'claude-native-only');
    const video = result.models.find(m => m.modelId === 'sd2.5-sss');
    assert.deepEqual([multiText.kind, multiText.protocol], ['text', 'openai-chat']);
    assert.deepEqual([anthropicOnly.kind, anthropicOnly.protocol], ['text', 'anthropic-messages']);
    assert.deepEqual([video.kind, video.protocol], ['video', 'openai-video']);
});

test('probeSite identifies Sub2API /v1/pricing, /api/v1/settings/public, /v1/usage and /v1beta/models', async () => {
    const fetchImpl = async (url, init) => {
        const pathname = new URL(url).pathname;
        if (pathname === '/api/v1/settings/public') {
            return Response.json({ code: 0, message: 'success', data: { registration_enabled: false, promo_code_enabled: true } });
        }
        if (pathname === '/v1/models') {
            return Response.json({ object: 'list', data: [{ id: 'seedance-2.5', owned_by: 'openai' }] });
        }
        if (pathname === '/v1/pricing') {
            assert.equal(init.headers?.Authorization, 'Bearer sk-sub2-key');
            return Response.json({
                object: 'list',
                currency: 'USD',
                data: [
                    {
                        id: 'seedance-2.5',
                        billing_mode: 'video',
                        video_billing_unit: 'request',
                        description: 'See dance 2.5：支持 5-30 秒、16:9/9:16、720p',
                        pricing_configured: true,
                        pricing: { unit: 'usd_per_video', tiers: [{ tier_label: '720P', per_request_price: 2.9 }] }
                    }
                ]
            });
        }
        if (pathname === '/v1/usage') {
            return Response.json({ isValid: true, balance: 86.5, remaining: 86.5, daily_usage: [] });
        }
        if (pathname === '/v1beta/models') {
            return Response.json({ models: [{ name: 'models/gemini-2.5-pro' }] });
        }
        return new Response('', { status: 404 });
    };

    const result = await probeSite({
        baseUrl: 'https://vids.example.com',
        apiKey: 'sk-sub2-key',
        fetchImpl
    });

    assert.equal(result.adapterType, 'sub2api');
    assert.ok(result.protocols.includes('openai-video'));
    assert.ok(result.protocols.includes('gemini-native'));
    const video = result.models.find(m => m.modelId === 'seedance-2.5');
    assert.equal(video.kind, 'video');
    assert.equal(video.pricing.currency, 'USD');
    assert.equal(video.pricing.amount, 2.9);
    assert.equal(video.pricing.unit, 'request');
    assert.deepEqual(video.tierLabels, ['720p']);
    assert.match(video.description, /720p/);
});

test('buildSiteSyncPlan clones media templates, disables unmatched media by default, and never stores secrets', () => {
    const currentConfig = {
        schemaVersion: 1,
        revision: 5,
        catalogMode: 'remote',
        catalogScope: { hosts: ['ai.ravenhash.org'], kinds: ['video'] },
        catalogScopes: [{ hosts: ['ai.ravenhash.org'], kinds: ['image', 'video', 'text'] }],
        models: [
            {
                id: 'newapi.video.sd2.5-sss',
                kind: 'video',
                match: { model: ['^sd2\\.5-sss$'] },
                catalog: { model: 'sd2.5-sss', hosts: ['ai.ravenhash.org'], enabled: true },
                options: { duration: { type: 'range', min: 5, max: 30, default: 5 } },
                capabilities: { referenceImages: { supported: true, max: 9 } },
                prompt: { required: true }
            }
        ]
    };
    const probe = {
        adapterType: 'sub2api',
        origin: 'https://pool.example.com',
        originRoot: 'https://pool.example.com',
        host: 'pool.example.com',
        apiBasePath: '/v1',
        authMode: 'bearer',
        protocols: ['openai-chat', 'openai-video'],
        probedAt: '2026-11-28T04:00:00.000Z',
        models: [
            { modelId: 'gpt-5.4', kind: 'text', protocol: 'openai-chat', authMode: 'bearer' },
            { modelId: 'sd2.5-sss', kind: 'video', protocol: 'openai-video', authMode: 'bearer',
                pricing: { status: 'known', amount: 6.5, currency: 'CNY', unit: 'request' } },
            { modelId: 'brand-new-video-x', kind: 'video', protocol: 'openai-video', authMode: 'bearer',
                description: '720p per request', tierLabels: ['720p'],
                pricing: { status: 'known', amount: 2.9, currency: 'USD', unit: 'request' } }
        ]
    };

    const plan = buildSiteSyncPlan(currentConfig, probe, { siteName: '团队 Sub2API' });
    assert.equal(plan.summary.added, 3);
    assert.equal(plan.summary.unmatchedMedia, 1);

    const textEntry = plan.nextConfig.models.find(m => m.catalog?.model === 'gpt-5.4');
    const clonedVideo = plan.nextConfig.models.find(m => m.catalog?.model === 'sd2.5-sss' && m.catalog.hosts.includes('pool.example.com'));
    const unmatchedVideo = plan.nextConfig.models.find(m => m.catalog?.model === 'brand-new-video-x');

    assert.equal(textEntry.catalog.enabled, true);
    assert.equal(clonedVideo.catalog.enabled, true);
    assert.deepEqual(clonedVideo.options.duration, { type: 'range', min: 5, max: 30, default: 5 });
    assert.equal(unmatchedVideo.catalog.enabled, false);
    assert.deepEqual(unmatchedVideo.options.resolutionTier, { type: 'fixed', value: '720p', field: 'resolution' });
    assert.equal(unmatchedVideo.pricing.currency, 'USD');
    assert.equal(plan.nextConfig.sites.length, 1);
    assert.equal(plan.nextConfig.sites[0].host, 'pool.example.com');
    assert.ok(plan.nextConfig.catalogScopes.some(s => s.hosts.includes('pool.example.com')));
    assert.ok(!JSON.stringify(plan.nextConfig).includes('sk-'));
});

test('buildSiteSyncPlan strips inherited routeGroup presentation metadata from cloned media templates', () => {
    const baseline = require('./model-config.default.json');
    const configWithGroupedTemplate = {
        ...baseline,
        models: baseline.models.map(m => (m.catalog?.model === 'sd2.5-sss'
            ? {
                ...m,
                presentation: {
                    label: 'Seedance 2.5 N',
                    routeLabel: 'Seedance 2.5 N',
                    routeGroup: 'seedance-2.5-backup',
                    routeGroupLabel: 'Seedance 2.5 备用渠道',
                    routeGroupDescription: '旧渠道分组描述',
                    routeGroupAlways: true,
                    routeGroupScope: 'catalog',
                    routeGroupOrder: 2,
                    routeOrder: 1,
                    routeModelLabel: 'Old Model Label',
                    recommended: true
                }
            }
            : m))
    };
    const probe = {
        ok: true,
        adapterType: 'sub2api',
        origin: 'https://vids.example.com',
        originRoot: 'https://vids.example.com',
        host: 'vids.example.com',
        apiBasePath: '/v1',
        authMode: 'bearer',
        protocols: ['openai-video'],
        models: [
            {
                modelId: 'sd2.5-sss-fast',
                kind: 'video',
                protocol: 'openai-video',
                authMode: 'bearer',
                description: '5s/10s 720p video',
                tierLabels: ['720p'],
                pricing: null
            }
        ]
    };

    const plan = buildSiteSyncPlan(configWithGroupedTemplate, probe, { siteName: 'Sub2API' });
    const added = plan.nextConfig.models.find(m => m.catalog?.model === 'sd2.5-sss-fast');
    assert.ok(added, 'probed video model must be added');
    assert.deepEqual(added.presentation, {
        label: 'sd2.5-sss-fast',
        routeLabel: 'sd2.5-sss-fast',
        visible: true,
        description: '5s/10s 720p video'
    });
    assert.equal(added.presentation.routeGroup, undefined);
    assert.equal(added.presentation.routeGroupLabel, undefined);
    assert.equal(added.presentation.recommended, undefined);
});

test('probeSite handles custom AI Video Relay model objects and passes Ajv schema validation on sync', async () => {
    const Ajv = require('ajv');
    const schema = require('./schemas/model-config.schema.json');
    const validate = new Ajv({ allErrors: true }).compile(schema);
    const baseline = require('./model-config.default.json');

    const fetchImpl = async (url, init) => {
        const pathname = new URL(url).pathname;
        if (pathname === '/v1/models') {
            assert.equal(init.headers?.Authorization, 'Bearer relay-secret-key');
            return Response.json({
                data: [
                    { id: 15, name: 'MiniMax-H3', task_type: 'video', seconds: '15,30', resolutions: '[]', max_images: 9, audio_enabled: true, max_audios: 3, video_enabled: false, max_videos: 0 },
                    { id: 52, name: 'gpt-image-2.6', task_type: 'image', seconds: '1', max_images: 9, audio_enabled: false, max_audios: 0, video_enabled: false, max_videos: 0 },
                    { id: 55, name: 'magi2', task_type: 'video', seconds: '12,30', resolutions: '["1080p"]', max_images: 9, audio_enabled: true, max_audios: 3, video_enabled: true, max_videos: 3 },
                    { id: 59, name: 'seedance-2.0（933过人脸）', task_type: 'video', seconds: '15', resolutions: '["720p"]', max_images: 9, audio_enabled: true, max_audios: 3, video_enabled: true, max_videos: 3 }
                ]
            });
        }
        return new Response('', { status: 404 });
    };

    const probe = await probeSite({ baseUrl: 'https://relay.example.com', apiKey: 'relay-secret-key', fetchImpl });
    assert.equal(probe.adapterType, 'openai-compat');
    assert.equal(probe.models.length, 4);

    const magi = probe.models.find(m => m.modelId === 'magi2');
    assert.ok(magi);
    assert.equal(magi.kind, 'video');
    assert.equal(magi.remoteId, '55');
    assert.deepEqual(magi.relayCaps.seconds, [12, 30]);
    assert.deepEqual(magi.relayCaps.resolutions, ['1080p']);
    assert.equal(magi.relayCaps.maxImages, 9);
    assert.equal(magi.relayCaps.maxVideos, 3);
    assert.equal(magi.relayCaps.maxAudios, 3);
    assert.deepEqual(magi.tierLabels, ['1080p']);

    const img = probe.models.find(m => m.modelId === 'gpt-image-2.6');
    assert.equal(img.kind, 'image');

    const face = probe.models.find(m => m.modelId === 'seedance-2.0（933过人脸）');
    assert.ok(face);
    assert.equal(face.kind, 'video');

    const minimalConfig = { ...baseline, catalogMode: 'remote', models: [] };
    const plan = buildSiteSyncPlan(minimalConfig, probe, { siteName: 'AI Video Relay' });
    assert.equal(validate(plan.nextConfig), true, JSON.stringify(validate.errors));

    const magiEntry = plan.nextConfig.models.find(m => m.catalog?.model === 'magi2');
    assert.ok(magiEntry);
    assert.equal(magiEntry.catalog.enabled, false);
    assert.deepEqual(magiEntry.options.duration, { type: 'enum', values: [12, 30], default: 12 });
    assert.deepEqual(magiEntry.options.resolutionTier, { type: 'fixed', value: '1080p', field: 'resolution' });
    assert.deepEqual(magiEntry.capabilities.referenceImages, { supported: true, max: 9 });
    assert.deepEqual(magiEntry.capabilities.referenceVideos, { supported: true, max: 3 });
    assert.deepEqual(magiEntry.capabilities.referenceAudios, { supported: true, max: 3 });

    const h3Entry = plan.nextConfig.models.find(m => m.catalog?.model === 'MiniMax-H3');
    assert.deepEqual(h3Entry.capabilities.referenceVideos, { supported: false });

    const faceEntry = plan.nextConfig.models.find(m => m.catalog?.model === 'seedance-2.0（933过人脸）');
    assert.deepEqual(faceEntry.options.duration, { type: 'fixed', value: 15 });
});

test('probeSite classifies Sub2API fork with credit-unit /api/pricing as sub2api and drops inflated prices', async () => {
    const fetchImpl = async url => {
        const pathname = new URL(url).pathname;
        if (pathname === '/api/v1/settings/public') {
            return Response.json({
                code: 0,
                data: { site_name: '星光API', registration_enabled: true, promo_code_enabled: false }
            });
        }
        if (pathname === '/api/pricing') {
            return Response.json({
                success: true,
                data: [
                    { model_name: 'fh-magi2', quota_type: 1, model_price: 500000 },
                    { model_name: 'gpt-5.4', quota_type: 0, model_price: 0 }
                ]
            });
        }
        return new Response('', { status: 404 });
    };

    const probe = await probeSite({ baseUrl: 'https://xing.example.com', fetchImpl });
    assert.equal(probe.adapterType, 'sub2api');
    assert.equal(probe.siteTitle, '星光API');
    assert.ok(probe.warnings.some(w => w.includes('额度单位价格')));
    const magi = probe.models.find(m => m.modelId === 'fh-magi2');
    assert.ok(magi);
    assert.equal(magi.kind, 'video');
    assert.equal(magi.pricing, null);
});

test('buildSiteSyncPlan matches options.templates when base catalog has no models', () => {
    const template = {
        id: 'seedance-2-5',
        kind: 'video',
        match: { model: ['^sd2\\.5$'] },
        catalog: { model: 'sd2.5', enabled: true },
        options: {
            duration: { type: 'enum', values: [5, 10], default: 5, allowAuto: false, field: 'seconds' },
            resolutionTier: { type: 'enum', values: ['720P', '1080P'], default: '720P', field: 'resolution' }
        },
        capabilities: { referenceImages: { supported: true, max: 4 } }
    };
    const emptyBase = { schemaVersion: 1, revision: 0, catalogMode: 'remote', models: [] };
    const probeResult = {
        ok: true,
        adapterType: 'sub2api',
        siteTitle: '企业站',
        origin: 'https://vids.example.com',
        originRoot: 'https://vids.example.com',
        host: 'vids.example.com',
        apiBasePath: '/v1',
        authMode: 'bearer',
        protocols: ['openai-chat'],
        warnings: [],
        probedAt: '2026-11-29T00:00:00.000Z',
        models: [
            {
                modelId: 'seedance-2.5',
                kind: 'video',
                protocol: 'openai-chat',
                authMode: 'bearer',
                supportedEndpointTypes: ['video'],
                groups: ['视频中转'],
                tierLabels: ['720P'],
                pricing: { status: 'known', amount: 2.9, currency: 'USD', unit: 'request' }
            }
        ]
    };

    const withTpl = buildSiteSyncPlan(emptyBase, probeResult, { templates: [template], enableUnmatchedMedia: false });
    assert.equal(withTpl.items[0].templateMatched, true);
    assert.equal(withTpl.items[0].enabled, true);
    assert.equal(withTpl.nextConfig.models[0].catalog.enabled, true);
    assert.deepEqual(withTpl.nextConfig.models[0].options.duration, template.options.duration);

    const withoutTpl = buildSiteSyncPlan(emptyBase, probeResult, { enableUnmatchedMedia: false });
    assert.equal(withoutTpl.items[0].templateMatched, false);
    assert.equal(withoutTpl.items[0].enabled, false);
    assert.equal(withoutTpl.nextConfig.models[0].catalog.enabled, false);
});
