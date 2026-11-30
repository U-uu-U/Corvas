'use strict';

const { isIP } = require('node:net');

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const VALID_ADAPTERS = new Set(['auto', 'newapi', 'sub2api', 'openai-compat']);
const VALID_PROTOCOLS = new Set([
    'openai-chat',
    'openai-responses',
    'anthropic-messages',
    'gemini-native',
    'image-generation',
    'openai-video'
]);
const VALID_AUTH_MODES = new Set(['bearer', 'x-api-key', 'x-goog-api-key']);
const VALID_KINDS = ['text', 'image', 'video'];

function isPrivateOrLocalHostname(hostname) {
    const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return true;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
        return true;
    }
    const zoneIndex = host.indexOf('%');
    const cleanHost = zoneIndex >= 0 ? host.slice(0, zoneIndex) : host;
    const ipVersion = isIP(cleanHost);
    if (!ipVersion) return false;
    if (ipVersion === 4) {
        const parts = cleanHost.split('.').map(Number);
        const [a, b] = parts;
        if (a === 0 || a === 10 || a === 127) return true;
        if (a === 169 && b === 254) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 100 && b >= 64 && b <= 127) return true;
        return false;
    }
    if (cleanHost === '::' || cleanHost === '::1') return true;
    if (cleanHost.startsWith('fc') || cleanHost.startsWith('fd')) return true;
    if (/^fe[89ab]/i.test(cleanHost)) return true;
    if (cleanHost.startsWith('::ffff:')) return isPrivateOrLocalHostname(cleanHost.slice(7));
    return false;
}

function normalizeSiteBaseUrl(input, { allowLocal = false } = {}) {
    let raw = String(input || '').trim();
    if (!raw) throw Object.assign(new Error('站点地址不能为空'), { code: 'INVALID_SITE_URL' });
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
        raw = `https://${raw}`;
    }
    let parsed;
    try {
        parsed = new URL(raw);
    } catch {
        throw Object.assign(new Error('站点地址不是有效的 HTTP(S) URL'), { code: 'INVALID_SITE_URL' });
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
        throw Object.assign(new Error('站点地址仅支持不含账号密码的 HTTP/HTTPS 协议'), { code: 'INVALID_SITE_URL' });
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || host.length > 253) {
        throw Object.assign(new Error('站点主机名无效'), { code: 'INVALID_SITE_URL' });
    }
    if (!allowLocal && isPrivateOrLocalHostname(host)) {
        throw Object.assign(new Error('出于安全限制，站点地址不能指向本机或内网地址'), { code: 'PRIVATE_SITE_URL' });
    }
    let pathname = parsed.pathname.replace(/\/+$/, '');
    const suffixes = [
        /\/v1beta(?:\/models(?:\/[^/]+)?)?$/i,
        /\/v1\/(?:chat\/completions|responses|completions|messages|models|images\/generations|videos(?:\/generations)?|pricing|usage)$/i,
        /\/v1$/i,
        /\/api(?:\/(?:pricing|status|user|token|v1).*)?$/i
    ];
    for (const pattern of suffixes) {
        if (pattern.test(pathname)) {
            pathname = pathname.replace(pattern, '');
            break;
        }
    }
    const rootPath = pathname.replace(/\/+$/, '');
    const origin = rootPath ? `${parsed.origin}${rootPath}` : parsed.origin;
    return {
        origin,
        originRoot: parsed.origin,
        host,
        apiBasePath: '/v1'
    };
}

function validateHostForSchema(host) {
    return typeof host === 'string' && host.length > 0 && host.length <= 253
        && /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(host);
}

async function readLimitedJson(response) {
    if (!response) return null;
    if (response.body && typeof response.body[Symbol.asyncIterator] === 'function') {
        const chunks = [];
        let size = 0;
        for await (const chunk of response.body) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            size += buf.length;
            if (size > MAX_BODY_BYTES) throw new Error('响应体超过 4 MiB 上限');
            chunks.push(buf);
        }
        const text = Buffer.concat(chunks).toString('utf8');
        return text ? JSON.parse(text) : null;
    }
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) throw new Error('响应体超过 4 MiB 上限');
    return text ? JSON.parse(text) : null;
}

async function fetchJsonGet(fetchImpl, url, headers = {}, timeoutMs = 12000) {
    try {
        const response = await fetchImpl(url, {
            method: 'GET',
            headers: { Accept: 'application/json', ...headers },
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs)
        });
        if (!response.ok) {
            await response.body?.cancel?.().catch(() => {});
            return { ok: false, status: response.status, payload: null, error: `HTTP ${response.status}` };
        }
        const payload = await readLimitedJson(response);
        return { ok: true, status: response.status, payload, error: '' };
    } catch (error) {
        return { ok: false, status: 0, payload: null, error: error?.message || '请求失败' };
    }
}

