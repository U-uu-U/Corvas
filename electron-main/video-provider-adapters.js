const { isGlobalAiOpcModel, globalAiOpcEndpoint } = require('./globalaiopc-video.cjs');
const { isStarFrameModel, starFrameEndpoint } = require('./starframe-video.cjs');
const path = require('node:path');
const { isSd2FastProvider, getSd2FastDurationConstraint, createSd2FastDurationError } = require('../shared/sd2-fast-validation.cjs');
const modelParameterRules = require('../shared/model-parameter-rules.cjs');

const ZHUBO_VIDEO_MODELS = Object.freeze({
    'LongXia-video-seedance2_5-standard-480p-express-PerSecond': { resolution: '480p', maxDuration: 25, audioMegabytes: 15, audioExtensions: ['.mp3'] },
    'LongXia-video-seedance2_5-standard-720p-express-PerSecond': { resolution: '720p', maxDuration: 25, audioMegabytes: 15, audioExtensions: ['.mp3'] },
    'seedance-2.5-480p': { resolution: '480p', maxDuration: 30, audioMegabytes: 20, audioExtensions: ['.mp3', '.wav'] },
    'seedance-2.5-720p': { resolution: '720p', maxDuration: 30, audioMegabytes: 20, audioExtensions: ['.mp3', '.wav'] },
    'seedance-2.5-1080p': { resolution: '1080p', maxDuration: 30, audioMegabytes: 20, audioExtensions: ['.mp3', '.wav'] }
});

const HM_SEEDANCE20_MODELS = Object.freeze({
    'SD2.0FAST813': { resolutions: ['720p', '1080p', '2k'], references: { image: 8, video: 1, audio: 3 } },
    'SD2.0MINI503': { resolutions: ['720p'], references: { image: 5, video: 0, audio: 3 } }
});

function getHmSeedance20Spec(model, endpoint) {
    const id = String(model || '').trim();
    if (!Object.hasOwn(HM_SEEDANCE20_MODELS, id)) return null;
    try {
        return ['art.ravenhash.org', 'cart.ravenhash.org', 'video.zhubo.asia']
            .includes(new URL(String(endpoint || '').trim()).hostname.toLowerCase()) ? HM_SEEDANCE20_MODELS[id] : null;
    } catch { return null; }
}

function getZhuboVideoModelSpec(model, endpoint) {
    const id = String(model || '').trim();
    if (!Object.hasOwn(ZHUBO_VIDEO_MODELS, id)) return null;
    try {
        return ['art.ravenhash.org', 'cart.ravenhash.org', 'video.zhubo.asia']
            .includes(new URL(String(endpoint || '').trim()).hostname.toLowerCase()) ? ZHUBO_VIDEO_MODELS[id] : null;
    } catch { return null; }
}

function assertZhuboVideoReferenceFile(model, endpoint, { filePath, size, mediaType }) {
    const spec = getZhuboVideoModelSpec(model, endpoint);
    if (!spec) return;
    if (mediaType === 'image' && size > 20 * 1024 * 1024) throw new Error('主播参考图片不能超过 20 MB');
    if (mediaType !== 'audio') return;
    if (!spec.audioExtensions.includes(path.extname(filePath).toLowerCase())) {
        throw new Error(`主播音频参考仅支持 ${spec.audioExtensions.map(extension => extension.slice(1).toUpperCase()).join(' 或 ')}`);
    }
    if (size > spec.audioMegabytes * 1024 * 1024) throw new Error(`主播音频参考不能超过 ${spec.audioMegabytes} MB`);
}

function isMiniMaxH3Model(model) {
    return /minimax[^a-z0-9]*h3/i.test(String(model || ''));
}

function isSeedance25BackupModel(model) {
    return /^sd2(?:\.5|_5|-5)(?:-route[12]|-haidiyue-face)?$/i.test(String(model || '').trim());
}

function isSeedance25Model(model) {
    return isSeedance25BackupModel(model)
        || /seedance[^a-z0-9]*(?:v[^a-z0-9]*)?2[._-]?5/i.test(String(model || ''));
}

function isSeedanceVideoModel(model) {
    return isSeedance25Model(model) || /^seedance_v2\.0-933$/i.test(String(model || '').trim())
        || Object.hasOwn(HM_SEEDANCE20_MODELS, String(model || '').trim());
}

function isYueqiPro720Model(model, endpoint) {
    if (String(model || '').trim().toLowerCase() !== 'seedance-2.5-pro-720') return false;
    try {
        return ['art.ravenhash.org', 'cart.ravenhash.org', 'yueqi.icu']
            .includes(new URL(String(endpoint || '').trim()).hostname.toLowerCase());
    } catch { return false; }
}

function isYueqiFastModel(model, endpoint) {
    return isSd2FastProvider({ model, endpoint });
}

function isYihongSuperModel(model, endpoint) {
    if (!['seedance2.5 super', 'seedance-2.5-super'].includes(String(model || '').trim())) return false;
    try {
        return ['art.ravenhash.org', 'cart.ravenhash.org', 'yihongapi.com']
            .includes(new URL(String(endpoint || '').trim()).hostname.toLowerCase());
    } catch { return false; }
}

