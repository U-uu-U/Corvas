import fs from 'node:fs';
import path from 'node:path';
import healthCore from './generation-health-core.cjs';
import reportContract from './error-report-contract.cjs';

const HOST = 'ai.ravenhash.org';
const ORIGIN = `https://${HOST}`;
const PUBLIC_PATHS = new Set(['/api/pricing', '/api/status']);
const ADMIN_PATHS = new Set(['/api/task', '/api/log/']);
const IMAGE_MODELS = new Set(['gpt-image-2', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', 'gemini-nano-banana-2.1']);
const numeric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function projectNewApiPrices(pricing, status, now = Date.now()) {
    if (!Array.isArray(pricing?.data) || pricing.success !== true) throw new Error('Invalid New API pricing');
    // New API prices are based on its accounting unit, then multiplied by the Key group.
    const exchange = status?.usd_exchange_rate;
    if (!numeric(exchange) || exchange <= 0) throw new Error('New API currency unavailable');
    const checkedAt = new Date(now).toISOString();
    return { host: HOST, label: 'New API', currency: 'CNY', exchangeToCny: 1, checkedAt,
        models: pricing.data.map(row => {
            const groups = (row.enable_groups || []).filter(group => numeric(pricing.group_ratio?.[group]));
            const prices = [];
            let reason = '';
            if (row.billing_mode === 'tiered_expr') reason = '按 Token 阶梯与 Key 分组计费，详见 New API 价格页';
            else for (const group of groups) {
                const multiplier = pricing.group_ratio[group] * exchange;
                if (row.quota_type === 1 && numeric(row.model_price)) {
                    prices.push({ label: group, amount: Number((row.model_price * multiplier).toFixed(8)), unit: 'request' });
                } else if (row.quota_type === 0 && numeric(row.model_ratio) && numeric(row.completion_ratio)) {
                    const base = row.model_ratio * 2 * multiplier;
                    for (const [label, ratio] of [['输入', 1], ['输出', row.completion_ratio], ['缓存读取', row.cache_ratio], ['缓存写入', row.create_cache_ratio]]) {
                        if (numeric(ratio)) prices.push({ label: `${group} · ${label}`, amount: Number((base * ratio).toFixed(8)), unit: 'million_tokens' });
                    }
                }
            }
            if (prices.length && groups.length !== (row.enable_groups || []).length) reason = '按 Key 分组计费；未公开分组的价格以站点账单为准';
            else if (prices.length) reason = '按 Key 分组计费';
            return { model: row.model_name, active: true, currency: 'CNY', status: prices.length ? 'known' : 'unknown',
                prices: prices.slice(0, 100), reason: reason || '计费规则待核对' };
        }) };
}

export function newApiHealthRecords(tasks, logs) {
    const records = tasks.map(task => {
        const state = String(task.status || '').toLowerCase();
        return { key: `task:${task.task_id}`, model: task.properties?.origin_model_name,
            createdAt: task.submit_time, completed: ['success', 'failure'].includes(state), kind: 'video', async: true,
            sequence: task.updated_at || 0, statusCode: state === 'failure' ? 500 : 200,
            error: task.fail_reason || null, response: { states: [state], completedAt: task.finish_time > 0 ? task.finish_time : null } };
    });
    for (const row of logs) {
        if (!IMAGE_MODELS.has(row.model_name) || ![2, 5].includes(row.type)) continue;
        records.push({ key: `log:${row.request_id || row.id}`, model: row.model_name,
            createdAt: row.created_at, completed: true, kind: 'image', async: false,
            sequence: row.id, statusCode: row.type === 2 ? 200 : 500, latencyMs: row.use_time > 0 ? row.use_time * 1000 : null,
            error: row.type === 5 ? row.content : null, response: { states: [row.type === 2 ? 'success' : 'failure'], hasOutput: row.type === 2 } });
    }
    return records;
}

export function createNewApiIntegration({ dataDir, fetchImpl = fetch, now = Date.now, allowPublicRefresh = false } = {}) {
    const state = { prices: null, health: null };
    let timer, pending;
    const cachePath = path.join(dataDir, 'newapi-sale-prices.json');
    try { state.prices = JSON.parse(fs.readFileSync(cachePath, 'utf8')); } catch { /* Refreshed on startup. */ }
    async function request(route, admin = false) {
        const url = new URL(route, ORIGIN);
        if (url.origin !== ORIGIN || url.username || url.password || !(admin ? ADMIN_PATHS : PUBLIC_PATHS).has(url.pathname)) {
            throw new Error('Unsupported New API read endpoint');
        }
        let headers = { accept: 'application/json' };
        if (admin) {
            const account = JSON.parse(fs.readFileSync(path.join(dataDir, 'newapi-admin-credentials.json'), 'utf8'));
            if (typeof account.token !== 'string' || account.token.length < 20 || !/^[1-9]\d*$/.test(String(account.userId))) throw new Error('New API admin connector unavailable');
            headers = { ...headers, Authorization: `Bearer ${account.token}`, 'New-Api-User': String(account.userId) };
        }
        const response = await fetchImpl(url.href, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error('New API read failed');
        let size = 0; const chunks = [];
        for await (const chunk of response.body) {
            size += chunk.length;
            if (size > 4 * 1024 * 1024) throw new Error('New API response too large');
            chunks.push(Buffer.from(chunk));
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body.success !== true) throw new Error('New API read rejected');
        return body;
    }
    async function recent(route, { maxPages = 5, expectedModel } = {}) {
        const rows = [];
        for (let page = 1; page <= maxPages; page++) {
            const { data } = await request(`${route}${route.includes('?') ? '&' : '?'}p=${page}&page_size=100`, true);
            if (!Array.isArray(data?.items)) throw new Error('Invalid New API records');
            if (expectedModel && data.items.some(row => row.model_name !== expectedModel)) throw new Error('New API model filter was not applied');
            rows.push(...data.items);
            if (data.items.length < 100 || rows.length >= data.total) return rows;
        }
        return rows;
    }
    async function refresh() {
        if (pending) return pending;
        const hasAdmin = fs.existsSync(path.join(dataDir, 'newapi-admin-credentials.json'));
        const shouldRefreshPublic = hasAdmin || fs.existsSync(cachePath) || allowPublicRefresh || process.env.CONFIG_NEWAPI_PUBLIC_REFRESH === '1';
        if (!hasAdmin && !shouldRefreshPublic) return;
        const tasksToRun = [];
        if (shouldRefreshPublic) {
            tasksToRun.push((async () => {
                const [pricing, status] = await Promise.all([request('/api/pricing'), request('/api/status')]);
                state.prices = projectNewApiPrices(pricing, status.data, now());
                const tmp = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
                fs.writeFileSync(tmp, JSON.stringify(state.prices), { mode: 0o600 });
                fs.renameSync(tmp, cachePath);
            })());
        }
        if (hasAdmin) {
            tasksToRun.push((async () => {
                const since = Math.floor(now() / 1000) - 86400;
                const models = [...IMAGE_MODELS];
                const [tasks, imageReads] = await Promise.all([recent(`/api/task?start_timestamp=${since}`),
                    Promise.allSettled(models.map(model => recent(`/api/log/?${new URLSearchParams({ start_timestamp: String(since), model_name: model })}`,
                        { maxPages: 1, expectedModel: model })))]);
                const logs = imageReads.flatMap(result => result.status === 'fulfilled' ? result.value : []);
                state.health = healthCore.aggregateGenerationHealth({ records: newApiHealthRecords(tasks, logs),
                    truncated: tasks.length >= 500 || imageReads.some(result => result.status === 'fulfilled' && result.value.length >= 100) }, { now: now() });
                // A failed or ignored per-model filter is unavailable, not an empty task history.
                imageReads.forEach((result, index) => {
                    if (result.status === 'fulfilled') return;
                    state.health.models = state.health.models.filter(metric => metric.model !== models[index]);
                    state.health.models.push({ model: models[index], state: 'unknown', reason: 'unavailable', samples: [],
                        sampleDurationsSeconds: [], successCount: 0, failureCount: 0, excludedCount: 0, durationSamples: 0,
                        averageSeconds: null, validUntil: new Date(now() + 180000).toISOString(), lastCompletedAt: null });
                });
            })());
        }
        pending = Promise.allSettled(tasksToRun).finally(() => { pending = null; });
        return pending;
    }
    return { state, refresh,
        start() { void refresh(); timer = setInterval(() => { void refresh(); }, 60000); timer.unref?.(); },
        close() { clearInterval(timer); },
        async diagnostics(requestId, { review = false } = {}) {
            // New API does not produce the gateway's analysis receipts. Do not fabricate them.
            if (review) return { status: 200, body: { site: 'ai', record: { records: [] } } };
            try {
                const [logs, tasks] = await Promise.all([
                    recent(`/api/log/?request_id=${encodeURIComponent(requestId)}`),
                    /^task[_-]/.test(requestId) ? recent(`/api/task?task_id=${encodeURIComponent(requestId)}`) : []
                ]);
                const rows = logs.filter(row => row.request_id === requestId).map(row => ({ request_id: row.request_id,
                    created_at: new Date(row.created_at * 1000).toISOString(), model_name: row.model_name,
                    type: row.type, error_message: row.type === 5 ? row.content : '', quota: row.quota,
                    prompt_tokens: row.prompt_tokens, completion_tokens: row.completion_tokens, use_time: row.use_time,
                    upstream_request_id: row.upstream_request_id }));
                const records = tasks.filter(task => task.task_id === requestId).map(task => ({ taskId: task.task_id,
                    request: { model: task.properties?.origin_model_name }, createdAt: new Date(task.submit_time * 1000).toISOString(),
                    status: task.status, error: task.fail_reason, submitTime: task.submit_time, finishTime: task.finish_time }));
                if (!rows.length && !records.length) return { status: 404, body: { error: 'New API 未找到该编号。请使用站点请求编号或任务 ID；画布 fc_ 编号可通过客户错误报告关联，未找到记录不能判断扣费状态。' } };
                return { status: 200, body: { site: 'ai', requestId, record: reportContract.sanitizeErrorReport({ records,
                    relayLog: { rows }, gatewayRecordMissing: true, source: 'New API tasks and logs' }) } };
            } catch { return { status: 502, body: { error: 'New API 管理员诊断连接暂不可用，请稍后查询' } }; }
        }
    };
}