function inferModelKind(modelId, endpointTypes = [], defaultKind = 'text') {
    const types = (Array.isArray(endpointTypes) ? endpointTypes : [])
        .map(item => String(item || '').toLowerCase());
    if (types.includes('video') || types.some(t => t.includes('video') || t.includes('kling') || t.includes('sora') || t.includes('seedance'))) {
        return 'video';
    }
    if (types.includes('image') || types.some(t => t.includes('image') || t.includes('mj') || t.includes('midjourney') || t.includes('flux'))) {
        return 'image';
    }
    const id = String(modelId || '').toLowerCase();
    if (/(?:^|[-_./])(?:sd2(?:[._-]|$)|seedance|artsdance|sora|veo|kling|vidu|runway|minimax[-_]?h3|magi\d|hunyuan[-_.]?(?:video|t2v|i2v)|wan[-_.]?(?:\d|t2v|i2v)|dreamina|video)/.test(id)
        && !/chat|instruct|coder|embedding/.test(id)) {
        return 'video';
    }
    if (/(?:^|[-_./])(?:gpt[-_]image|dall[-_]?e|imagen|flux|mj[-_]?imagine|midjourney|nano[-_]?banana|sdxl|recraft|ideogram|kolors)/.test(id)) {
        return 'image';
    }
    if (types.some(t => ['token', 'openai', 'openai-response', 'responses', 'anthropic', 'gemini'].includes(t))) {
        return 'text';
    }
    return VALID_KINDS.includes(defaultKind) ? defaultKind : 'text';
}

function inferModelProtocol(modelId, kind, endpointTypes = [], availableProtocols = [], authMode = 'bearer') {
    const types = (Array.isArray(endpointTypes) ? endpointTypes : []).map(item => String(item || '').toLowerCase());
    if (kind === 'video') return 'openai-video';
    if (kind === 'image') return 'image-generation';
    if (types.length) {
        if (types.includes('openai')) return 'openai-chat';
        if (types.includes('openai-response') || types.includes('responses')) return 'openai-responses';
        if (types.includes('anthropic')) return 'anthropic-messages';
        if (types.includes('gemini')) return 'gemini-native';
    }
    if (authMode === 'x-api-key') return 'anthropic-messages';
    if (authMode === 'x-goog-api-key') return 'gemini-native';
    if (/^claude/i.test(modelId) && availableProtocols.includes('anthropic-messages') && !availableProtocols.includes('openai-chat')) {
        return 'anthropic-messages';
    }
    if (/^gemini/i.test(modelId) && availableProtocols.includes('gemini-native') && !availableProtocols.includes('openai-chat')) {
        return 'gemini-native';
    }
    return 'openai-chat';
}

function parseRelaySeconds(raw) {
    const tokens = Array.isArray(raw)
        ? raw
        : (typeof raw === 'number' ? [raw] : String(raw || '').split(/[,\s]+/));
    const nums = [];
    const seen = new Set();
    for (const token of tokens) {
        const val = Number(String(token ?? '').trim());
        if (Number.isFinite(val) && val > 0 && !seen.has(val)) {
            seen.add(val);
            nums.push(val);
        }
    }
    return nums.sort((a, b) => a - b);
}

function parseRelayResolutions(raw) {
    let list = raw;
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            try { list = JSON.parse(trimmed); } catch { list = []; }
        } else {
            list = trimmed.split(/[,\s]+/);
        }
    }
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
        const label = String(item ?? '').trim().toLowerCase();
        if (/^[a-z0-9._+-]{1,32}$/.test(label) && !seen.has(label)) {
            seen.add(label);
            out.push(label);
        }
    }
    return out;
}

function parseNonNegInt(value) {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isInteger(num) && num >= 0 ? num : null;
}

function extractModelsMetadata(payload) {
    const list = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload?.models)
            ? payload.models
            : Array.isArray(payload)
                ? payload
                : null;
    if (!Array.isArray(list)) return null;
    const seen = new Set();
    const entries = [];
    for (const item of list) {
        const isObj = item && typeof item === 'object';
        const isNumericRelayId = isObj && typeof item.name === 'string' && item.name.trim()
            && (typeof item.id === 'number' || (typeof item.id === 'string' && /^\d+$/.test(item.id.trim())));
        const raw = typeof item === 'string'
            ? item
            : (isNumericRelayId ? item.name : (item?.id || item?.name || item?.model || ''));
        const modelId = String(raw || '').trim().replace(/^models\//, '');
        if (!modelId || modelId.length > 200 || /\s/.test(modelId) || seen.has(modelId)) continue;
        seen.add(modelId);
        const taskType = isObj && typeof item.task_type === 'string' ? item.task_type.trim().toLowerCase() : '';
        const hasRelayFields = isObj && (
            Boolean(taskType) || Object.hasOwn(item, 'seconds') || Object.hasOwn(item, 'resolutions')
            || Object.hasOwn(item, 'max_images') || Object.hasOwn(item, 'max_videos') || Object.hasOwn(item, 'max_audios')
            || Object.hasOwn(item, 'video_enabled') || Object.hasOwn(item, 'audio_enabled')
        );
        const relayCaps = hasRelayFields ? {
            seconds: parseRelaySeconds(item.seconds),
            resolutions: parseRelayResolutions(item.resolutions),
            maxImages: parseNonNegInt(item.max_images),
            maxVideos: parseNonNegInt(item.max_videos),
            maxAudios: parseNonNegInt(item.max_audios),
            videoEnabled: typeof item.video_enabled === 'boolean' ? item.video_enabled : null,
            audioEnabled: typeof item.audio_enabled === 'boolean' ? item.audio_enabled : null
        } : null;
        entries.push({
            modelId,
            ...(isNumericRelayId ? { remoteId: String(item.id).trim() } : {}),
            taskType,
            relayCaps,
            ownedBy: typeof item?.owned_by === 'string' ? item.owned_by.trim().toLowerCase() : '',
            displayName: typeof item?.display_name === 'string' ? item.display_name.trim() : '',
            supportedEndpointTypes: Array.isArray(item?.supported_endpoint_types) ? item.supported_endpoint_types : []
        });
    }
    return entries;
}