function seedanceReferenceLimits(model, endpoint) {
    const id = String(model || '').trim().toLowerCase();
    const hm20 = getHmSeedance20Spec(model, endpoint);
    if (hm20) return { ...hm20.references };
    if (isYihongSuperModel(model, endpoint)) return { image: 30, video: 10, audio: 10 };
    if (getZhuboVideoModelSpec(model, endpoint)) return { image: 30, video: 0, audio: 10 };
    if (isYueqiFastModel(model, endpoint)) return { image: 9, video: 0, audio: 3 };
    if (isYueqiPro720Model(model, endpoint)) return { image: 30, video: 10, audio: 10 };
    if (id === 'seedance-2.5-pro') return { image: 30, video: 10, audio: 10 };
    if (id === 'seedance_v2.0-933') return { image: 9, video: 3, audio: 3 };
    if (id === 'seedance_v2.5-101010') return { image: 10, video: 10, audio: 10 };
    if (id === 'seedance_v2.5-301010') return { image: 30, video: 10, audio: 10 };
    return { image: isSeedance25BackupModel(model) ? 9 : 10, video: 0, audio: 0 };
}

function seedance25ReferenceImageLimit(model, endpoint) {
    return seedanceReferenceLimits(model, endpoint).image;
}

function resolveSeedance25AspectRatio(selectedRatio, width, height) {
    const selected = String(selectedRatio || '').trim();
    if (selected && selected !== 'adaptive') return selected;

    const numericWidth = Number(width);
    const numericHeight = Number(height);
    if (!(numericWidth > 0) || !(numericHeight > 0)) return '16:9';

    const actual = numericWidth / numericHeight;
    const ratios = ['16:9', '9:16', '1:1', '4:3', '3:4'];
    return ratios.reduce((closest, candidate) => {
        const [candidateWidth, candidateHeight] = candidate.split(':').map(Number);
        const [closestWidth, closestHeight] = closest.split(':').map(Number);
        const candidateDistance = Math.abs(Math.log(actual / (candidateWidth / candidateHeight)));
        const closestDistance = Math.abs(Math.log(actual / (closestWidth / closestHeight)));
        return candidateDistance < closestDistance ? candidate : closest;
    }, ratios[0]);
}

function videoPayloadObject(payload, key) {
    const value = payload?.[key];
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function taskIdFromVideoQueryUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
        const url = new URL(value, 'https://relative.invalid');
        const match = url.pathname.match(/\/v1\/(?:videos(?:\/generations)?|video\/generations|tasks)\/([a-z0-9_-]+)\/?$/i);
        return match?.[1] || '';
    } catch { return ''; }
}

function getVideoTaskId(payload) {
    const data = videoPayloadObject(payload, 'data');
    const result = videoPayloadObject(payload, 'result');
    const value = payload?.task_id || payload?.id
        || data?.task_id || data?.id
        || result?.task_id || result?.id;
    if (value != null && String(value).trim()) return String(value).trim();
    // Some relays wrap status_url as data[].url and drop the original task ID.
    const candidates = [payload?.status_url, data?.status_url, result?.status_url,
        payload?.url, data?.url, result?.url,
        ...(Array.isArray(payload?.data) ? payload.data.flatMap(item => typeof item === 'string'
            ? [item] : [item?.status_url, item?.url]) : [])];
    return candidates.map(taskIdFromVideoQueryUrl).find(Boolean) || '';
}

function getVideoTaskStatus(payload) {
    const data = videoPayloadObject(payload, 'data');
    const result = videoPayloadObject(payload, 'result');
    const output = videoPayloadObject(payload, 'output');
    return String(payload?.status || data?.status || result?.status || output?.status || '').trim();
}

function getVideoTaskProgress(payload) {
    const data = videoPayloadObject(payload, 'data');
    const result = videoPayloadObject(payload, 'result');
    const output = videoPayloadObject(payload, 'output');
    return payload?.progress ?? data?.progress ?? result?.progress ?? output?.progress ?? null;
}

