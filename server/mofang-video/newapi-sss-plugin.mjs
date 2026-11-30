export const meta = { apiVersion: 1, key: 'ravenhash-mofang-sss', name: 'Seedance 2.5 SSS', version: '1.0.0', author: { name: 'RavenHash' },
    description: { en: '720p video, 5-30 seconds, 30 images / 10 videos / 10 audio references', zh: '720p；5-30秒；30图/10视频/10音频参考' },
    models: ['sd2.5-sss'], fetchMode: 'per_task', protocols: ['openai_video'],
    baseUrl: 'http://mofang-video-adapter-sss:3018', usageSchema: {} };
const MEDIA_URL = /^http:\/\/mofang-video-adapter-sss:3018\/media\/mf968-[a-f0-9]{64}\.mp4$/;
const id = value => { if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(value)) throw new Error('Invalid task identifier'); return value; };
function requestBody(body, model) {
    if (model !== 'sd2.5-sss') throw new Error('Unsupported video model');
    if (typeof body?.prompt !== 'string' || !body.prompt.trim()) throw new Error('prompt is required');
    const durations = ['duration', 'seconds'].filter(key => body[key] !== undefined).map(key => Number(body[key]));
    const duration = durations[0] ?? 5;
    if (!Number.isInteger(duration) || duration < 5 || duration > 30 || durations.some(value => value !== duration)) throw new Error('duration must be an integer from 5 to 30 seconds');
    const ratios = ['aspect_ratio', 'ratio'].filter(key => body[key] !== undefined).map(key => body[key]);
    const ratio = ratios[0] || '16:9';
    if (!['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(ratio) || ratios.some(value => value !== ratio)) throw new Error('Unsupported or conflicting aspect_ratio');
    if (body.resolution && body.resolution !== '720p') throw new Error('sd2.5-sss requires resolution 720p');
    const refs = (names, limit) => {
        const supplied = names.filter(key => body[key] != null).map(key => (Array.isArray(body[key]) ? body[key] : [body[key]])
            .map(value => typeof value === 'object' && value ? value.url || value.image_url : value));
        const values = supplied[0] || [];
        if (supplied.some(value => JSON.stringify(value) !== JSON.stringify(values))) throw new Error('Conflicting reference fields');
        if (values.length > limit || values.some(value => typeof value !== 'string' || !/^https?:\/\/[^\s/@?#]+(?:[/?#]|$)/i.test(value))) throw new Error('Invalid reference URLs or count; limit ' + limit);
        return values;
    };
    return { model, prompt: body.prompt, duration, aspect_ratio: ratio, resolution: '720p',
        image_refs: refs(['image_refs', 'reference_images', 'image_urls', 'images', 'image', 'input_reference'], 30),
        video_refs: refs(['video_refs', 'reference_videos', 'video_urls', 'videos'], 10),
        audio_refs: refs(['audio_refs', 'reference_audios', 'audio_urls', 'audios'], 10) };
}
export function buildSubmitRequest(ctx) {
    return { url: ctx.baseUrl + '/v1/videos', method: 'POST', headers: { Authorization: 'Bearer ' + ctx.apiKey, 'Content-Type': 'application/json' },
        body: requestBody(ctx.requestBody, ctx.model) };
}
export function parseSubmitResponse(_ctx, response) { return { taskId: id(response.body?.id), taskData: { status: 'queued' } }; }
export function buildQueryRequest(ctx) { return { url: ctx.baseUrl + '/v1/videos/' + id(ctx.taskId), method: 'GET', headers: { Authorization: 'Bearer ' + ctx.apiKey } }; }
export function parseTaskResult(ctx, body) {
    if (id(body.id) !== id(ctx.taskId)) throw new Error('Task response mismatch');
    if (body.status === 'completed') {
        if (!MEDIA_URL.test(body.video_url || '')) throw new Error('Invalid artifact URL');
        return { status: 'SUCCESS', progress: '100%', url: body.video_url };
    }
    if (body.status === 'failed') return { status: 'FAILURE', reason: String(body.error?.message || 'Video generation failed') };
    return { status: 'IN_PROGRESS' };
}
export function extractUsage() { return {}; }
export function listArtifacts(task) { return task.status === 'SUCCESS' && task.data?.video_url ? [{ key: 'video', type: 'video', mimeType: 'video/mp4' }] : []; }
export function buildContentRequest(ctx) {
    if (ctx.artifactKey !== 'video' || !MEDIA_URL.test(ctx.data?.video_url || '')) throw new Error('artifact_not_found');
    return { url: ctx.data.video_url, method: ctx.clientRequest.method, credentialless: true };
}
export const protocols = { openai_video: {
    decodeRequest(ctx) {
        if (ctx.body?.kind !== 'json' || !ctx.body.value || Array.isArray(ctx.body.value)) throw new Error('Use JSON and sd2.5-sss');
        const body = requestBody(ctx.body.value, ctx.model);
        return { kind: 'submit', model: ctx.model, action: body.image_refs.length ? 'image_to_video' : 'text_to_video', requestBody: body };
    },
    render(ctx, task) { return { ...(task.status === 'SUCCESS' && ctx.artifacts?.video?.url ? { video_url: ctx.artifacts.video.url } : {}),
        ...(task.status === 'FAILURE' ? { error: { code: 'video_generation_failed', message: '视频生成失败，请联系管理员查询任务记录' } } : {}) }; }
} };