function projectNewApiPricingSummary(pricing, statusPayload, { trustAmounts = true } = {}) {
    const exchange = Number(statusPayload?.data?.usd_exchange_rate ?? statusPayload?.usd_exchange_rate);
    const groupRatio = pricing?.group_ratio && typeof pricing.group_ratio === 'object' ? pricing.group_ratio : {};
    const validExchange = Number.isFinite(exchange) && exchange > 0 ? exchange : null;
    const rows = Array.isArray(pricing?.data) ? pricing.data : [];
    const byModel = new Map();
    let droppedUnconvertedPrices = false;
    for (const row of rows) {
        const modelId = String(row?.model_name || '').trim();
        if (!modelId || modelId.length > 200 || /\s/.test(modelId)) continue;
        const groups = Array.isArray(row.enable_groups) ? row.enable_groups.filter(g => typeof g === 'string' && g) : [];
        let pricingInfo = null;
        if (row.billing_mode !== 'tiered_expr' && Number(row.quota_type) === 1 && Number.isFinite(Number(row.model_price)) && Number(row.model_price) >= 0) {
            const rawPrice = Number(row.model_price);
            if (trustAmounts && rawPrice <= 1000) {
                const firstGroup = groups.find(g => Number.isFinite(Number(groupRatio[g])));
                const ratio = firstGroup ? Number(groupRatio[firstGroup]) : 1;
                const multiplier = ratio * (validExchange || 1);
                const amount = Number((rawPrice * multiplier).toFixed(8));
                pricingInfo = {
                    status: 'known',
                    amount,
                    currency: validExchange ? 'CNY' : 'USD',
                    unit: 'request'
                };
            } else {
                droppedUnconvertedPrices = true;
            }
        }
        byModel.set(modelId, {
            modelId,
            supportedEndpointTypes: Array.isArray(row.supported_endpoint_types) ? row.supported_endpoint_types : [],
            groups,
            description: '',
            pricing: pricingInfo,
            tierLabels: []
        });
    }
    byModel.droppedUnconvertedPrices = droppedUnconvertedPrices;
    return byModel;
}

function projectSub2ApiPricingSummary(payload) {
    const currency = ['CNY', 'USD'].includes(String(payload?.currency || '').toUpperCase())
        ? String(payload.currency).toUpperCase()
        : 'USD';
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    const byModel = new Map();
    for (const row of rows) {
        const modelId = String(row?.id || row?.model || '').trim();
        if (!modelId || modelId.length > 200 || /\s/.test(modelId)) continue;
        const billingMode = String(row?.billing_mode || '').toLowerCase();
        const videoUnit = String(row?.video_billing_unit || '').toLowerCase();
        const pricingUnitRaw = String(row?.pricing?.unit || '').toLowerCase();
        const tiers = Array.isArray(row?.pricing?.tiers) ? row.pricing.tiers : [];
        const tierLabels = tiers
            .map(tier => String(tier?.tier_label || '').trim().toLowerCase())
            .filter(label => /^[a-z0-9._+-]{1,32}$/.test(label));
        let unit = '';
        if (billingMode === 'video') {
            unit = videoUnit === 'second' || pricingUnitRaw.includes('second') ? 'second' : 'request';
        } else if (billingMode === 'image') {
            unit = pricingUnitRaw.includes('image') ? 'image' : 'request';
        }
        const pricedTier = tiers.find(tier => Number.isFinite(Number(tier?.per_request_price)) && Number(tier.per_request_price) >= 0);
        const pricingInfo = row?.pricing_configured === true && unit && pricedTier
            ? {
                status: 'known',
                amount: Number(pricedTier.per_request_price),
                currency,
                unit
            }
            : null;
        byModel.set(modelId, {
            modelId,
            billingMode,
            supportedEndpointTypes: billingMode ? [billingMode] : [],
            groups: [],
            description: typeof row?.description === 'string' ? row.description.trim().slice(0, 500) : '',
            pricing: pricingInfo,
            tierLabels: [...new Set(tierLabels)]
        });
    }
    return byModel;
}