function getVideoResultUrl(payload) {
    const status = getVideoTaskStatus(payload).toLowerCase();
    if (status && !['completed', 'succeeded', 'success'].includes(status)) return '';
    const data = videoPayloadObject(payload, 'data');
    const result = videoPayloadObject(payload, 'result');
    const output = videoPayloadObject(payload, 'output');
    const video = videoPayloadObject(payload, 'video');
    const content = videoPayloadObject(payload, 'content');
    const dataItems = Array.isArray(payload?.data) ? payload.data : [];
    const firstData = dataItems[0] || null;
    const firstContent = Array.isArray(payload?.content) ? payload.content[0] : null;
    const statusUrls = new Set([
        payload?.status_url, data?.status_url, result?.status_url, output?.status_url
    ].filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()));
    const explicitMediaUrls = new Set([
        payload, data, result, output, video, content, firstContent, ...dataItems
    ].flatMap(item => item && typeof item === 'object'
        ? [item.video_url, item.result_url, item.output_url, item.download_url] : [])
        .filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()));
    const arrayDataCandidates = dataItems.flatMap(item => {
        if (typeof item === 'string') return [item];
        if (!item || typeof item !== 'object') return [];
        return [
            item.video_url, item.result_url, item.output_url,
            item.download_url, item.url
        ];
    });
    const candidates = [
        typeof firstData === 'string' ? firstData : null,
        firstData?.video_url, firstData?.result_url, firstData?.output_url,
        firstData?.download_url, firstData?.url,
        ...arrayDataCandidates,
        typeof firstContent === 'string' ? firstContent : null,
        firstContent?.video_url, firstContent?.url,
        content?.video_url, content?.url,
        payload?.video_url, payload?.result_url, payload?.output_url, payload?.download_url, payload?.url,
        video?.video_url, video?.download_url, video?.url,
        data?.video_url, data?.result_url, data?.output_url, data?.download_url, data?.url,
        result?.video_url, result?.result_url, result?.output_url, result?.download_url, result?.url,
        output?.video_url, output?.result_url, output?.output_url, output?.download_url, output?.url,
        payload?.metadata?.url
    ];
    const taskId = getVideoTaskId(payload);
    return candidates.find(value => {
        if (typeof value !== 'string' || !value.trim()) return false;
        const normalized = value.trim();
        if (statusUrls.has(normalized) || taskIdFromVideoQueryUrl(normalized)) return false;
        // Explicit media fields can contain extensionless signed paths ending in the task ID.
        if (explicitMediaUrls.has(normalized)) return true;
        if (!taskId) return true;
        try {
            const pathname = new URL(normalized).pathname.replace(/\/+$/, '');
            return !pathname.endsWith(`/${encodeURIComponent(taskId)}`)
                && !pathname.endsWith(`/${taskId}`);
        } catch (_) {
            return true;
        }
    }) || '';
}

/**
 * 判断视频响应是否表示失败，并给出**可展示**的失败文案。
 *
 * 调用方（mcp-bridge 的轮询与提交路径）同时依赖返回值的真假：非空表示确认失败。
 * 因此这里保留原有的全部检测分支，只把「返回上游原文」换成 CATALOG 文案——
 * 上游 message / failReason / errorText 仅用于让 mapLocalError 做分类，不再回显。
 */
function getVideoPayloadError(payload = {}) {
    const { readPublicError, failureNode, mapLocalError } = require('../shared/public-api-error.cjs');
    const mapped = readPublicError(payload);
    if (mapped) return mapped.message;
    const failure = failureNode(payload);
    const data = videoPayloadObject(payload, 'data');
    const result = videoPayloadObject(payload, 'result');
    const error = payload?.error ?? data?.error ?? result?.error ?? failure?.error ?? failure?.Error;
    const message = typeof error === 'string'
        ? error
        : error?.message || payload?.message || payload?.msg || data?.message || result?.message || failure?.message || failure?.msg
            || failure?.failReason || failure?.fail_reason || failure?.failure_reason || failure?.error_message || failure?.errorMessage
            || payload?.metadata?.fail_reason || '';
    const status = getVideoTaskStatus(payload).toLowerCase();
    // terminal: true 让分类结果落在确定失败一侧，与下游的 UPSTREAM_TASK_FAILED 归类一致。
    const publicMessage = () => mapLocalError(200, payload, { query: true, terminal: true }).error;

    if (['failed', 'error', 'cancelled', 'canceled', 'rejected'].includes(status)) {
        return publicMessage();
    }

    // Some OpenAI-compatible video relays report upstream failures as HTTP 200
    // with only an error object and no top-level status/code.
    if (error && message) return publicMessage();
    if (failure) return publicMessage();

    const code = String(payload?.code ?? data?.code ?? result?.code ?? '').trim().toLowerCase();
    if (message && code && !['0', '1', '200', 'success', 'ok'].includes(code)) {
        return publicMessage();
    }
    return '';
}

