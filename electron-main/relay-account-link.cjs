const crypto = require('node:crypto');
const { ACCOUNT_ERRORS } = require('../shared/relay-sites.cjs');

const failure = message => Object.assign(new Error(message), { publicMessage: message });
const validKey = value => typeof value === 'string' && /^sk-[A-Za-z0-9_-]{8,500}$/.test(value);
const CANVAS_KEY_NAME = 'Corvas';
const creationLocks = new WeakMap();
const creationUnknown = () => Object.assign(failure('画布专用 Key 的创建结果暂未确认，请先在网站查看 Corvas Key；本次不会重复创建。'), { code: 'RELAY_KEY_CREATE_UNKNOWN' });

async function requestAccountJson(session, origin, auth, route, body, userId = '') {
    let response;
    try {
        response = await session.fetch(origin + route, { method: body === undefined ? 'GET' : 'POST',
            redirect: 'error', signal: AbortSignal.timeout(15000),
            headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), Accept: 'application/json',
                ...(/^\d+$/.test(userId) ? { 'New-Api-User': userId } : {}),
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw failure('站点连接超时，请点击连接画布重试'); }
    if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        const reject = message => Object.assign(failure(message), { httpStatus: response.status });
        if (response.status === 401) throw Object.assign(reject('登录已过期，请在站点重新登录'), { code: 'RELAY_AUTH_EXPIRED' });
        if (response.status === 403) throw reject('当前账户没有连接权限，请检查站点账户状态');
        if (response.status === 429) throw reject('站点请求过于频繁，请稍后重试');
        throw reject('读取站点账户失败，请稍后重试');
    }
    const chunks = []; let size = 0;
    try {
        for await (const chunk of response.body) {
            size += chunk.length;
            if (size > 1024 * 1024) throw new Error('Response too large');
            chunks.push(Buffer.from(chunk));
        }
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid response');
        return value;
    } catch { throw failure('站点账户响应不完整，请点击连接画布重试'); }
}

function isSub2ApiSite(site) {
    return site === 'vids';
}

function accountRequest({ site, origin, session, auth, userId }) {
    const request = async (route, body) => {
        const result = await requestAccountJson(session, origin, auth, route, body, site === 'ai' ? userId : '');
        if (isSub2ApiSite(site)) {
            if (result.code !== 0 || result.data === undefined) {
                throw failure('企业站认证未完成，请在站点完成登录后重试');
            }
            return result.data;
        }
        if (site !== 'ai') return result;
        if (result.success !== true) throw failure('New API 认证未完成，请在站点完成登录后重试');
        return result.data;
    };
    return request;
}