function isNewApiStatusPayload(payload) {
    const data = payload?.data;
    return payload?.success === true && data && typeof data === 'object'
        && (Object.hasOwn(data, 'quota_per_unit') || Object.hasOwn(data, 'HeaderNavModules')
            || Object.hasOwn(data, 'usd_exchange_rate') || Object.hasOwn(data, 'system_name'));
}

function isSub2ApiSettingsPayload(payload) {
    return payload && payload.code === 0 && payload.data && typeof payload.data === 'object'
        && (Object.hasOwn(payload.data, 'registration_enabled') || Object.hasOwn(payload.data, 'login_agreement_enabled')
            || Object.hasOwn(payload.data, 'promo_code_enabled'));
}

async function probeSite({
    baseUrl,
    apiKey = '',
    adapterType = 'auto',
    fetchImpl = globalThis.fetch,
    timeoutMs = 12000,
    allowLocal = false,
    now = Date.now
} = {}) {
    if (typeof fetchImpl !== 'function') throw new Error('缺少可用的 fetch 实现');
    const requestedAdapter = VALID_ADAPTERS.has(adapterType) ? adapterType : 'auto';
    const normalized = normalizeSiteBaseUrl(baseUrl, { allowLocal });
    const key = String(apiKey || '').trim();
    const warnings = [];
    const protocolSet = new Set();

    let newApiPricing = null;
    let newApiStatus = null;
    let sub2ApiSettings = null;
    const discoveryTasks = [];
    if (requestedAdapter === 'auto' || requestedAdapter === 'newapi') {
        discoveryTasks.push(
            fetchJsonGet(fetchImpl, `${normalized.origin}/api/pricing`, {}, timeoutMs).then(r => {
                if (r.ok && r.payload?.success === true && Array.isArray(r.payload?.data)) newApiPricing = r.payload;
            }),
            fetchJsonGet(fetchImpl, `${normalized.origin}/api/status`, {}, timeoutMs).then(r => {
                if (r.ok && isNewApiStatusPayload(r.payload)) newApiStatus = r.payload;
            })
        );
    }
    if (requestedAdapter === 'auto' || requestedAdapter === 'sub2api') {
        discoveryTasks.push(
            fetchJsonGet(fetchImpl, `${normalized.origin}/api/v1/settings/public`, {}, timeoutMs).then(r => {
                if (r.ok && isSub2ApiSettingsPayload(r.payload)) sub2ApiSettings = r.payload;
            })
        );
    }
    await Promise.all(discoveryTasks);

    let keyVerified = false;
    let authMode = 'bearer';
    let v1ModelEntries = null;
    let usageDetected = false;
    let sub2ApiPricing = null;
    let geminiModelEntries = null;

    if (key) {
        const bearerRes = await fetchJsonGet(fetchImpl, `${normalized.origin}/v1/models`, {
            Authorization: `Bearer ${key}`
        }, timeoutMs);
        const bearerEntries = bearerRes.ok ? extractModelsMetadata(bearerRes.payload) : null;
        if (Array.isArray(bearerEntries)) {
            v1ModelEntries = bearerEntries;
            keyVerified = true;
            authMode = 'bearer';
            protocolSet.add('openai-chat');
        } else if (bearerRes.status === 401 || bearerRes.status === 403 || requestedAdapter === 'sub2api') {
            const xApiRes = await fetchJsonGet(fetchImpl, `${normalized.origin}/v1/models`, {
                'x-api-key': key,
                'anthropic-version': '2023-06-01'
            }, timeoutMs);
            const xApiEntries = xApiRes.ok ? extractModelsMetadata(xApiRes.payload) : null;
            if (Array.isArray(xApiEntries)) {
                v1ModelEntries = xApiEntries;
                keyVerified = true;
                authMode = 'x-api-key';
                protocolSet.add('anthropic-messages');
            } else if (!bearerRes.ok) {
                warnings.push(`Key 模型列表核验失败（${bearerRes.error || xApiRes.error || '鉴权未通过'}）`);
            }
        } else if (!bearerRes.ok) {
            warnings.push(`GET /v1/models 请求失败（${bearerRes.error}）`);
        }

        const [usageRes, sub2PricingRes, geminiRes] = await Promise.all([
            fetchJsonGet(fetchImpl, `${normalized.origin}/v1/usage`, { Authorization: `Bearer ${key}` }, timeoutMs),
            fetchJsonGet(fetchImpl, `${normalized.origin}/v1/pricing`, { Authorization: `Bearer ${key}` }, timeoutMs),
            fetchJsonGet(fetchImpl, `${normalized.origin}/v1beta/models`, { 'x-goog-api-key': key }, timeoutMs)
        ]);
        if (usageRes.ok && usageRes.payload && typeof usageRes.payload === 'object'
            && (Object.hasOwn(usageRes.payload, 'isValid') || Object.hasOwn(usageRes.payload, 'remaining') || Object.hasOwn(usageRes.payload, 'daily_usage'))) {
            usageDetected = true;
        }
        if (sub2PricingRes.ok && sub2PricingRes.payload?.object === 'list' && Array.isArray(sub2PricingRes.payload?.data)) {
            sub2ApiPricing = sub2PricingRes.payload;
        }
        const geminiEntries = geminiRes.ok ? extractModelsMetadata(geminiRes.payload) : null;
        if (Array.isArray(geminiEntries) && geminiEntries.length) {
            geminiModelEntries = geminiEntries;
            protocolSet.add('gemini-native');
            if (!keyVerified) {
                keyVerified = true;
                authMode = 'x-goog-api-key';
            }
        }
    }

    const v1IndicatesNewApi = Array.isArray(v1ModelEntries)
        && v1ModelEntries.some(entry => entry.ownedBy === 'newapi' || entry.supportedEndpointTypes.length > 0);

    let detectedAdapter = requestedAdapter !== 'auto' ? requestedAdapter : 'openai-compat';
    if (requestedAdapter === 'auto') {
        if (newApiStatus || v1IndicatesNewApi) {
            detectedAdapter = 'newapi';
        } else if (sub2ApiSettings || sub2ApiPricing || usageDetected || (geminiModelEntries && v1ModelEntries)
            || authMode === 'x-api-key' || authMode === 'x-goog-api-key') {
            detectedAdapter = 'sub2api';
        } else if (newApiPricing) {
            detectedAdapter = 'newapi';
        }
    }

    const newApiPricingMap = newApiPricing
        ? projectNewApiPricingSummary(newApiPricing, newApiStatus, { trustAmounts: detectedAdapter === 'newapi' })
        : new Map();
    if (newApiPricingMap.droppedUnconvertedPrices) {
        warnings.push('站点 /api/pricing 返回额度单位价格，未自动换算，售价需人工核对');
    }
    const sub2PricingMap = sub2ApiPricing ? projectSub2ApiPricingSummary(sub2ApiPricing) : new Map();
    const v1MetaMap = new Map((v1ModelEntries || []).map(entry => [entry.modelId, entry]));
    const geminiIdSet = new Set((geminiModelEntries || []).map(entry => entry.modelId));
    const keyModelSet = new Set([...v1MetaMap.keys(), ...geminiIdSet]);
    const allModelIds = new Set([...newApiPricingMap.keys(), ...sub2PricingMap.keys(), ...keyModelSet]);

    if (!allModelIds.size) {
        if (!key && !newApiPricing) {
            throw Object.assign(new Error('该站点未公开免费模型清单，请填写 API Key 后打探针读取'), { code: 'PROBE_KEY_REQUIRED' });
        }
        throw Object.assign(new Error('未能从该站点读取到任何可用模型'), { code: 'PROBE_EMPTY' });
    }

    const models = [];
    for (const modelId of [...allModelIds].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
        const pricingMeta = sub2PricingMap.get(modelId) || newApiPricingMap.get(modelId);
        const v1Meta = v1MetaMap.get(modelId);
        const taskHint = v1Meta?.taskType === 'video' || v1Meta?.taskType === 'image' ? [v1Meta.taskType] : [];
        const endpointTypes = [...new Set([...(pricingMeta?.supportedEndpointTypes || []), ...(v1Meta?.supportedEndpointTypes || []), ...taskHint])];
        const inKey = !keyVerified || keyModelSet.has(modelId);
        const kind = inferModelKind(modelId, endpointTypes);
        const modelAuthMode = geminiIdSet.has(modelId) && !v1MetaMap.has(modelId) ? 'x-goog-api-key' : authMode;
        const protocol = inferModelProtocol(modelId, kind, endpointTypes, [...protocolSet], modelAuthMode);
        protocolSet.add(protocol);
        const tierLabels = pricingMeta?.tierLabels?.length
            ? pricingMeta.tierLabels
            : (v1Meta?.relayCaps?.resolutions || []);
        models.push({
            modelId,
            ...(v1Meta?.remoteId ? { remoteId: v1Meta.remoteId } : {}),
            ...(v1Meta?.relayCaps ? { relayCaps: v1Meta.relayCaps } : {}),
            kind,
            protocol,
            authMode: modelAuthMode,
            supportedEndpointTypes: endpointTypes,
            groups: pricingMeta?.groups || [],
            inKeyScope: inKey,
            description: pricingMeta?.description || '',
            tierLabels,
            pricing: pricingMeta?.pricing || null
        });
    }

    const newApiTitle = typeof newApiStatus?.data?.system_name === 'string' ? newApiStatus.data.system_name.trim() : '';
    const sub2Title = typeof sub2ApiSettings?.data?.site_name === 'string' ? sub2ApiSettings.data.site_name.trim() : '';

    return {
        ok: true,
        adapterType: detectedAdapter,
        siteTitle: newApiTitle || sub2Title,
        origin: normalized.origin,
        originRoot: normalized.originRoot,
        host: normalized.host,
        apiBasePath: normalized.apiBasePath,
        authMode,
        protocols: [...protocolSet].filter(p => VALID_PROTOCOLS.has(p)),
        keyVerified,
        keyModelIds: keyVerified ? [...keyModelSet] : null,
        warnings,
        probedAt: new Date(now()).toISOString(),
        models
    };
}