function buildSeedance25RequestBody({
    endpoint,
    model,
    prompt,
    duration,
    aspectRatio,
    resolution,
    referenceImages = [],
    referenceVideos = [],
    referenceAudios = []
    } = {}) {
    const hm20 = getHmSeedance20Spec(model, endpoint);
    const label = hm20 || /^seedance_v2\.0-933$/i.test(String(model || '').trim()) ? 'Seedance 2.0' : 'Seedance 2.5';
    const isYueqiPro720 = isYueqiPro720Model(model, endpoint);
    const isYihongSuper = isYihongSuperModel(model, endpoint);
    const zhuboSpec = getZhuboVideoModelSpec(model, endpoint);
    const minDuration = isYihongSuper ? 5 : isYueqiPro720 ? 1 : 4;
    const maxDuration = zhuboSpec?.maxDuration ?? (isYueqiPro720 ? 60 : label === 'Seedance 2.0' ? 15 : 30);
    const promptValue = String(prompt || '').trim();
    if (!promptValue) throw new Error(`${label} 提示词不能为空`);

    const durationValue = duration === undefined || duration === null || duration === ''
        ? (isYihongSuper ? 5 : isYueqiPro720 ? 10 : maxDuration)
        : Number(duration);
    if (isSeedance25BackupModel(model)) {
        if (durationValue !== 30) {
            throw new Error('Seedance 2.5 备用路线仅支持固定 30 秒视频');
        }
    } else if (!Number.isInteger(durationValue) || durationValue < minDuration || durationValue > maxDuration) {
        throw new Error(`${label} 时长仅支持 ${minDuration} 到 ${maxDuration} 秒的整数`);
    }

    const images = Array.isArray(referenceImages)
        ? referenceImages
            .map(image => typeof image === 'string' ? image : image?.url)
            .map(image => String(image || '').trim())
            .filter(Boolean)
        : [];
    const referenceImageLimit = seedance25ReferenceImageLimit(model, endpoint);
    if (images.length > referenceImageLimit) {
        throw new Error(`${label} 最多支持 ${referenceImageLimit} 张参考图片`);
    }
    const urls = values => (Array.isArray(values) ? values : [])
        .map(value => String(typeof value === 'string' ? value : value?.url || '').trim()).filter(Boolean);
    const videos = urls(referenceVideos);
    const audios = urls(referenceAudios);
    const limits = seedanceReferenceLimits(model, endpoint);
    if (videos.length > limits.video) throw new Error(`${label} 最多支持 ${limits.video} 个参考视频`);
    if (audios.length > limits.audio) throw new Error(`${label} 最多支持 ${limits.audio} 段参考音频`);

    const ratioValue = aspectRatio == null ? '' : String(aspectRatio).trim();
    const allowedRatios = ['16:9', '9:16', '1:1', '4:3', '3:4'];
    if (isYihongSuper) allowedRatios.push('21:9');
    if (ratioValue && !allowedRatios.includes(ratioValue)) {
        throw new Error(`${label} 不支持画幅比例 ${ratioValue}`);
    }

    if (isYueqiPro720 && resolution && resolution !== '720p') {
        throw new Error('Seedance 2.5 Pro 720 仅支持 720p');
    }
    if (isYihongSuper && resolution && resolution !== '720p') {
        throw new Error('Seedance 2.5 Super 仅支持 720p');
    }
    if (hm20 && resolution && !hm20.resolutions.includes(resolution)) {
        throw new Error(`Seedance 2.0 当前模型仅支持 ${hm20.resolutions.join(' / ')}`);
    }
    if (hm20 && [...images, ...videos, ...audios].some(value => {
        try { return !['http:', 'https:'].includes(new URL(value).protocol); } catch { return true; }
    })) throw new Error('Seedance 2.0 参考素材必须是公网链接');
    if (isYihongSuper && [...images, ...videos, ...audios].some(value => {
        try { return new URL(value).protocol !== 'https:'; } catch { return true; }
    })) throw new Error('Seedance 2.5 Super 参考素材必须是 HTTPS 链接');
    if (zhuboSpec && resolution && resolution !== zhuboSpec.resolution) {
        throw new Error(`主播当前模型仅支持 ${zhuboSpec.resolution}`);
    }
    const body = {
        model: String(model || '').trim(),
        prompt: promptValue,
        resolution: hm20 ? (resolution || '720p')
            : zhuboSpec?.resolution ?? (String(model).toLowerCase() === 'seedance-2.5-pro' ? (resolution || '720p') : '720p'),
        seconds: durationValue
    };
    if (!hm20 && !zhuboSpec && !['480p', '720p'].includes(body.resolution)) throw new Error(`${label} Pro 仅支持 480p 或 720p`);
    if (ratioValue) body.ratio = ratioValue;
    if (images.length > 0) body.image_urls = images;
    if (videos.length > 0) body.video_urls = videos;
    if (audios.length > 0) body.audio_urls = audios;
    return body;
}

