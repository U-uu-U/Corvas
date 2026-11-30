import test from 'node:test';
import assert from 'node:assert/strict';
import { protocols, buildSubmitRequest, parseTaskResult, buildContentRequest } from './newapi-plugin.mjs';

test('resolution aliases pin fixed tiers and retain all media reference types', () => {
    const body = { prompt: 'fixture', duration: 4, images: [{ url: 'https://example.test/a.png' }],
        videos: ['https://example.test/v.mp4'], audio_urls: ['https://example.test/a.mp3'] };
    for (const [model, resolution] of [['sd2.5-n-480p','480p'], ['sd2.5-n','720p'], ['sd2.5-nb','1080p']]) {
        const intent = protocols.openai_video.decodeRequest({ model, body: { kind: 'json', value: body } });
        const request = buildSubmitRequest({ model, requestBody: intent.requestBody, baseUrl: 'http://adapter', apiKey: 'fixture' });
        assert.equal(request.body.model, model);
        assert.equal(request.body.resolution, resolution);
        assert.deepEqual(request.body.video_refs, body.videos);
        assert.deepEqual(request.body.audio_refs, body.audio_urls);
    }
    assert.throws(() => protocols.openai_video.decodeRequest({ model: 'sd2.5-n-480p',
        body: { kind: 'json', value: { ...body, resolution: '1080p' } } }), /requires resolution 480p/);
    assert.throws(() => protocols.openai_video.decodeRequest({ model: 'sd2.5-n',
        body: { kind: 'json', value: { prompt: 'fixture', duration: 3 } } }), /4 to 30/);
});
test('only the private media cache is exposed as a signed artifact', () => {
    for (const url of ['http://mofang-video-adapter:3016/media/mf968-' + 'a'.repeat(64) + '.mp4',
        'http://mofang-video-adapter-v2:3017/media/mf968-' + 'b'.repeat(64) + '.mp4']) {
        assert.equal(parseTaskResult({ taskId: 'task' }, { id: 'task', status: 'completed', video_url: url }).status, 'SUCCESS');
        assert.equal(buildContentRequest({ artifactKey: 'video', data: { video_url: url }, clientRequest: { method: 'GET' } }).credentialless, true);
    }
    assert.throws(() => buildContentRequest({ artifactKey: 'video', data: { video_url: 'https://other.test/' } }));
    assert.equal(parseTaskResult({ taskId: 'task' }, { id: 'task', status: 'in_progress', corvas_query_state: 'unavailable' }).status, 'IN_PROGRESS');
});
