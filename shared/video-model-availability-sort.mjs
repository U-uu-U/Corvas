export const VIDEO_MODEL_SORT_MODES = Object.freeze(['availability', 'default']);
export const VIDEO_MODEL_SORT_STORAGE_KEY = 'corvas_video_model_sort_mode';

export function normalizeVideoModelSortMode(mode) {
    return mode === 'default' ? 'default' : 'availability';
}

function finiteRate(value) {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 && num <= 100 ? num : null;
}

function finiteDuration(value) {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? num : null;
}

function isFreshTimestamp(validUntil, now) {
    if (!validUntil) return true;
    const parsed = Date.parse(validUntil);
    return Number.isFinite(parsed) && now <= parsed;
}

function findModelEntry(map, modelName) {
    if (!map || typeof map !== 'object') return null;
    const target = String(modelName || '').trim();
    if (!target) return null;
    if (Object.hasOwn(map, target)) return map[target];
    const lower = target.toLowerCase();
    for (const [key, value] of Object.entries(map)) {
        if (key.toLowerCase() === lower) return value;
    }
    return null;
}

export function resolveModelPlazaRate(provider, snapshot, now = Date.now()) {
    if (!provider || !snapshot || snapshot.success === false) return null;
    if (!isFreshTimestamp(snapshot.validUntil, now)) return null;
    if (snapshot.host) {
        let host = '';
        try { host = new URL(provider.endpoint || '').hostname.toLowerCase(); } catch { host = ''; }
        if (!host || host !== String(snapshot.host).toLowerCase()) return null;
    }
    const modelName = String(provider.model || '').trim();
    if (!modelName) return null;
    const groupName = String(provider.relayAccount?.group || '').trim();
    let entry = null;
    if (groupName && snapshot.byGroup && typeof snapshot.byGroup === 'object') {
        const groupMap = Object.hasOwn(snapshot.byGroup, groupName)
            ? snapshot.byGroup[groupName]
            : Object.entries(snapshot.byGroup).find(([key]) => key.toLowerCase() === groupName.toLowerCase())?.[1];
        entry = findModelEntry(groupMap, modelName);
    }
    if (!entry) entry = findModelEntry(snapshot.models, modelName);
    if (!entry || !isFreshTimestamp(entry.validUntil, now)) return null;
    const rate5m = finiteRate(entry.rate5m ?? entry.rate_5m);
    const rate5h = finiteRate(entry.rate5h ?? entry.rate_5h);
    const rate24h = finiteRate(entry.rate24h ?? entry.rate_24h);
    const avgDurationSeconds = finiteDuration(entry.avgDurationSeconds ?? entry.avg_duration_seconds);
    if (rate5m === null && rate5h === null && rate24h === null) return null;
    return {
        rate5m,
        rate5h,
        rate24h,
        avgDurationSeconds,
        checkedAt: entry.checkedAt || snapshot.fetchedAt || null,
        validUntil: entry.validUntil || snapshot.validUntil || null
    };
}