function buildYueqiFastRequestBody({
    endpoint,
    model,
    prompt,
    duration,
    aspectRatio,
    resolution,
    modelConfigEntry,
    referenceImages = [],
    referenceVideos = [],
    referenceAudios = []
} = {}) {
    if (!isYueqiFastModel(model, endpoint)) throw new Error('SD2 Fast 不支持当前模型或 API 地址');
    const promptValue = String(prompt || '').trim();
    if (!promptValue) throw new Error('SD2 Fast 提示词不能为空');
    const resolutionValue = String(resolution || '720p').trim().toLowerCase();
    const remoteRules = modelConfigEntry?.parameterRules !== undefined;
    if (!remoteRules && !['480p', '720p'].includes(resolutionValue)) throw new Error('SD2 Fast 仅支持 480p 或 720p');
    const durationConstraint = getSd2FastDurationConstraint({ model, endpoint }, resolutionValue);
    const durationValue = duration === undefined || duration === null || duration === '' ? 10 : Number(duration);
    if (!remoteRules && (!Number.isInteger(durationValue) || durationValue < durationConstraint.min || durationValue > durationConstraint.max)) {
        throw createSd2FastDurationError();
    }
    const ratioValue = String(aspectRatio || '16:9').trim();
    if (!remoteRules && !['16:9', '9:16', '1:1', '4:3', '3:4'].includes(ratioValue)) {
        throw new Error(`SD2 Fast 不支持画幅比例 ${ratioValue}`);
    }
    const urls = values => (Array.isArray(values) ? values : [])
        .map(value => String(typeof value === 'string' ? value : value?.url || '').trim()).filter(Boolean);
    const images = urls(referenceImages);
    const videos = urls(referenceVideos);
    const audios = urls(referenceAudios);
    if (remoteRules) {
        const result = modelParameterRules.validateModelParameterRequest(modelConfigEntry,
            { resolutionTier: resolutionValue, duration: durationValue, ratio: ratioValue },
            { image: images.length, video: videos.length, audio: audios.length });
        if (!result.ok) throw modelParameterRules.createParameterValidationError(result.issues);
    } else {
        if (images.length > 9) throw new Error('SD2 Fast 最多支持 9 张参考图片');
        if (videos.length > 0) throw new Error('SD2 Fast 不支持参考视频，请改用参考图片或音频');
        if (audios.length > 3) throw new Error('SD2 Fast 最多支持 3 段参考音频');
    }
    const body = {
        model: String(model).trim(),
        prompt: promptValue,
        resolution: resolutionValue,
        aspect_ratio: ratioValue,
        duration: durationValue,
        seconds: String(durationValue)
    };
    if (images.length > 0) body.image_urls = images;
    if (videos.length > 0) body.video_urls = videos;
    if (audios.length > 0) body.audio_urls = audios;
    return body;
}

function videoModelFilePrefix(model) {
    const value = String(model || '').trim();
    if (isMiniMaxH3Model(value)) return 'minimax_h3';
    if (isSeedance25Model(value)) return 'seedance_2_5';
    if (/seedance[^a-z0-9]*(?:v)?2(?:[._-]?0)?|doubao-seedance-2|artsdance[^a-z0-9]*2/i.test(value)) {
        return 'seedance_2_0';
    }
    const normalized = value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);
    return normalized || 'video';
}

function isMiniMaxH3NativeEndpoint(endpoint) {
    try {
        const url = new URL(String(endpoint || '').trim());
        return /\/kyyReactApiServer\/v2\/model-center\/tasks\/?$/i.test(url.pathname);
    } catch (_) {
        return false;
    }
}

function isMiniMaxH3PerSecondEndpoint(endpoint) {
    try {
        const url = new URL(String(endpoint || '').trim());
        return /\/v1\/videos\/?$/i.test(url.pathname);
    } catch (_) {
        return false;
    }
}

function buildOpenAiVideoEndpoint(endpoint) {
    const raw = String(endpoint || '').trim();
    if (!raw) return '';
    try {
        const url = new URL(raw);
        let pathName = url.pathname.replace(/\/+$/, '');
        if (!pathName || pathName === '/') {
            pathName = '/v1/video/generations';
        } else if (/\/v1$/i.test(pathName)) {
            pathName += '/video/generations';
        } else if (/\/(?:chat\/completions|responses|completions|models|images\/(?:generations|edits))$/i.test(pathName)) {
            pathName = pathName.replace(/\/(?:chat\/completions|responses|completions|models|images\/(?:generations|edits))$/i, '/video/generations');
        } else if (!/\/video\/generations$/i.test(pathName)) {
            pathName += '/video/generations';
        }
        url.pathname = pathName;
        url.search = '';
        url.hash = '';
        return url.toString();
    } catch (_) {
        return raw;
    }
}

function buildUnifiedVideoEndpoint(endpoint) {
    const raw = String(endpoint || '').trim();
    if (!raw) return '';
    try {
        const url = new URL(raw);
        let pathName = url.pathname.replace(/\/+$/, '');
        if (!pathName || pathName === '/') {
            pathName = '/v1/videos';
        } else if (/\/v1$/i.test(pathName)) {
            pathName += '/videos';
        } else if (/\/video\/generations$/i.test(pathName)) {
            pathName = pathName.replace(/\/video\/generations$/i, '/videos');
        } else if (/\/(?:chat\/completions|responses|completions|models|images\/(?:generations|edits))$/i.test(pathName)) {
            pathName = pathName.replace(/\/(?:chat\/completions|responses|completions|models|images\/(?:generations|edits))$/i, '/videos');
        } else if (!/\/videos$/i.test(pathName)) {
            pathName += '/videos';
        }
        url.pathname = pathName;
        url.search = '';
        url.hash = '';
        return url.toString();
    } catch (_) {
        return raw;
    }
}

function isEnterpriseSub2ApiEndpoint(endpoint) {
    try {
        return new URL(String(endpoint || '').trim()).hostname.toLowerCase() === 'vids.ravenhash.org';
    } catch {
        return false;
    }
}

