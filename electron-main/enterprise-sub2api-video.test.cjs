const test = require('node:test');
const assert = require('node:assert/strict');
const {
    buildVideoGenerationEndpoint,
    buildEnterpriseSub2ApiVideoBody,
    getVideoResultUrl
} = require('./video-provider-adapters.js');

test('Enterprise Sub2API video endpoint always targets /v1/videos across all enterprise models', () => {
    for (const model of ['seedance-2.5', 'seedance2.5-V', 'seedance-933', 'seedance2.0-933-C', 'seedance2.0-fast']) {
        for (const suffix of ['', '/v1', '/v1/videos', '/v1/video/generations']) {
            assert.equal(
                buildVideoGenerationEndpoint(`https://vids.ravenhash.org${suffix}`, model),
                'https://vids.ravenhash.org/v1/videos'
            );
        }
    }
});

test('buildEnterpriseSub2ApiVideoBody enforces catalog capabilities and builds /v1/videos JSON payload', () => {
    const vEntry = {
        options: {
            duration: { type: 'range', min: 4, max: 30, default: 5 },
            resolutionTier: { type: 'fixed', value: '720p' }
        },
        capabilities: {
            referenceImages: { supported: true, max: 30 },
            referenceVideos: { supported: true, max: 10 },
            referenceAudios: { supported: true, max: 10 }
        }
    };
    const body = buildEnterpriseSub2ApiVideoBody({
        model: 'seedance2.5-V',
        prompt: '企业宣传片镜头',
        duration: 12,
        resolution: '720p',
        aspectRatio: '16:9',
        modelConfigEntry: vEntry,
        referenceImages: ['https://vids.ravenhash.org/ref1.png', 'https://vids.ravenhash.org/ref2.png'],
        referenceVideos: ['https://vids.ravenhash.org/ref.mp4'],
        referenceAudios: ['https://vids.ravenhash.org/ref.mp3']
    });
    assert.deepEqual(body, {
        model: 'seedance2.5-V',
        prompt: '企业宣传片镜头',
        resolution: '720p',
        duration: 12,
        seconds: 12,
        aspect_ratio: '16:9',
        ratio: '16:9',
        image_urls: ['https://vids.ravenhash.org/ref1.png', 'https://vids.ravenhash.org/ref2.png'],
        video_urls: ['https://vids.ravenhash.org/ref.mp4'],
        audio_urls: ['https://vids.ravenhash.org/ref.mp3']
    });

    const m933Entry = {
        options: {
            duration: { type: 'range', min: 4, max: 15, default: 5 },
            resolutionTier: { type: 'fixed', value: '720p' }
        },
        capabilities: {
            referenceImages: { supported: true, max: 9 },
            referenceVideos: { supported: false, max: 0 },
            referenceAudios: { supported: true, max: 3 }
        }
    };
    assert.throws(() => buildEnterpriseSub2ApiVideoBody({
        model: 'seedance-933',
        prompt: '超长时长测试',
        duration: 20,
        modelConfigEntry: m933Entry
    }), /4 到 15 秒/);
    assert.throws(() => buildEnterpriseSub2ApiVideoBody({
        model: 'seedance-933',
        prompt: '禁止参考视频测试',
        duration: 5,
        modelConfigEntry: m933Entry,
        referenceVideos: ['https://vids.ravenhash.org/ref.mp4']
    }), /不支持参考视频/);
});

test('getVideoResultUrl extracts completed Sub2API /v1/videos/{taskId} video URL', () => {
    const livePayload = {
        id: 'video_2017620ea3e341a2b25828d8a408ec00',
        status: 'completed',
        completed_at: 1795966601,
        content: {
            video_url: 'https://vids.ravenhash.org/media/videos/2026/11/29/video_2017620ea3e341a2b25828d8a408ec00.mp4'
        },
        content_url: 'https://vids.ravenhash.org/media/videos/2026/11/29/video_2017620ea3e341a2b25828d8a408ec00.mp4'
    };
    assert.equal(
        getVideoResultUrl(livePayload),
        'https://vids.ravenhash.org/media/videos/2026/11/29/video_2017620ea3e341a2b25828d8a408ec00.mp4'
    );
});

test('Enterprise model presentation scales CNY price by user Sub2API rateMultiplier and hides raw base cost when multiplier is unknown', async () => {
    const { getModelPresentation, formatModelPrice, formatModelSalePrice } = await import('../shared/model-presentation.mjs');
    const entry = {
        pricing: {
            status: 'known',
            hosts: ['vids.ravenhash.org'],
            amount: 2.9,
            currency: 'CNY',
            unit: 'request',
            kind: 'sale',
            source: '企业站 probed pricing',
            updatedAt: '2026-11-30T00:00:00.000Z'
        }
    };

    const standardUser = getModelPresentation(entry, {
        endpoint: 'https://vids.ravenhash.org/v1',
        relayAccount: { site: 'vids', group: '中介企业渠道', rateMultiplier: 1 }
    });
    assert.equal(formatModelPrice(standardUser.price), '¥2.9/次');
    assert.equal(formatModelSalePrice(standardUser.salePricing), '¥2.90/次');

    // Partner/intermediary customer with custom Sub2API rate_multiplier (8 / 2.9 = 2.758621 -> ¥8/次)
    const partnerCustomer = getModelPresentation(entry, {
        endpoint: 'https://vids.ravenhash.org/v1',
        relayAccount: { site: 'vids', group: '中介企业渠道', rateMultiplier: 8 / 2.9 }
    });
    assert.equal(formatModelPrice(partnerCustomer.price), '¥8/次');
    assert.equal(formatModelSalePrice(partnerCustomer.salePricing), '¥8.00/次');

    // Manual API key without website login does not expose 1x base price
    const manualKeyOnly = getModelPresentation(entry, {
        endpoint: 'https://vids.ravenhash.org/v1'
    });
    assert.equal(manualKeyOnly.price, undefined);
    assert.equal(manualKeyOnly.salePricing, undefined);
});
