import test from 'node:test';
import assert from 'node:assert/strict';
import { protocols, buildSubmitRequest, parseTaskResult, buildContentRequest } from './newapi-sss-plugin.mjs';
const decode = value => protocols.openai_video.decodeRequest({ model: 'sd2.5-sss', body: { kind: 'json', value } });

test('SSS fixes 720p, accepts its reference limits and rejects old four-second requests before submission', () => {
    const body = { prompt: 'fixture', duration: 30, ratio: '9:16', images: Array(30).fill('https://example.test/i.png'),
        videos: Array(10).fill('https://example.test/v.mp4'), audios: Array(10).fill('https://example.test/a.mp3') };
    const request = buildSubmitRequest({ model: 'sd2.5-sss', requestBody: decode(body).requestBody, baseUrl: 'http://adapter', apiKey: 'fixture' });
    assert.equal(request.body.model, 'sd2.5-sss');
    assert.equal(request.body.resolution, '720p');
    assert.equal(request.body.duration, 30);
    assert.deepEqual([request.body.image_refs.length, request.body.video_refs.length, request.body.audio_refs.length], [30, 10, 10]);
    assert.equal(decode({ prompt: 'fixture' }).requestBody.duration, 5);
    for (const duration of [0, 4, 31, 5.5]) assert.throws(() => decode({ prompt: 'fixture', duration }), /5 to 30/);
    assert.throws(() => decode({ ...body, resolution: '1080p' }), /720p/);
    assert.throws(() => decode({ ...body, images: [...body.images, 'https://example.test/extra.png'] }), /limit 30/);
    assert.throws(() => decode({ ...body, seconds: 5 }), /5 to 30/);
});
test('SSS polls failures conservatively and restricts artifacts to its own private adapter', () => {
    assert.equal(parseTaskResult({ taskId: 'task' }, { id: 'task', status: 'in_progress', corvas_query_state: 'unavailable' }).status, 'IN_PROGRESS');
    const url = 'http://mofang-video-adapter-sss:3018/media/mf968-' + 'a'.repeat(64) + '.mp4';
    assert.equal(parseTaskResult({ taskId: 'task' }, { id: 'task', status: 'completed', video_url: url }).status, 'SUCCESS');
    assert.equal(buildContentRequest({ artifactKey: 'video', data: { video_url: url }, clientRequest: { method: 'GET' } }).credentialless, true);
    assert.throws(() => buildContentRequest({ artifactKey: 'video', data: { video_url: 'https://other.test/video.mp4' } }));
});