function buildEnterpriseSub2ApiVideoBody({
    model,
    prompt,
    duration,
    aspectRatio,
    resolution,
    modelConfigEntry,
    referenceImages = [],
    referenceVideos = [],
    referenceAudios = []
} = {}) {
    const modelId = String(model || '').trim();
    if (!modelId) throw new Error('企业站视频模型名称不能为空');
    const promptValue = String(prompt || '').trim();
    if (!promptValue) throw new Error('视频提示词不能为空');

    const durationOpt = modelConfigEntry?.options?.duration;
    const minDuration = Number.isInteger(durationOpt?.min) ? durationOpt.min : 4;
    const maxDuration = Number.isInteger(durationOpt?.max) ? durationOpt.max : 30;
    const defaultDuration = Number.isInteger(durationOpt?.default) ? durationOpt.default : Math.min(maxDuration, Math.max(minDuration, 5));
    const durationValue = duration === undefined || duration === null || duration === '' ? defaultDuration : Number(duration);
    if (!Number.isInteger(durationValue) || durationValue < minDuration || durationValue > maxDuration) {
        throw new Error(`${modelId} 时长仅支持 ${minDuration} 到 ${maxDuration} 秒的整数`);
    }

    const resOpt = modelConfigEntry?.options?.resolutionTier;
    const fixedRes = resOpt?.type === 'fixed' && typeof resOpt.value === 'string' ? resOpt.value.toLowerCase() : '';
    const allowedRes = resOpt?.type === 'enum' && Array.isArray(resOpt.values)
        ? resOpt.values.map(v => String(v).toLowerCase())
        : (fixedRes ? [fixedRes] : ['480p', '720p', '1080p']);
    const resolutionValue = String(resolution || fixedRes || resOpt?.default || '720p').trim().toLowerCase();
    if (allowedRes.length && !allowedRes.includes(resolutionValue)) {
        throw new Error(`${modelId} 仅支持分辨率 ${allowedRes.join(' / ')}`);
    }

    const ratioValue = aspectRatio == null ? '' : String(aspectRatio).trim();
    const allowedRatios = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
    if (ratioValue && ratioValue !== 'adaptive' && !allowedRatios.includes(ratioValue)) {
        throw new Error(`${modelId} 不支持画幅比例 ${ratioValue}`);
    }

    const toUrls = values => (Array.isArray(values) ? values : [])
        .map(v => String(typeof v === 'string' ? v : v?.url || '').trim())
        .filter(Boolean);
    const images = toUrls(referenceImages);
    const videos = toUrls(referenceVideos);
    const audios = toUrls(referenceAudios);

    const caps = modelConfigEntry?.capabilities || {};
    const maxImg = caps.referenceImages?.supported === false ? 0 : (Number.isInteger(caps.referenceImages?.max) ? caps.referenceImages.max : 30);
    const maxVid = caps.referenceVideos?.supported === false ? 0 : (Number.isInteger(caps.referenceVideos?.max) ? caps.referenceVideos.max : 10);
    const maxAud = caps.referenceAudios?.supported === false ? 0 : (Number.isInteger(caps.referenceAudios?.max) ? caps.referenceAudios.max : 10);
    if (images.length > maxImg) throw new Error(`${modelId} 最多支持 ${maxImg} 张参考图片`);
    if (videos.length > maxVid) throw new Error(maxVid === 0 ? `${modelId} 不支持参考视频` : `${modelId} 最多支持 ${maxVid} 个参考视频`);
    if (audios.length > maxAud) throw new Error(maxAud === 0 ? `${modelId} 不支持参考音频` : `${modelId} 最多支持 ${maxAud} 段参考音频`);

    const body = {
        model: modelId,
        prompt: promptValue,
        resolution: resolutionValue,
        duration: durationValue,
        seconds: durationValue
    };
    if (ratioValue && ratioValue !== 'adaptive') {
        body.aspect_ratio = ratioValue;
        body.ratio = ratioValue;
    }
    if (images.length > 0) body.image_urls = images;
    if (videos.length > 0) body.video_urls = videos;
    if (audios.length > 0) body.audio_urls = audios;
    return body;
}

function buildVideoGenerationEndpoint(endpoint, model) {
    if (isEnterpriseSub2ApiEndpoint(endpoint)) {
        return buildUnifiedVideoEndpoint(endpoint);
    }
    if (String(model || '').trim() === 'b_seedance_v2.0') {
        try {
            if (new URL(String(endpoint || '').trim()).origin === 'https://ai.ravenhash.org') return buildUnifiedVideoEndpoint(endpoint);
        } catch { /* Invalid URLs retain the normal validation path. */ }
    }
    if (isStarFrameModel(model)) return starFrameEndpoint(endpoint);
    if (isGlobalAiOpcModel(model)) return globalAiOpcEndpoint(endpoint);
    if (isYueqiFastModel(model, endpoint)) {
        return new URL(String(endpoint).trim()).hostname.toLowerCase() === 'yueqi.icu'
            ? buildUnifiedVideoEndpoint(endpoint)
            : buildOpenAiVideoEndpoint(endpoint);
    }
    if (getZhuboVideoModelSpec(model, endpoint)) {
        const url = new URL(String(endpoint).trim());
        if (url.hostname.toLowerCase() === 'video.zhubo.asia') return buildUnifiedVideoEndpoint(endpoint);
        url.pathname = url.pathname.replace(/\/videos\/?$/i, '/video/generations');
        return buildOpenAiVideoEndpoint(url.toString());
    }
    if (isSeedanceVideoModel(model)) {
        try {
            const url = new URL(String(endpoint || '').trim());
            const isDirectUpstream = url.hostname.toLowerCase() === 'video.zhubo.asia'
                || (url.hostname.toLowerCase() === 'yihongapi.com' && isYihongSuperModel(model, endpoint))
                || (url.hostname.toLowerCase() === 'yueqi.icu' && isYueqiPro720Model(model, endpoint))
                || /\/v1\/videos\/?$/i.test(url.pathname);
            return isDirectUpstream
                ? buildUnifiedVideoEndpoint(endpoint)
                : buildOpenAiVideoEndpoint(endpoint);
        } catch (_) {
            return buildOpenAiVideoEndpoint(endpoint);
        }
    }
    if (!isMiniMaxH3Model(model)) return buildOpenAiVideoEndpoint(endpoint);
    if (isMiniMaxH3NativeEndpoint(endpoint) || isMiniMaxH3PerSecondEndpoint(endpoint)) {
        return String(endpoint).trim();
    }
    return buildOpenAiVideoEndpoint(endpoint);
}