const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function slugifySiteId(value) {
    const slug = String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return (slug || 'site').slice(0, 60);
}

function findMediaTemplate(existingModels, modelId, kind) {
    const exact = existingModels.find(entry => entry.kind === kind && entry.catalog?.model === modelId);
    if (exact) return exact;
    const lower = modelId.toLowerCase();
    const candidates = existingModels.filter(entry => entry.kind === kind && (entry.options && Object.keys(entry.options).length > 0));
    const prefixMatch = candidates.find(entry => {
        const templateModel = String(entry.catalog?.model || '').toLowerCase();
        return templateModel && (lower.startsWith(templateModel) || templateModel.startsWith(lower));
    });
    if (prefixMatch) return prefixMatch;
    if (kind === 'image' && /gpt[-_]?image/i.test(lower)) {
        return candidates.find(entry => /gpt[-_]?image/i.test(entry.catalog?.model || entry.id || '')) || null;
    }
    if (kind === 'image' && /nano[-_]?banana/i.test(lower)) {
        return candidates.find(entry => /nano[-_]?banana/i.test(entry.catalog?.model || entry.id || '')) || null;
    }
    if (kind === 'video' && /(?:sd2\.5|seedance[-_ ]?2\.5)/i.test(lower)) {
        return candidates.find(entry => /sd2\.5|seedance/i.test(entry.catalog?.model || entry.id || '')) || null;
    }
    if (kind === 'video' && /(?:sd2(?:\.0)?[-_.]?fast|seedance[-_.]?2\.0|933)/i.test(lower)) {
        return candidates.find(entry => /hm-seedance-933|sd2[-_.]?fast|sd2\.5/i.test(entry.catalog?.model || entry.id || '')) || null;
    }
    return null;
}