function parseExpiryTimestamp(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const parsed = Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`);
    return Number.isFinite(parsed) ? parsed : NaN;
}

function tokenState(site, token) {
    if (isSub2ApiSite(site)) {
        if (String(token?.status || '').toLowerCase() !== 'active') return '已停用';
        if (token.expires_at) {
            const expires = parseExpiryTimestamp(token.expires_at);
            if (!Number.isFinite(expires) || expires <= Date.now()) return '已过期';
        }
        const quota = Number(token.quota);
        const quotaUsed = Number(token.quota_used);
        if (Number.isFinite(quota) && quota > 0 && Number.isFinite(quotaUsed) && quotaUsed >= quota) {
            return '额度已用尽';
        }
        return '';
    }
    if (Number(site === 'ai' ? token.status : token.is_active) !== 1) return '已停用';
    if (site !== 'ai' && (Number(token.only_playground) === 1 || Number(token.only_playground_2026) === 1)) return '仅限网页';
    if (site === 'ai' && Number(token.expired_time) > 0 && token.expired_time * 1000 <= Date.now()) return '已过期';
    if (site !== 'ai' && token.expires_at) {
        const expires = parseExpiryTimestamp(token.expires_at);
        if (!Number.isFinite(expires) || expires <= Date.now()) return '已过期';
    }
    if (site !== 'ai' && !validKey(token.token_key)) return 'Key 不可读取';
    return '';
}

function resolveSub2ApiRateMultiplier(token, groupRates = {}) {
    const groupId = token?.group_id != null
        ? String(token.group_id)
        : (token?.group?.id != null ? String(token.group.id) : '');
    let userOverride = null;
    if (groupId && groupRates && typeof groupRates === 'object') {
        if (Array.isArray(groupRates)) {
            const row = groupRates.find(item => String(item?.group_id ?? item?.groupId ?? '') === groupId);
            const val = Number(row?.rate_multiplier ?? row?.rateMultiplier);
            if (Number.isFinite(val) && val > 0) userOverride = val;
        } else if (Object.hasOwn(groupRates, groupId)) {
            const raw = groupRates[groupId];
            const val = typeof raw === 'object' && raw !== null
                ? Number(raw.rate_multiplier ?? raw.rateMultiplier)
                : Number(raw);
            if (Number.isFinite(val) && val > 0) userOverride = val;
        }
    }
    if (userOverride !== null) return Number(userOverride.toFixed(6));
    const groupBase = Number(token?.group?.video_rate_independent === true
        ? token?.group?.video_rate_multiplier
        : token?.group?.rate_multiplier);
    if (Number.isFinite(groupBase) && groupBase > 0) return Number(groupBase.toFixed(6));
    return 1;
}

function tokenGroupLabel(site, token) {
    if (isSub2ApiSite(site)) {
        if (typeof token?.group?.name === 'string') return token.group.name.slice(0, 120);
        if (typeof token?.group_name === 'string') return token.group_name.slice(0, 120);
        return typeof token?.group === 'string' ? token.group.slice(0, 120) : '';
    }
    return typeof token?.group === 'string' ? token.group.slice(0, 120) : '';
}

async function readRelayTokens(options) {
    const { site, stillCurrent } = options;
    const sub2 = isSub2ApiSite(site);
    const request = accountRequest(options);
    const profileRoute = sub2 ? '/api/v1/auth/me' : (site === 'ai' ? '/api/user/self' : '/api/v1/user/profile');
    const profile = await request(profileRoute);
    const userId = typeof profile?.id === 'string' || Number.isSafeInteger(profile?.id) ? String(profile.id) : '';
    const profileActive = sub2
        ? String(profile?.status || '').toLowerCase() === 'active'
        : Number(site === 'ai' ? profile?.status : profile?.is_active) === 1;
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(userId) || !profileActive) {
        throw failure('当前站点账户不可用，请重新登录');
    }
    if (site === 'ai' && options.userId && userId !== options.userId) throw failure('登录账户已变化，请重新连接');
    if (!await stillCurrent()) throw failure('登录账户已变化，请重新连接');
    const displayName = String(profile.username || profile.email || '').slice(0, 80);
    options.onAuthenticated?.({ userId, username: displayName });
    let groupRates = {};
    if (sub2) {
        try {
            const fetchedRates = await request('/api/v1/groups/rates');
            if (fetchedRates && typeof fetchedRates === 'object') groupRates = fetchedRates;
        } catch { /* Non-fatal fallback to base group multiplier. */ }
    }
    const tokens = new Map();
    let readCount = 0;
    for (let page = 1; page <= 10; page++) {
        const listRoute = sub2
            ? `/api/v1/keys?page=${page}&page_size=100`
            : (site === 'ai' ? `/api/token/?p=${page}&size=100&page_size=100` : `/api/v1/tokens?page=${page}&per_page=100`);
        const data = await request(listRoute);
        const items = sub2
            ? (Array.isArray(data) ? data : data?.items)
            : (site === 'ai' ? (Array.isArray(data) ? data : data?.items) : data?.data);
        if (!Array.isArray(items)) throw failure('站点未返回有效的 API Key 列表');
        readCount += items.length;
        for (const token of items) {
            if (!Number.isSafeInteger(token?.id) || token.id < 1) continue;
            if (String(token.user_id) !== userId && !((site === 'ai' || sub2) && token.user_id === undefined)) continue;
            tokens.set(String(token.id), token);
        }
        const total = Number(data?.total ?? data?.pagination?.total);
        if (!items.length && Number.isFinite(total) && total > readCount) throw failure('站点返回的 API Key 列表不完整，请重新读取');
        if (!items.length || (Number.isFinite(total) ? total <= readCount : items.length < 100)) {
            if (!await stillCurrent()) throw failure('登录账户已变化，请重新连接');
            return { request, tokens, profile, userId, username: displayName, groupRates };
        }
    }
    throw failure('API Key 数量过多，请在站点整理后重试');
}

async function listRelayAccounts(options) {
    const { tokens, userId, username } = await readRelayTokens(options);
    return { site: options.site, userId, username, tokens: [...tokens.values()].map(token => {
        const secret = String(options.site === 'ai' || isSub2ApiSite(options.site) ? token.key || '' : token.token_key || '');
        const reason = tokenState(options.site, token);
        return { id: String(token.id), name: String(token.name || `Key ${token.id}`).slice(0, 120),
            maskedKey: secret ? (secret.startsWith('sk-') ? `sk-...${secret.slice(-4)}` : `...${secret.slice(-4)}`) : '',
            group: tokenGroupLabel(options.site, token), enabled: !reason, reason };
    }) };
}

async function resolveRelayAccounts(options, selection) {
    const ids = selection?.tokenIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length) {
        throw failure('请选择需要导入的 API Key');
    }
    const { request, tokens, userId, username, groupRates } = await readRelayTokens(options);
    if (userId !== selection.userId) throw failure('登录账户已变化，请重新选择 API Key');
    const sub2 = isSub2ApiSite(options.site);
    const accounts = [];
    for (const id of ids) {
        const token = tokens.get(id);
        if (!token || tokenState(options.site, token)) throw failure('所选 Key 已失效或不可用，请重新读取列表');
        if (!await options.stillCurrent()) throw failure('登录账户已变化，请重新连接');
        let apiKey = token.token_key;
        if (options.site === 'ai') {
            const secret = await request(`/api/token/${token.id}/key`, {});
            apiKey = typeof secret?.key === 'string' ? (secret.key.startsWith('sk-') ? secret.key : `sk-${secret.key}`) : '';
        } else if (sub2) {
            const candidate = typeof token.key === 'string' ? token.key.trim() : '';
            if (validKey(candidate)) {
                apiKey = candidate;
            } else {
                const detail = await request(`/api/v1/keys/${token.id}`);
                const rawKey = typeof detail?.key === 'string' ? detail.key.trim() : '';
                apiKey = rawKey && !rawKey.startsWith('sk-') ? `sk-${rawKey}` : rawKey;
            }
        }
        if (!validKey(apiKey)) throw failure('站点未返回所选 API Key 的完整值');
        const rateMultiplier = sub2 ? resolveSub2ApiRateMultiplier(token, groupRates) : undefined;
        accounts.push({ site: options.site, userId, username, tokenId: id, tokenName: String(token.name || '').slice(0, 120),
            group: tokenGroupLabel(options.site, token),
            ...(rateMultiplier !== undefined ? { rateMultiplier } : {}),
            apiKey });
    }
    const { stillCurrent } = options;
    if (!await stillCurrent()) throw failure('登录账户已变化，请重新连接');
    return accounts;
}

async function createRelayAccount(options) {
    if ((!['ai', 'vids'].includes(options.site)) || typeof options.creationState?.get !== 'function' || typeof options.creationState?.set !== 'function') {
        throw failure('当前站点不支持创建画布专用 Key，请在网页管理 API Key');
    }
    const initial = await readRelayTokens(options);
    let locks = creationLocks.get(options.session);
    if (!locks) { locks = new Map(); creationLocks.set(options.session, locks); }
    const identity = `${options.origin}\n${initial.userId}`;
    const existing = locks.get(identity);
    if (existing) {
        const account = await existing;
        if (!await options.stillCurrent()) throw failure('登录账户已变化，请重新连接');
        return account;
    }
    const work = isSub2ApiSite(options.site)
        ? createSub2ApiCanvasKey(options, initial)
        : createCanvasKey(options, initial);
    locks.set(identity, work);
    try { return await work; }
    finally { if (locks.get(identity) === work) locks.delete(identity); }
}

async function createSub2ApiCanvasKey(options, initial) {
    const { userId } = initial;
    const state = options.creationState;
    const recover = async catalog => {
        if (catalog.userId !== userId) throw failure('登录账户已变化，请重新连接');
        const matches = [...catalog.tokens.values()].filter(token => token.name === CANVAS_KEY_NAME);
        if (matches.length > 1) throw failure('网站中有多个 Corvas Key，请在列表中选择需要绑定的 Key');
        if (!matches.length) return null;
        if (tokenState('vids', matches[0])) throw failure('网站中的 Corvas Key 已停用或过期，请在网页核对后重新选择');
        const [account] = await resolveRelayAccounts(options, { userId, tokenIds: [String(matches[0].id)] });
        await state.set(userId, null);
        return account;
    };
    const ready = await recover(initial);
    if (ready) return ready;
    if (await state.get(userId)) throw creationUnknown();
    if (initial.tokens.size) throw failure('账号已有 API Key，请刷新列表并选择需要绑定的 Key');

    let availableGroups = [];
    try {
        const fetched = await initial.request('/api/v1/groups/available');
        if (Array.isArray(fetched)) availableGroups = fetched;
    } catch {
        throw failure('无法读取当前账号可用分组，请先在网页创建 API Key');
    }
    const activeGroups = availableGroups.filter(item => item && Number.isSafeInteger(item.id) && item.id > 0
        && (!item.status || String(item.status).toLowerCase() === 'active'));
    const chosenGroup = activeGroups.find(item => String(item.platform || '').toLowerCase() === 'openai' && /视频|video/i.test(String(item.name || '')))
        || activeGroups.find(item => String(item.platform || '').toLowerCase() === 'openai')
        || activeGroups[0]
        || null;
    if (!chosenGroup) throw failure('当前账号暂无可用模型分组，请联系管理员开通权限');

    const current = await readRelayTokens(options);
    const raced = await recover(current);
    if (raced) return raced;
    if (current.userId !== userId || !await options.stillCurrent()) throw failure('登录账户已变化，请重新连接');
    if (current.tokens.size) throw failure('账号已有 API Key，请刷新列表并选择需要绑定的 Key');
    if (await state.get(userId)) throw creationUnknown();
    await state.set(userId, { name: CANVAS_KEY_NAME, pending: true, startedAt: new Date().toISOString() });
    try {
        if (!await options.stillCurrent()) throw new Error('Account changed before creation');
    } catch {
        await state.set(userId, null);
        throw failure('登录账户已变化，请重新连接');
    }

    let createdPayload;
    try {
        createdPayload = await requestAccountJson(options.session, options.origin, options.auth, '/api/v1/keys', {
            name: CANVAS_KEY_NAME,
            group_id: chosenGroup.id
        });
    } catch (error) {
        if (error.httpStatus >= 400 && error.httpStatus < 500 && ![408, 499].includes(error.httpStatus)) {
            await state.set(userId, null);
            if (error.code === 'RELAY_AUTH_EXPIRED') throw error;
            throw failure('企业站拒绝创建画布专用 Key，请在网页核对账户状态后重试');
        }
    }
    if (createdPayload && createdPayload.code !== undefined && createdPayload.code !== 0) {
        await state.set(userId, null);
        throw failure('企业站拒绝创建画布专用 Key，请在网页核对账户状态后重试');
    }
    try {
        const account = await recover(await readRelayTokens(options));
        if (account) return account;
    } catch (error) {
        if (error.code === 'RELAY_AUTH_EXPIRED') throw error;
    }
    throw creationUnknown();
}

async function createCanvasKey(options, initial) {
    const { userId } = initial;
    const state = options.creationState;
    const recover = async catalog => {
        if (catalog.userId !== userId) throw failure('登录账户已变化，请重新连接');
        const matches = [...catalog.tokens.values()].filter(token => token.name === CANVAS_KEY_NAME);
        if (matches.length > 1) throw failure('网站中有多个 Corvas Key，请在列表中选择需要绑定的 Key');
        if (!matches.length) return null;
        if (tokenState('ai', matches[0])) throw failure('网站中的 Corvas Key 已停用或过期，请在网页核对后重新选择');
        const [account] = await resolveRelayAccounts(options, { userId, tokenIds: [String(matches[0].id)] });
        await state.set(userId, null);
        return account;
    };
    const ready = await recover(initial);
    if (ready) return ready;
    if (await state.get(userId)) throw creationUnknown();
    if (initial.tokens.size) throw failure('账号已有 API Key，请刷新列表并选择需要绑定的 Key');

    const [status, groups] = await Promise.all([initial.request('/api/status'), initial.request('/api/user/self/groups')]);
    if (!groups || typeof groups !== 'object' || Array.isArray(groups)) throw failure('无法核对账号分组，请到网页创建 API Key');
    // Recheck after the settings reads; another window may have created a Key.
    const current = await readRelayTokens(options);
    const raced = await recover(current);
    if (raced) return raced;
    if (current.userId !== userId || !await options.stillCurrent()) throw failure('登录账户已变化，请重新连接');
    if (current.tokens.size) throw failure('账号已有 API Key，请刷新列表并选择需要绑定的 Key');
    const group = status?.default_use_auto_group === true && Object.hasOwn(groups, 'auto') ? 'auto'
        : typeof current.profile.group === 'string' && current.profile.group && Object.hasOwn(groups, current.profile.group) ? current.profile.group : null;
    if (group === null) throw failure('当前账号需要在网页选择分组后创建 API Key');
    if (await state.get(userId)) throw creationUnknown();
    await state.set(userId, { name: CANVAS_KEY_NAME, pending: true, startedAt: new Date().toISOString() });
    try {
        if (!await options.stillCurrent()) throw new Error('Account changed before creation');
    } catch {
        await state.set(userId, null);
        throw failure('登录账户已变化，请重新连接');
    }

    let result;
    try {
        result = await requestAccountJson(options.session, options.origin, options.auth, '/api/token/', {
            name: CANVAS_KEY_NAME, remain_quota: 0, expired_time: -1, unlimited_quota: true,
            model_limits_enabled: false, model_limits: '', allow_ips: '', allow_user_quota_query: true,
            group, auto_groups: [], cross_group_retry: group === 'auto'
        }, options.userId || userId);
    } catch (error) {
        if (error.httpStatus >= 400 && error.httpStatus < 500 && ![408, 499].includes(error.httpStatus)) {
            await state.set(userId, null);
            if (error.code === 'RELAY_AUTH_EXPIRED') throw error;
            throw failure('站点拒绝创建画布专用 Key，请在网页核对账户设置后重试');
        }
    }
    if (result?.success === false) {
        await state.set(userId, null);
        throw failure('站点拒绝创建画布专用 Key，请在网页核对账户设置后重试');
    }
    try {
        const account = await recover(await readRelayTokens(options));
        if (account) return account;
    } catch (error) {
        if (error.code === 'RELAY_AUTH_EXPIRED') throw error;
    }
    throw creationUnknown();
}

class RelayAccountDelivery {
    constructor({ timeout = 75000 } = {}) { this.pending = new Map(); this.timeout = timeout; }

    send(web, account) {
        return this.request(web, 'relay-account:connect', { account }, this.timeout);
    }

    select(web, catalog) {
        return this.request(web, 'relay-account:select', { catalog }, 0, true);
    }

    request(web, channel, payload, timeout, selection = false) {
        if (!web || web.isDestroyed()) return Promise.reject(failure('画布尚未就绪，请打开画布后重试'));
        const id = crypto.randomUUID();
        return new Promise((resolve, reject) => {
            const finish = (error, result) => {
                const pending = this.pending.get(id);
                if (!pending) return;
                clearTimeout(pending.timer);
                web.removeListener('destroyed', pending.closed);
                web.removeListener('did-start-navigation', pending.navigated);
                web.removeListener('render-process-gone', pending.closed);
                this.pending.delete(id);
                if (error) reject(error); else resolve(result);
            };
            const closed = () => finish(failure('画布已关闭，请重新连接'));
            const navigated = (_event, _url, isInPlace, isMainFrame) => {
                if (isMainFrame && !isInPlace) closed();
            };
            const timer = timeout ? setTimeout(() => finish(failure('画布未确认保存，请点击连接画布重试')), timeout) : null;
            this.pending.set(id, { web, timer, closed, navigated, finish, selection });
            web.once('destroyed', closed);
            web.on('did-start-navigation', navigated);
            web.once('render-process-gone', closed);
            web.send(channel, { id, ...payload });
        });
    }

    complete(web, id, result) {
        const pending = this.pending.get(id);
        if (!pending || pending.web !== web) return false;
        if (pending.selection) {
            if (result?.canceled === true) pending.finish(null, null);
            else if (result?.create === true) pending.finish(null, { create: true });
            else if (Array.isArray(result?.tokenIds) && result.tokenIds.length <= 100 && result.tokenIds.every(id => typeof id === 'string')) {
                pending.finish(null, result.tokenIds);
            } else pending.finish(failure('API Key 选择无效，请重试'));
        } else pending.finish(result?.success === true ? null : Object.assign(failure(Object.hasOwn(ACCOUNT_ERRORS, result?.code || '')
            ? ACCOUNT_ERRORS[result.code] : ACCOUNT_ERRORS.RELAY_IMPORT_FAILED),
        Object.hasOwn(ACCOUNT_ERRORS, result?.code || '') ? { code: result.code } : {}));
        return true;
    }
}

module.exports = { requestAccountJson, listRelayAccounts, resolveRelayAccounts, createRelayAccount, RelayAccountDelivery };