function normalizeMiniMaxH3RequestModel(model, endpoint) {
    const value = String(model || '').trim();
    if (!isMiniMaxH3NativeEndpoint(endpoint) || !isMiniMaxH3Model(value)) return value;
    return 'MiniMax-H3-c1';
}

const MINIMAX_H3_STANDARD_SIZES = {
    '480p': {
        '16:9': '864x480', '9:16': '480x864', '1:1': '640x640', '2:3': '544x800',
        '3:2': '800x544', '3:4': '576x736', '4:3': '736x576', '21:9': '992x416'
    },
    '768p': {
        '16:9': '1376x768', '9:16': '768x1376', '1:1': '1024x1024', '2:3': '832x1248',
        '3:2': '1248x832', '3:4': '896x1184', '4:3': '1184x896', '21:9': '1568x672'
    },
    '1080p': {
        '16:9': '1920x1088', '9:16': '1088x1920', '1:1': '1440x1440', '2:3': '1184x1760',
        '3:2': '1760x1184', '3:4': '1248x1664', '4:3': '1664x1248', '21:9': '2208x960'
    }
};

function normalizeMiniMaxH3PerSecondResolution(resolution) {
    const value = String(resolution || '2k').trim().toLowerCase();
    // Keep old 720p nodes usable with the upstream's nearest documented tier.
    if (value === '720p') return '768p';
    if (['480p', '768p', '1080p', '2k', '4k'].includes(value)) return value;
    throw new Error(`MiniMax H3 不支持输出分辨率 ${resolution}`);
}

function buildMiniMaxH3PerSecondBody({
    model,
    prompt,
    duration,
    aspectRatio,
    resolution,
    referenceImages,
    referenceVideos,
    referenceAudios
}) {
    const ratio = String(aspectRatio || '16:9').trim();
    const resolutionTier = normalizeMiniMaxH3PerSecondResolution(resolution);
    const upscaled = resolutionTier === '2k' || resolutionTier === '4k';
    const hasImages = referenceImages.length > 0;
    const hasVideoOrAudio = referenceVideos.length > 0 || referenceAudios.length > 0;
    const firstLastFrame = hasImages && referenceImages.length <= 2 && !hasVideoOrAudio;
    const workflow = upscaled
        ? (firstLastFrame ? 'cf-fl2v' : 'cf-multi-reference')
        : (!hasImages && !hasVideoOrAudio
            ? 'text-to-video'
            : (firstLastFrame ? 'fl2v' : 'multi-reference'));
    const size = upscaled
        ? resolutionTier.toUpperCase()
        : MINIMAX_H3_STANDARD_SIZES[resolutionTier]?.[ratio];
    if (!size) throw new Error(`MiniMax H3 的 ${resolutionTier} 不支持画幅比例 ${ratio}`);

    const body = {
        model: String(model || '').trim(),
        prompt,
        seconds: duration,
        workflow_id: workflow,
        size
    };
    if (upscaled) body.aspect_ratio = ratio;
    if (referenceImages.length > 0) body.images = referenceImages;
    if (referenceVideos.length === 1) body.reference_video = referenceVideos[0];
    if (referenceVideos.length > 1) body.reference_videos = referenceVideos;
    if (referenceAudios.length === 1) body.reference_audio = referenceAudios[0];
    if (referenceAudios.length > 1) body.reference_audios = referenceAudios;
    return body;
}

function buildMiniMaxH3RelayBody({
    model,
    prompt,
    duration,
    aspectRatio,
    resolution,
    referenceImages,
    referenceVideos,
    referenceAudios
}) {
    const body = {
        model: String(model || '').trim(),
        prompt,
        resolution: normalizeMiniMaxH3PerSecondResolution(resolution),
        duration
    };
    if (aspectRatio) body.aspect_ratio = aspectRatio;
    if (referenceImages.length === 1) {
        body.first_image = referenceImages[0];
    } else if (referenceImages.length === 2) {
        body.first_image = referenceImages[0];
        body.last_image = referenceImages[1];
    } else if (referenceImages.length > 2) {
        body.reference_images = referenceImages;
    }
    if (referenceVideos.length > 0) body.reference_videos = referenceVideos;
    if (referenceAudios.length > 0) body.reference_audios = referenceAudios;
    return body;
}

