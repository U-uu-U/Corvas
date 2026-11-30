import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import siteProbe from './site-probe.cjs';

const { normalizeSiteBaseUrl, probeSite, buildSiteSyncPlan } = siteProbe;
const VALID_ADAPTERS = new Set(['auto', 'newapi', 'sub2api', 'openai-compat']);
const VALID_ROLES = new Set(['personal', 'enterprise', 'third-party']);

function maskKey(key) {
    const value = String(key || '').trim();
    if (!value) return '';
    if (value.length <= 8) return '***';
    return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

function slugId(value) {
    const slug = String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return (slug || `site-${crypto.randomBytes(3).toString('hex')}`).slice(0, 60);
}

export function createSiteSources({ dataDir, fetchImpl = globalThis.fetch, allowLocal = false, now = Date.now } = {}) {
    const filePath = path.join(dataDir, 'site-sources.json');
    const localAllowed = () => allowLocal || process.env.CONFIG_ALLOW_LOCAL_SITE_PROBE === '1';

    function readRaw() {
        try {
            const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            return Array.isArray(parsed?.sites) ? parsed.sites : [];
        } catch {
            return [];
        }
    }

    function writeRaw(sites) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
        try {
            fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, sites }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
            fs.renameSync(tmp, filePath);
        } finally {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        }
    }

    function publicView(site) {
        return {
            id: site.id,
            name: site.name,
            baseUrl: site.baseUrl,
            host: site.host,
            adapterType: site.adapterType || 'auto',
            role: VALID_ROLES.has(site.role) ? site.role : 'enterprise',
            detectedAdapter: site.detectedAdapter || '',
            protocols: Array.isArray(site.protocols) ? site.protocols : [],
            hasKey: Boolean(site.apiKey),
            maskedKey: maskKey(site.apiKey),
            lastProbedAt: site.lastProbedAt || '',
            lastSyncedAt: site.lastSyncedAt || '',
            lastModelCount: Number.isInteger(site.lastModelCount) ? site.lastModelCount : 0
        };
    }

    function list() {
        return readRaw().map(publicView);
    }

    function save(input = {}) {
        const normalized = normalizeSiteBaseUrl(input.baseUrl, { allowLocal: localAllowed() });
        const name = String(input.name || normalized.host).trim().slice(0, 80);
        if (!name) throw Object.assign(new Error('站点名称不能为空'), { status: 400 });
        const adapterType = VALID_ADAPTERS.has(input.adapterType) ? input.adapterType : 'auto';
        const sites = readRaw();
        const requestedId = typeof input.id === 'string' && input.id.trim() ? slugId(input.id) : '';
        const existingIndex = sites.findIndex(entry => (requestedId && entry.id === requestedId) || entry.host === normalized.host);
        const existing = existingIndex >= 0 ? sites[existingIndex] : null;
        const id = existing?.id || requestedId || slugId(name || normalized.host);
        const role = VALID_ROLES.has(input.role) ? input.role : (VALID_ROLES.has(existing?.role) ? existing.role : 'enterprise');
        const incomingKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
        const apiKey = input.clearKey === true ? '' : (incomingKey || existing?.apiKey || '');
        const record = {
            ...(existing || {}),
            id,
            name,
            baseUrl: normalized.origin,
            host: normalized.host,
            adapterType,
            role,
            apiKey,
            updatedAt: new Date(now()).toISOString()
        };
        if (existingIndex >= 0) sites[existingIndex] = record;
        else {
            if (sites.length >= 50) throw Object.assign(new Error('站点源数量已达上限（50）'), { status: 400 });
            sites.push(record);
        }
        writeRaw(sites);
        return publicView(record);
    }

    function remove(id) {
        const cleanId = String(id || '').trim();
        if (!cleanId) throw Object.assign(new Error('缺少站点 ID'), { status: 400 });
        const sites = readRaw();
        const next = sites.filter(entry => entry.id !== cleanId);
        if (next.length === sites.length) throw Object.assign(new Error('站点源不存在'), { status: 404 });
        writeRaw(next);
        return { removed: cleanId };
    }

    function resolveProbeInput(input = {}) {
        const sites = readRaw();
        const saved = input.id ? sites.find(entry => entry.id === String(input.id).trim()) : null;
        const baseUrl = String(input.baseUrl || saved?.baseUrl || '').trim();
        if (!baseUrl) throw Object.assign(new Error('请填写站点 URL'), { status: 400 });
        const adapterType = VALID_ADAPTERS.has(input.adapterType) ? input.adapterType : (saved?.adapterType || 'auto');
        const apiKey = typeof input.apiKey === 'string' && input.apiKey.trim()
            ? input.apiKey.trim()
            : (saved?.apiKey || '');
        const name = String(input.name || saved?.name || '').trim();
        return { saved, id: saved?.id || (input.id ? slugId(input.id) : ''), baseUrl, adapterType, apiKey, name };
    }

    async function probe(input, currentConfig) {
        const resolved = resolveProbeInput(input);
        const result = await probeSite({
            baseUrl: resolved.baseUrl,
            apiKey: resolved.apiKey,
            adapterType: resolved.adapterType,
            fetchImpl,
            allowLocal: localAllowed(),
            now
        });
        const plan = buildSiteSyncPlan(currentConfig, result, {
            siteId: resolved.id || undefined,
            siteName: resolved.name || result.siteTitle || result.host,
            enableUnmatchedMedia: input.enableUnmatchedMedia === true
        });
        if (resolved.saved) {
            const sites = readRaw();
            const idx = sites.findIndex(entry => entry.id === resolved.saved.id);
            if (idx >= 0) {
                sites[idx] = {
                    ...sites[idx],
                    detectedAdapter: result.adapterType,
                    protocols: result.protocols,
                    lastProbedAt: result.probedAt,
                    lastModelCount: result.models.length
                };
                writeRaw(sites);
            }
        }
        return {
            probe: result,
            siteEntry: plan.siteEntry,
            summary: plan.summary,
            items: plan.items
        };
    }

    async function sync(input, { store, validator, actor = 'admin' }) {
        if (!store || !validator) throw new Error('store and validator are required');
        if (validator.mode && validator.mode !== 'schema' && process.env.ALLOW_DEGRADED_VALIDATOR !== '1') {
            throw Object.assign(new Error('当前处于降级校验模式，拒绝发布；请安装 ajv 或设置 ALLOW_DEGRADED_VALIDATOR=1'), { status: 400 });
        }
        const before = store.current('stable');
        if (!before) throw Object.assign(new Error('当前没有现行 CONFIG，无法同步'), { status: 400 });
        const resolved = resolveProbeInput(input);
        if (!resolved.saved || resolved.saved.role === 'third-party') {
            throw Object.assign(new Error('上游站点不能直接发布到 CONFIG，请先接入个人站或企业站'), { status: 400 });
        }
        const result = await probeSite({
            baseUrl: resolved.baseUrl,
            apiKey: resolved.apiKey,
            adapterType: resolved.adapterType,
            fetchImpl,
            allowLocal: localAllowed(),
            now
        });
        const selectedModelIds = Array.isArray(input.selectedModelIds)
            ? input.selectedModelIds.filter(id => typeof id === 'string' && id.trim())
            : undefined;
        const plan = buildSiteSyncPlan(before.config, result, {
            siteId: resolved.id || undefined,
            siteName: resolved.name || result.siteTitle || result.host,
            selectedModelIds,
            enableUnmatchedMedia: input.enableUnmatchedMedia === true
        });
        const validation = validator.validate(plan.nextConfig);
        if (!validation.ok) {
            throw Object.assign(new Error(`同步后的配置未通过 Schema 校验：${validation.errors.slice(0, 5).join('；')}`), { status: 400 });
        }
        if (store.current('stable')?.name !== before.name) {
            throw Object.assign(new Error('同步期间 CONFIG 已被其他操作更新，请重新探测后发布'), { status: 409 });
        }
        const note = String(input.note || `同步站点 ${plan.siteEntry.name}（${result.adapterType}，+${plan.summary.added}/~${plan.summary.updated}）`).slice(0, 200);
        const saved = store.save(plan.nextConfig, { actor, note, channel: 'stable' });

        if (resolved.saved) {
            const sites = readRaw();
            const idx = sites.findIndex(entry => entry.id === resolved.saved.id);
            if (idx >= 0) {
                sites[idx] = {
                    ...sites[idx],
                    detectedAdapter: result.adapterType,
                    protocols: result.protocols,
                    lastProbedAt: result.probedAt,
                    lastSyncedAt: new Date(now()).toISOString(),
                    lastModelCount: result.models.length
                };
                writeRaw(sites);
            }
        }
        return {
            saved: { name: saved.name, revision: saved.revision, modelCount: plan.nextConfig.models.length },
            siteEntry: plan.siteEntry,
            summary: plan.summary,
            probe: result
        };
    }

    return { list, save, remove, probe, sync };
}