function buildSiteSyncPlan(currentConfig, probeResult, options = {}) {
    const base = structuredClone(currentConfig && typeof currentConfig === 'object'
        ? currentConfig
        : { schemaVersion: 1, models: [] });
    if (!Array.isArray(base.models)) base.models = [];
    if (!validateHostForSchema(probeResult?.host)) {
        throw new Error(`站点主机名 ${probeResult?.host || ''} 不符合 CONFIG Schema 规范`);
    }

    const host = probeResult.host;
    const siteName = String(options.siteName || probeResult.siteTitle || probeResult.host).trim().slice(0, 80) || host;
    const siteId = slugifySiteId(options.siteId || host || siteName);
    const selectedSet = Array.isArray(options.selectedModelIds) ? new Set(options.selectedModelIds) : null;
    const includeKinds = new Set(Array.isArray(options.includeKinds) ? options.includeKinds : VALID_KINDS);
    const enableUnmatchedMedia = options.enableUnmatchedMedia === true;

    const existingForHost = new Map();
    for (const entry of base.models) {
        if (entry.catalog?.hosts?.includes(host) && entry.catalog?.model) {
            existingForHost.set(`${entry.kind}:${entry.catalog.model}`, entry);
        }
    }

    const items = [];
    let added = 0;
    let updated = 0;
    let unchanged = 0;
    let unmatchedMedia = 0;

    const existingModelsSnapshot = structuredClone(base.models);
    const templatePool = Array.isArray(options.templates) && options.templates.length
        ? [...existingModelsSnapshot, ...structuredClone(options.templates)]
        : existingModelsSnapshot;
    const originPattern = `^${escapeRegex(probeResult.originRoot || probeResult.origin)}(?::\\d+)?(?:/|$)`;
    const siteGroupId = `${siteId}-text`.slice(0, 100);
    const targetKinds = new Set();

    const discovered = (probeResult.models || []).filter(model => includeKinds.has(model.kind));
    for (const discoveredModel of discovered) {
        const modelId = discoveredModel.modelId;
        const kind = discoveredModel.kind;
        if (selectedSet && !selectedSet.has(modelId)) continue;
        targetKinds.add(kind);

        const existing = existingForHost.get(`${kind}:${modelId}`);
        if (existing) {
            const beforeJson = JSON.stringify(existing);
            if (!existing.protocol && VALID_PROTOCOLS.has(discoveredModel.protocol)) existing.protocol = discoveredModel.protocol;
            if (!existing.authMode && VALID_AUTH_MODES.has(discoveredModel.authMode)) existing.authMode = discoveredModel.authMode;
            if (discoveredModel.description) {
                existing.notes = discoveredModel.description;
                existing.presentation = { ...(existing.presentation || {}), description: discoveredModel.description };
            }
            if (discoveredModel.pricing?.status === 'known'
                && ['CNY', 'USD'].includes(discoveredModel.pricing.currency)
                && ['request', 'image', 'second'].includes(discoveredModel.pricing.unit)) {
                existing.pricing = {
                    status: 'known',
                    hosts: [...new Set([...(existing.pricing?.hosts || []), host])],
                    amount: discoveredModel.pricing.amount,
                    currency: discoveredModel.pricing.currency,
                    unit: discoveredModel.pricing.unit,
                    kind: 'sale',
                    source: `${siteName} probed pricing`.slice(0, 200),
                    updatedAt: probeResult.probedAt || new Date().toISOString()
                };
            }
            const changed = JSON.stringify(existing) !== beforeJson;
            if (changed) updated += 1;
            else unchanged += 1;
            items.push({
                modelId,
                kind,
                protocol: existing.protocol || discoveredModel.protocol,
                status: changed ? 'updated' : 'unchanged',
                templateMatched: true,
                enabled: existing.catalog?.enabled !== false
            });
            continue;
        }

        const template = kind === 'text' ? null : findMediaTemplate(templatePool, modelId, kind);
        const templateMatched = kind === 'text' || Boolean(template);
        if (!templateMatched) unmatchedMedia += 1;

        let id = `${siteId}.${kind}.${modelId}`.slice(0, 180);
        let suffix = 1;
        while (base.models.some(entry => entry.id === id)) {
            id = `${siteId}.${kind}.${modelId}.${++suffix}`.slice(0, 180);
        }

        const cloned = template ? structuredClone(template) : {};
        for (const runtimeField of ['salePrices', 'generationHealth', 'generationHealthTimings']) delete cloned[runtimeField];
        const enabled = kind === 'text' ? true : (templateMatched ? true : enableUnmatchedMedia);

        const optionsData = cloned.options ? { ...cloned.options } : {};
        if (!templateMatched && kind === 'video' && Array.isArray(discoveredModel.tierLabels) && discoveredModel.tierLabels.length) {
            optionsData.resolutionTier = discoveredModel.tierLabels.length === 1
                ? { type: 'fixed', value: discoveredModel.tierLabels[0], field: 'resolution' }
                : { type: 'enum', values: discoveredModel.tierLabels, default: discoveredModel.tierLabels[0], field: 'resolution' };
        }
        const capabilitiesData = cloned.capabilities ? structuredClone(cloned.capabilities) : {};
        if (!templateMatched && kind !== 'text' && discoveredModel.relayCaps) {
            const rc = discoveredModel.relayCaps;
            if (kind === 'video' && Array.isArray(rc.seconds) && rc.seconds.length) {
                const secs = [...new Set(rc.seconds.filter(n => Number.isFinite(n) && n > 0))].sort((a, b) => a - b);
                if (secs.length === 1) {
                    optionsData.duration = { type: 'fixed', value: secs[0] };
                } else if (secs.length > 1) {
                    optionsData.duration = { type: 'enum', values: secs, default: secs[0] };
                }
            }
            if (Number.isInteger(rc.maxImages)) {
                capabilitiesData.referenceImages = rc.maxImages > 0
                    ? { supported: true, max: rc.maxImages }
                    : { supported: false };
            }
            if (kind === 'video') {
                if (Number.isInteger(rc.maxVideos) || rc.videoEnabled === false) {
                    capabilitiesData.referenceVideos = (rc.videoEnabled !== false && rc.maxVideos > 0)
                        ? { supported: true, max: rc.maxVideos }
                        : { supported: false };
                }
                if (Number.isInteger(rc.maxAudios) || rc.audioEnabled === false) {
                    capabilitiesData.referenceAudios = (rc.audioEnabled !== false && rc.maxAudios > 0)
                        ? { supported: true, max: rc.maxAudios }
                        : { supported: false };
                }
            }
        }

        const entry = {
            ...cloned,
            id,
            kind,
            label: modelId.slice(0, 100),
            channel: siteName,
            route: siteName,
            priority: Number.isInteger(cloned.priority) ? cloned.priority : 160,
            ...(VALID_PROTOCOLS.has(discoveredModel.protocol) ? { protocol: discoveredModel.protocol } : {}),
            ...(VALID_AUTH_MODES.has(discoveredModel.authMode) ? { authMode: discoveredModel.authMode } : {}),
            match: {
                model: [`^${escapeRegex(modelId)}$`],
                endpoint: originPattern
            },
            catalog: {
                model: modelId,
                hosts: [host],
                enabled
            },
            presentation: {
                label: modelId.slice(0, 100),
                ...(discoveredModel.description ? { description: discoveredModel.description } : {}),
                visible: true,
                ...(kind === 'text' ? {
                    routeGroup: siteGroupId,
                    routeGroupLabel: `${siteName} 文字模型`.slice(0, 100),
                    routeLabel: modelId.slice(0, 80),
                    routeGroupScope: 'catalog',
                    routeGroupAlways: true,
                    routeGroupOrder: 0,
                    routeOrder: added
                } : {
                    routeLabel: modelId.slice(0, 80)
                })
            },
            parameters: cloned.parameters || (kind === 'text'
                ? { accepts: ['model', 'messages', 'tools', 'stream'], required: ['model', 'messages'] }
                : { accepts: ['model', 'prompt'] }),
            options: optionsData,
            capabilities: capabilitiesData,
            prompt: cloned.prompt || { required: kind !== 'text' },
            notes: discoveredModel.description || cloned.notes || (templateMatched
                ? `${siteName} 探针同步模型；可用范围以用户 API Key 权限为准。`
                : `${siteName} 探针自动发现（待补全参数模板，默认禁用调用）。`)
        };

        if (discoveredModel.pricing?.status === 'known'
            && ['CNY', 'USD'].includes(discoveredModel.pricing.currency)
            && ['request', 'image', 'second'].includes(discoveredModel.pricing.unit)) {
            entry.pricing = {
                status: 'known',
                hosts: [host],
                amount: discoveredModel.pricing.amount,
                currency: discoveredModel.pricing.currency,
                unit: discoveredModel.pricing.unit,
                kind: 'sale',
                source: `${siteName} probed pricing`.slice(0, 200),
                updatedAt: probeResult.probedAt || new Date().toISOString()
            };
        } else if (kind === 'text') {
            delete entry.pricing;
        } else if (entry.pricing?.hosts) {
            entry.pricing = { ...entry.pricing, hosts: [host] };
        }

        base.models.push(entry);
        added += 1;
        items.push({
            modelId,
            kind,
            protocol: discoveredModel.protocol,
            status: 'added',
            templateMatched,
            enabled
        });
    }

    const discoveredSet = new Set(discovered.map(m => `${m.kind}:${m.modelId}`));
    const missingFromUpstream = [];
    for (const [key, entry] of existingForHost) {
        if (!discoveredSet.has(key)) missingFromUpstream.push(entry.catalog.model);
    }

    if (targetKinds.has('text')) {
        base.catalogGroups ||= [];
        if (!base.catalogGroups.some(group => group.id === siteGroupId)) {
            base.catalogGroups.push({
                id: siteGroupId,
                kind: 'text',
                label: `${siteName} 文字模型`.slice(0, 100),
                scope: 'catalog',
                order: 0
            });
        }
    }

    const siteEntry = {
        id: siteId,
        name: siteName,
        host,
        origin: probeResult.origin,
        adapterType: VALID_ADAPTERS.has(probeResult.adapterType) && probeResult.adapterType !== 'auto'
            ? probeResult.adapterType
            : 'openai-compat',
        apiBasePath: probeResult.apiBasePath || '/v1',
        protocols: (probeResult.protocols || []).filter(p => VALID_PROTOCOLS.has(p)),
        authMode: VALID_AUTH_MODES.has(probeResult.authMode) ? probeResult.authMode : 'bearer',
        updatedAt: probeResult.probedAt || new Date().toISOString()
    };

    const previousSites = Array.isArray(base.sites) ? base.sites.filter(site => site?.host !== host && site?.id !== siteId) : [];
    base.sites = [...previousSites, siteEntry];

    base.catalogMode = 'remote';
    const scopeKinds = targetKinds.size ? [...targetKinds] : ['text', 'image', 'video'];
    const legacyScope = base.catalogScope || { hosts: [], kinds: ['video'] };
    const legacyKinds = new Set([...(legacyScope.kinds || []), ...scopeKinds]);
    base.catalogScope = {
        hosts: [...new Set([...(legacyScope.hosts || []), host])],
        kinds: [...legacyKinds].filter(k => VALID_KINDS.includes(k))
    };
    const previousScopes = Array.isArray(base.catalogScopes) ? base.catalogScopes : [legacyScope];
    const nextScopes = previousScopes
        .map(scope => ({ ...scope, hosts: (scope.hosts || []).filter(h => h !== host) }))
        .filter(scope => scope.hosts.length > 0);
    nextScopes.push({ hosts: [host], kinds: scopeKinds });
    base.catalogScopes = nextScopes;

    return {
        nextConfig: base,
        siteEntry,
        summary: {
            added,
            updated,
            unchanged,
            missingFromUpstream,
            unmatchedMedia
        },
        items
    };
}

module.exports = {
    isPrivateOrLocalHostname,
    normalizeSiteBaseUrl,
    probeSite,
    buildSiteSyncPlan,
    inferModelKind,
    inferModelProtocol,
    validateHostForSchema
};