function buildMiniMaxH3RequestBody({
    endpoint,
    model,
    prompt,
    duration,
    aspectRatio,
    resolution,
    referenceImages = [],
    referenceVideos = [],
    referenceAudios = []
} = {}) {
    const promptValue = String(prompt || '').trim();
    if (!promptValue) throw new Error('MiniMax H3 提示词不能为空');
    if (promptValue.length > 5000) throw new Error('MiniMax H3 提示词不能超过 5000 个字符');

    const durationValue = duration === undefined || duration === null || duration === ''
        ? 4
        : Number(duration);
    if (!Number.isInteger(durationValue) || durationValue < 4 || durationValue > 15) {
        throw new Error('MiniMax H3 视频时长必须在 4 到 15 秒之间');
    }

    const ratioValue = String(aspectRatio || '16:9').trim();
    const allowedRatios = ['16:9', '9:16', '1:1', '2:3', '3:2', '4:3', '3:4', '21:9'];
    if (!allowedRatios.includes(ratioValue)) {
        throw new Error(`MiniMax H3 不支持画幅比例 ${ratioValue}`);
    }

    const imageUrls = referenceImages.map(String).map(value => value.trim()).filter(Boolean);
    const videoUrls = referenceVideos.map(String).map(value => value.trim()).filter(Boolean);
    const audioUrls = referenceAudios.map(String).map(value => value.trim()).filter(Boolean);
    if (imageUrls.length > 9) throw new Error('MiniMax H3 最多支持 9 张参考图片');
    if (videoUrls.length > 3) throw new Error('MiniMax H3 最多支持 3 个参考视频');
    if (audioUrls.length > 3) throw new Error('MiniMax H3 最多支持 3 个参考音频');

    if (isMiniMaxH3PerSecondEndpoint(endpoint)) {
        return buildMiniMaxH3PerSecondBody({
            model,
            prompt: promptValue,
            duration: durationValue,
            aspectRatio: ratioValue,
            resolution,
            referenceImages: imageUrls,
            referenceVideos: videoUrls,
            referenceAudios: audioUrls
        });
    }
    if (!isMiniMaxH3NativeEndpoint(endpoint)) {
        return buildMiniMaxH3RelayBody({
            model,
            prompt: promptValue,
            duration: durationValue,
            aspectRatio: ratioValue,
            resolution,
            referenceImages: imageUrls,
            referenceVideos: videoUrls,
            referenceAudios: audioUrls
        });
    }
    if (videoUrls.length > 0) throw new Error('MiniMax H3 当前任务中心直连接口不支持参考视频');

    const body = {
        model: normalizeMiniMaxH3RequestModel(model, endpoint),
        prompt: promptValue,
        duration: durationValue,
        aspect_ratio: ratioValue,
        resolution: '720p'
    };
    if (imageUrls.length > 0) body.reference_images = imageUrls;
    if (audioUrls.length > 0) body.reference_audios = audioUrls;
    return body;
}

function buildMiniMaxH3TaskEndpoint(generationEndpoint, taskId) {
    const url = new URL(generationEndpoint);
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/${encodeURIComponent(taskId)}`;
    url.search = '';
    url.hash = '';
    return url.toString();
}

function isMiniMaxH3UnavailableResponse(statusCode, responseText = '') {
    if (Number(statusCode) !== 400) return false;
    return /模型不可用|model[^\n]{0,40}(?:unavailable|not available)|upstream_error/i
        .test(String(responseText || ''));
}

module.exports = {
    assertZhuboVideoReferenceFile,
    buildEnterpriseSub2ApiVideoBody,
    buildMiniMaxH3RequestBody,
    buildMiniMaxH3TaskEndpoint,
    buildOpenAiVideoEndpoint,
    buildSeedance25RequestBody,
    buildYueqiFastRequestBody,
    buildVideoGenerationEndpoint,
    getVideoPayloadError,
    getVideoResultUrl,
    getVideoTaskId,
    getVideoTaskProgress,
    getVideoTaskStatus,
    getZhuboVideoModelSpec,
    getHmSeedance20Spec,
    isEnterpriseSub2ApiEndpoint,
    isMiniMaxH3Model,
    isMiniMaxH3NativeEndpoint,
    isMiniMaxH3PerSecondEndpoint,
    isMiniMaxH3UnavailableResponse,
    isSeedance25BackupModel,
    isSeedance25Model,
    isSeedanceVideoModel,
    isYihongSuperModel,
    isYueqiFastModel,
    seedanceReferenceLimits,
    normalizeMiniMaxH3RequestModel,
    resolveSeedance25AspectRatio,
    seedance25ReferenceImageLimit,
    videoModelFilePrefix
};