export function formatPlazaRatePercent(rate) {
    const num = finiteRate(rate);
    if (num === null) return '--';
    const rounded = Math.round(num * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

export function formatPlazaDuration(seconds) {
    const num = finiteDuration(seconds);
    if (num === null || num <= 0) return '';
    if (num < 60) return `${Math.round(num)}s`;
    const minutes = num / 60;
    return minutes < 10 ? `${minutes.toFixed(1)}m` : `${Math.round(minutes)}m`;
}

export function classifyPlazaRateLevel(rate) {
    const num = finiteRate(rate);
    if (num === null) return 'unknown';
    if (num >= 90) return 'high';
    if (num >= 70) return 'medium';
    return 'low';
}

export function describeModelPlazaRate(rate, now = Date.now()) {
    const fresh = Boolean(rate) && isFreshTimestamp(rate.validUntil, now);
    const r5m = fresh ? finiteRate(rate?.rate5m ?? rate?.rate_5m) : null;
    const r5h = fresh ? finiteRate(rate?.rate5h ?? rate?.rate_5h) : null;
    const r24h = fresh ? finiteRate(rate?.rate24h ?? rate?.rate_24h) : null;
    const hasAnyRate = r5m !== null || r5h !== null || r24h !== null;
    const primaryRate = r5m ?? r5h ?? r24h ?? null;
    const avgSec = fresh ? finiteDuration(rate?.avgDurationSeconds ?? rate?.avg_duration_seconds) : null;
    const durationShort = formatPlazaDuration(avgSec);
    const durationText = durationShort ? `均耗 ${durationShort}` : '';
    const windows = [
        { key: '5m', label: '5分', longLabel: '近 5 分钟', rate: r5m, text: formatPlazaRatePercent(r5m), level: classifyPlazaRateLevel(r5m) },
        { key: '5h', label: '5时', longLabel: '近 5 小时', rate: r5h, text: formatPlazaRatePercent(r5h), level: classifyPlazaRateLevel(r5h) },
        { key: '24h', label: '24时', longLabel: '近 24 小时', rate: r24h, text: formatPlazaRatePercent(r24h), level: classifyPlazaRateLevel(r24h) }
    ];
    const titleLines = [
        '模型广场服务可用度（已排除参数错误、主动取消与内容审核拦截）',
        ...windows.map(item => `${item.longLabel}：${item.text}`),
        durationShort ? `平均耗时：${durationShort}` : ''
    ].filter(Boolean);
    return {
        fresh,
        hasAnyRate,
        primaryRate,
        level: classifyPlazaRateLevel(primaryRate),
        durationText,
        windows,
        title: titleLines.join('\n')
    };
}

export function getVideoModelAvailabilityMetrics(provider, now = Date.now()) {
    const plaza = provider?.modelPlazaRate;
    if (plaza && isFreshTimestamp(plaza.validUntil, now)) {
        const r5m = finiteRate(plaza.rate5m ?? plaza.rate_5m);
        const r5h = finiteRate(plaza.rate5h ?? plaza.rate_5h);
        const r24h = finiteRate(plaza.rate24h ?? plaza.rate_24h);
        const primary = r5m ?? r5h ?? r24h;
        if (primary !== null) {
            const avgSec = finiteDuration(plaza.avgDurationSeconds ?? plaza.avg_duration_seconds);
            return {
                source: 'model-plaza',
                primary,
                r5m: r5m ?? -1,
                r5h: r5h ?? -1,
                r24h: r24h ?? -1,
                avgSeconds: avgSec !== null && avgSec > 0 ? avgSec : Infinity
            };
        }
    }

    const health = provider?.generationHealth;
    if (health && isFreshTimestamp(health.validUntil, now)) {
        const successCount = Number(health.successCount) || 0;
        const failureCount = Number(health.failureCount) || 0;
        const total = successCount + failureCount;
        if (total > 0) {
            const primary = Math.round((successCount / total) * 10000) / 100;
            const avgSec = finiteDuration(health.averageSeconds);
            return {
                source: 'generation-health',
                primary,
                r5m: -1,
                r5h: -1,
                r24h: primary,
                avgSeconds: avgSec !== null && avgSec > 0 ? avgSec : Infinity
            };
        }
    }

    return null;
}

function compareText(left, right) {
    const a = String(left || '');
    const b = String(right || '');
    return a < b ? -1 : a > b ? 1 : 0;
}

export function compareVideoProvidersByDefault(a, b, { includeGroupOrder = false } = {}) {
    if (includeGroupOrder) {
        const groupDiff = (a?.routeGroupOrder ?? 0) - (b?.routeGroupOrder ?? 0);
        if (groupDiff !== 0) return groupDiff;
    }
    return ((a?.routeOrder ?? 0) - (b?.routeOrder ?? 0))
        || compareText(a?.routeLabel, b?.routeLabel)
        || compareText(a?.model, b?.model);
}

export function compareAvailabilityMetrics(left, right) {
    if (Boolean(left) !== Boolean(right)) return left ? -1 : 1;
    if (!left || !right) return 0;
    if (right.primary !== left.primary) return right.primary - left.primary;
    if (right.r5m !== left.r5m) return right.r5m - left.r5m;
    if (right.r5h !== left.r5h) return right.r5h - left.r5h;
    if (right.r24h !== left.r24h) return right.r24h - left.r24h;
    if (left.avgSeconds !== right.avgSeconds) {
        if (!Number.isFinite(left.avgSeconds)) return 1;
        if (!Number.isFinite(right.avgSeconds)) return -1;
        return left.avgSeconds - right.avgSeconds;
    }
    return 0;
}

export function compareVideoProviders(a, b, { sortBy = 'availability', now = Date.now(), includeGroupOrder = false } = {}) {
    const mode = normalizeVideoModelSortMode(sortBy);
    if (mode === 'availability') {
        const diff = compareAvailabilityMetrics(
            getVideoModelAvailabilityMetrics(a, now),
            getVideoModelAvailabilityMetrics(b, now)
        );
        if (diff !== 0) return diff;
    }
    return compareVideoProvidersByDefault(a, b, { includeGroupOrder });
}

export function sortVideoProviders(providers, { sortBy = 'availability', now = Date.now(), includeGroupOrder = true } = {}) {
    return [...(providers || [])].sort((a, b) => compareVideoProviders(a, b, { sortBy, now, includeGroupOrder }));
}

export function sortVideoProviderRows(rows, { sortBy = 'availability', now = Date.now() } = {}) {
    const mode = normalizeVideoModelSortMode(sortBy);
    const sortedRows = (rows || []).map(row =>
        [...row].sort((a, b) => compareVideoProviders(a, b, { sortBy: mode, now, includeGroupOrder: false }))
    );
    sortedRows.sort((a, b) => {
        if (mode === 'availability') {
            const diff = compareAvailabilityMetrics(
                getVideoModelAvailabilityMetrics(a[0], now),
                getVideoModelAvailabilityMetrics(b[0], now)
            );
            if (diff !== 0) return diff;
        }
        return (a[0]?.routeGroupOrder ?? 0) - (b[0]?.routeGroupOrder ?? 0);
    });
    return sortedRows;
}
