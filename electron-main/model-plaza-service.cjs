const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_CACHE_MS = 60000;
const DEFAULT_TTL_MS = 180000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_DURATION_SECONDS = 604800;

function sanitizeRate(value) {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0 || num > 100) return null;
    return Math.round(num * 100) / 100;
}

function sanitizeDuration(value) {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0 || num > MAX_DURATION_SECONDS) return null;
    return Math.round(num * 10) / 10;
}

function normalizeSuccessRate(raw, { checkedAt, validUntil } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const rate5m = sanitizeRate(raw.rate_5m ?? raw.rate5m);
    const rate5h = sanitizeRate(raw.rate_5h ?? raw.rate5h);
    const rate24h = sanitizeRate(raw.rate_24h ?? raw.rate24h);
    const avgDurationSeconds = sanitizeDuration(raw.avg_duration_seconds ?? raw.avgDurationSeconds);
    if (rate5m === null && rate5h === null && rate24h === null && avgDurationSeconds === null) return null;
    return {
        rate5m,
        rate5h,
        rate24h,
        avgDurationSeconds,
        checkedAt: checkedAt || new Date(0).toISOString(),
        validUntil: validUntil || new Date(0).toISOString()
    };
}

function rateRichness(rate) {
    if (!rate) return -1;
    let score = 0;
    if (rate.rate5m !== null) score += 8;
    if (rate.rate5h !== null) score += 4;
    if (rate.rate24h !== null) score += 2;
    if (rate.avgDurationSeconds !== null) score += 1;
    return score;
}

function extractGroups(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    if (Array.isArray(payload.groups)) return payload.groups;
    if (payload.code === 0 && payload.data && typeof payload.data === 'object' && Array.isArray(payload.data.groups)) {
        return payload.data.groups;
    }
    if (payload.data && typeof payload.data === 'object' && Array.isArray(payload.data.groups)) {
        return payload.data.groups;
    }
    return null;
}

function parseModelPlazaAvailability(payload, { host = '', now = Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
    const groups = extractGroups(payload);
    if (!groups) return null;
    const checkedAt = new Date(now).toISOString();
    const validUntil = new Date(now + Math.max(30000, Number(ttlMs) || DEFAULT_TTL_MS)).toISOString();
    const models = {};
    const byGroup = {};

    for (const group of groups) {
        if (!group || typeof group !== 'object' || !Array.isArray(group.models)) continue;
        const groupName = typeof group.name === 'string' ? group.name.trim().slice(0, 120) : '';
        for (const item of group.models) {
            const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 200) : '';
            if (!name) continue;
            const rate = normalizeSuccessRate(item.success_rate ?? item.successRate, { checkedAt, validUntil });
            if (!rate) continue;
            const existing = models[name];
            if (!existing || rateRichness(rate) > rateRichness(existing)) {
                models[name] = rate;
            }
            if (groupName) {
                byGroup[groupName] ||= {};
                if (!byGroup[groupName][name] || rateRichness(rate) > rateRichness(byGroup[groupName][name])) {
                    byGroup[groupName][name] = rate;
                }
            }
        }
    }

    return {
        host: String(host || '').trim().toLowerCase(),
        fetchedAt: checkedAt,
        validUntil,
        models,
        byGroup
    };
}

async function readJsonBody(response, signal) {
    const reader = response.body?.getReader?.();
    if (!reader) {
        const text = await response.text();
        signal?.throwIfAborted?.();
        if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw new Error('Response too large');
        return JSON.parse(text);
    }
    const chunks = [];
    let size = 0;
    const abort = () => { void reader.cancel().catch(() => {}); };
    signal?.addEventListener?.('abort', abort, { once: true });
    try {
        while (true) {
            signal?.throwIfAborted?.();
            const { value, done } = await reader.read();
            signal?.throwIfAborted?.();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_BYTES) throw new Error('Response too large');
            chunks.push(Buffer.from(value));
        }
        return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
    } finally {
        signal?.removeEventListener?.('abort', abort);
        reader.releaseLock();
    }
}

function createModelPlazaService({
    getSite,
    getAuth,
    getFetch,
    now = Date.now,
    cacheMs = DEFAULT_CACHE_MS,
    ttlMs = DEFAULT_TTL_MS,
    timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
    const cache = new Map();
    const pending = new Map();

    async function fetchSite(site = 'vids', { force = false } = {}) {
        const siteConfig = getSite?.(site);
        if (!siteConfig?.origin) {
            return { success: false, site, host: '', error: '未知站点', models: {}, byGroup: {} };
        }
        let host = '';
        try { host = new URL(siteConfig.origin).hostname.toLowerCase(); } catch { host = ''; }
        const cached = cache.get(site);
        if (!force && cached && now() - cached.fetchedMs < cacheMs) {
            return cached.result;
        }
        if (pending.has(site)) return pending.get(site);

        const work = (async () => {
            const auth = String((await getAuth?.(site)) || '').trim();
            const fetchImpl = await getFetch?.(site);
            if (typeof fetchImpl !== 'function') {
                return { success: false, site, host, error: '网络接口不可用', models: {}, byGroup: {} };
            }
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
            try {
                const headers = {
                    Accept: 'application/json',
                    'Cache-Control': 'no-cache',
                    ...(auth ? { Authorization: `Bearer ${auth}` } : {})
                };
                const response = await fetchImpl(`${siteConfig.origin}/api/v1/model-plaza`, {
                    method: 'GET',
                    redirect: 'error',
                    headers,
                    signal: controller.signal
                });
                if (!response?.ok) {
                    await response?.body?.cancel?.().catch(() => {});
                    const authRequired = response?.status === 401 || response?.status === 403;
                    const result = {
                        success: false,
                        authRequired,
                        status: response?.status || 0,
                        site,
                        host,
                        fetchedAt: new Date(now()).toISOString(),
                        error: authRequired ? '需要登录视频站以获取模型广场可用度' : `获取模型广场失败（HTTP ${response?.status ?? '未知'}）`,
                        models: {},
                        byGroup: {}
                    };
                    if (!authRequired) cache.set(site, { fetchedMs: now(), result });
                    return result;
                }
                const payload = await readJsonBody(response, controller.signal);
                const parsed = parseModelPlazaAvailability(payload, { host, now: now(), ttlMs });
                if (!parsed) {
                    return {
                        success: false,
                        site,
                        host,
                        fetchedAt: new Date(now()).toISOString(),
                        error: '模型广场响应格式无效',
                        models: {},
                        byGroup: {}
                    };
                }
                const result = { success: true, authRequired: false, site, ...parsed };
                cache.set(site, { fetchedMs: now(), result });
                return result;
            } catch (error) {
                return {
                    success: false,
                    site,
                    host,
                    fetchedAt: new Date(now()).toISOString(),
                    error: error?.name === 'AbortError' ? '获取模型广场超时' : `获取模型广场失败：${error?.message || error}`,
                    models: {},
                    byGroup: {}
                };
            } finally {
                clearTimeout(timer);
            }
        })().finally(() => {
            pending.delete(site);
        });

        pending.set(site, work);
        return work;
    }

    return {
        fetchSite,
        clear(site) {
            if (site) cache.delete(site);
            else cache.clear();
        }
    };
}

module.exports = {
    DEFAULT_CACHE_MS,
    DEFAULT_TTL_MS,
    parseModelPlazaAvailability,
    createModelPlazaService
};
