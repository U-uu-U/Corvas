import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import siteProbe from './site-probe.cjs';

const execFileAsync = promisify(execFile);
const { inferModelKind, inferModelProtocol, buildSiteSyncPlan } = siteProbe;

function slugifyHost(host) {
    const slug = String(host || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return (slug || 'host').slice(0, 48);
}

function normalizeGroupIds(groupIds) {
    const raw = Array.isArray(groupIds) ? groupIds : String(groupIds || '').split(',');
    const list = [];
    for (const item of raw) {
        if (item === '' || item === null || item === undefined) continue;
        const num = Number(item);
        if (!Number.isInteger(num) || num <= 0) {
            throw new Error(`无效的企业分组 ID：${item}`);
        }
        if (!list.includes(num)) list.push(num);
    }
    return list;
}

function redactSecret(text, secret) {
    const s = String(secret || '');
    const msg = String(text || '');
    return s ? msg.split(s).join('***') : msg;
}

function writeJsonAtomic(filePath, value) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    try {
        fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(temp, filePath);
    } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
}

function stripVolatile(config) {
    const copy = structuredClone(config || {});
    delete copy.revision;
    delete copy.updatedAt;
    if (Array.isArray(copy.sites)) {
        for (const site of copy.sites) {
            if (site && typeof site === 'object') delete site.updatedAt;
        }
    }
    if (Array.isArray(copy.models)) {
        for (const entry of copy.models) {
            if (entry?.pricing && typeof entry.pricing === 'object') delete entry.pricing.updatedAt;
        }
    }
    return copy;
}

const BUILTIN_ENTERPRISE_VIDEO_SPECS = Object.freeze({
    'seedance-2.5': {
        minDuration: 5,
        maxDuration: 30,
        defaultDuration: 5,
        resolutions: ['720p'],
        ratios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4'],
        images: 30,
        videos: 0,
        audios: 10,
        summary: '720p；5-30秒；最多30张参考图、10段参考音频'
    },
    'seedance2.5-v': {
        minDuration: 4,
        maxDuration: 30,
        defaultDuration: 5,
        resolutions: ['720p'],
        ratios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        images: 30,
        videos: 10,
        audios: 10,
        summary: 'V渠道 返扣子官链，参考：30图片 10视频 10音频 720P 原生过真人 支持4-30秒 支持全比例，15000字，按条收费'
    },
    'seedance2.5-t': {
        minDuration: 4,
        maxDuration: 30,
        defaultDuration: 5,
        resolutions: ['720p'],
        ratios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        images: 30,
        videos: 10,
        audios: 10,
        summary: 'T渠道；720p；4-30秒；全比例；最多30图/10视频/10音频'
    },
    'seedance-933': {
        minDuration: 4,
        maxDuration: 15,
        defaultDuration: 5,
        resolutions: ['720p'],
        ratios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        images: 9,
        videos: 0,
        audios: 3,
        summary: '官转2.0 返官链（直传）满血2.0，参考9图片 0视频 3音频 720P，原生过真人，可生成4-15秒，15000字符上限，按条收费'
    },
    'seedance2.0-933-c': {
        minDuration: 4,
        maxDuration: 15,
        defaultDuration: 5,
        resolutions: ['720p'],
        ratios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        images: 9,
        videos: 3,
        audios: 3,
        summary: 'C渠道 满血2.0 参考9图片 3视频 3音频 720P，过真人，可生成4-15秒 按条收费'
    },
    'seedance2.0-fast': {
        minDuration: 4,
        maxDuration: 15,
        defaultDuration: 5,
        resolutions: ['720p'],
        ratios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        images: 9,
        videos: 0,
        audios: 3,
        enforceMediaCounts: true,
        summary: '参考9图片 0视频 3音频 720P，原生过真人，可生成4-15秒，15000字符上限，按条收费'
    }
});

function parseVideoSpecFromDescription(modelId, description = '', tierLabels = []) {
    const lowerId = String(modelId || '').trim().toLowerCase();
    const preset = BUILTIN_ENTERPRISE_VIDEO_SPECS[lowerId] || null;
    const text = String(description || '').trim();
    if (!preset && !text) return null;

    const durationMatch = text.match(/(\d{1,2})\s*[-~至到]\s*(\d{1,2})\s*秒/);
    const minDuration = durationMatch ? Number(durationMatch[1]) : (preset?.minDuration ?? 4);
    const maxDuration = durationMatch ? Number(durationMatch[2]) : (preset?.maxDuration ?? 15);
    const defaultDuration = Math.min(maxDuration, Math.max(minDuration, preset?.defaultDuration ?? 5));

    const normalizedTiers = (Array.isArray(tierLabels) ? tierLabels : [])
        .map(t => String(t || '').trim().toLowerCase())
        .filter(t => /^(?:480p|720p|1080p|2k|4k)$/.test(t));
    const descResMatches = [...text.matchAll(/\b(480p|720p|1080p|2k|4k)\b/gi)].map(m => m[1].toLowerCase());
    const resolutions = [...new Set([...normalizedTiers, ...descResMatches, ...(preset?.resolutions || [])])];
    if (!resolutions.length) resolutions.push('720p');

    const imgMatch = text.match(/(\d{1,2})\s*(?:张)?\s*(?:参考)?图(?:片)?/);
    const vidMatch = text.match(/(\d{1,2})\s*(?:个|段)?\s*(?:参考)?视频/);
    const audMatch = text.match(/(\d{1,2})\s*(?:个|段)?\s*(?:参考)?音频/);
    const images = preset?.enforceMediaCounts ? preset.images : (imgMatch ? Number(imgMatch[1]) : (preset?.images ?? 9));
    const videos = preset?.enforceMediaCounts ? preset.videos : (vidMatch ? Number(vidMatch[1]) : (preset?.videos ?? 0));
    const audios = preset?.enforceMediaCounts ? preset.audios : (audMatch ? Number(audMatch[1]) : (preset?.audios ?? 0));

    const hasParsedCapability = Boolean(preset || durationMatch || imgMatch || vidMatch || audMatch || descResMatches.length);
    if (!hasParsedCapability) return null;

    const ratios = preset?.ratios || ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
    const normalizedText = preset?.enforceMediaCounts && text
        ? text
            .replace(/\d{1,2}\s*(?:张)?\s*(?:参考)?图(?:片)?/, `${images}图片`)
            .replace(/\d{1,2}\s*(?:个|段)?\s*(?:参考)?视频/, `${videos}视频`)
            .replace(/\d{1,2}\s*(?:个|段)?\s*(?:参考)?音频/, `${audios}音频`)
        : text;
    const summary = normalizedText || preset?.summary || `${resolutions.join('/')}；${minDuration}-${maxDuration}秒；${images}图/${videos}视频/${audios}音频`;
    return {
        minDuration,
        maxDuration,
        defaultDuration,
        resolutions,
        ratios,
        images,
        videos,
        audios,
        summary: summary.slice(0, 500)
    };
}

function applyParsedVideoSpec(entry, spec) {
    if (!entry || entry.kind !== 'video' || !spec) return false;
    entry.parameters = {
        accepts: [
            'model',
            'prompt',
            'seconds',
            'duration',
            'ratio',
            'aspect_ratio',
            'resolution',
            'image_urls',
            ...(spec.videos > 0 ? ['video_urls'] : []),
            ...(spec.audios > 0 ? ['audio_urls'] : [])
        ],
        required: ['model', 'prompt']
    };
    entry.options = {
        ...(entry.options || {}),
        duration: {
            type: 'range',
            min: spec.minDuration,
            max: spec.maxDuration,
            integer: true,
            unit: 'second',
            default: spec.defaultDuration,
            field: 'seconds'
        },
        ratio: {
            type: 'enum',
            values: spec.ratios,
            default: spec.ratios[0] || 'adaptive',
            allowAuto: spec.ratios.includes('adaptive'),
            field: 'ratio'
        },
        resolutionTier: spec.resolutions.length === 1
            ? { type: 'fixed', value: spec.resolutions[0], field: 'resolution' }
            : { type: 'enum', values: spec.resolutions, default: spec.resolutions[0], field: 'resolution' }
    };
    entry.capabilities = {
        ...(entry.capabilities || {}),
        referenceImages: {
            supported: spec.images > 0,
            max: spec.images,
            ...(spec.images > 0 ? { maxBytesPerImage: 20971520 } : {})
        },
        referenceVideos: {
            supported: spec.videos > 0,
            max: spec.videos
        },
        referenceAudios: {
            supported: spec.audios > 0,
            max: spec.audios
        },
        webSearch: { supported: false },
        cameraFixed: { supported: false },
        generatedAudio: { supported: false },
        watermark: { supported: false }
    };
    entry.parameterRules = entry.parameterRules || { version: 1, rules: [] };
    entry.notes = spec.summary;
    entry.presentation = {
        ...(entry.presentation || {}),
        description: spec.summary
    };
    return true;
}

export function createEnterpriseSource({
    dataDir,
    host,
    groupIds,
    siteName = '企业站',
    currency = 'CNY',
    dbFile,
    templatesPath,
    fixturePath,
    psqlBin = 'psql',
    queryImpl,
    now = Date.now
} = {}) {
    const cleanHost = String(host || '').trim().toLowerCase();
    if (!cleanHost) throw new Error('企业 Sub2API 主机名不能为空');
    const cleanGroupIds = normalizeGroupIds(groupIds);
    if (!cleanGroupIds.length) throw new Error('企业 Sub2API 分组 ID 不能为空');
    const cleanSiteName = String(siteName || '企业站').trim().slice(0, 80) || '企业站';
        const cleanCurrency = ['CNY', 'USD'].includes(String(currency || '').toUpperCase())
        ? String(currency).toUpperCase()
        : 'CNY';
    const resolvedDbFile = dbFile || path.join(dataDir, 'sub2api-db.json');
    const resolvedTemplatesPath = templatesPath || path.join(dataDir, 'enterprise-templates.json');
    const statePath = path.join(dataDir, 'enterprise-source-state.json');

    function readState() {
        try {
            const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            return {};
        }
    }

    function readDbConfig() {
        try {
            const parsed = JSON.parse(fs.readFileSync(resolvedDbFile, 'utf8'));
            if (!parsed || typeof parsed !== 'object') return null;
            return {
                host: String(parsed.host || '127.0.0.1').trim() || '127.0.0.1',
                port: Number(parsed.port || 5432),
                database: String(parsed.database || 'sub2api').trim() || 'sub2api',
                user: String(parsed.user || 'canvas_config_ro').trim() || 'canvas_config_ro',
                password: String(parsed.password || '')
            };
        } catch {
            return null;
        }
    }

    function readTemplates() {
        if (!resolvedTemplatesPath || !fs.existsSync(resolvedTemplatesPath)) return [];
        try {
            const parsed = JSON.parse(fs.readFileSync(resolvedTemplatesPath, 'utf8'));
            const models = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.models) ? parsed.models : []);
            return models.filter(entry => entry && typeof entry === 'object');
        } catch {
            return [];
        }
    }

    async function query() {
        if (typeof queryImpl === 'function') {
            return await queryImpl({ host: cleanHost, groupIds: [...cleanGroupIds] });
        }
        if (fixturePath) {
            try {
                const parsed = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
                if (!parsed || typeof parsed !== 'object') throw new Error('fixture 不是 JSON 对象');
                return parsed;
            } catch (error) {
                throw Object.assign(new Error(`读取企业站离线快照失败：${error.message}`), { status: 400 });
            }
        }
        const db = readDbConfig();
        if (!db || !db.password) {
            throw Object.assign(new Error('未配置企业站 Sub2API 只读数据库凭据（sub2api-db.json）'), { status: 400 });
        }
        const arrayLiteral = `ARRAY[${cleanGroupIds.join(', ')}]::bigint[]`;
        const sql = `SELECT canvas_config.snapshot(${arrayLiteral})::text;`;
        try {
            const { stdout } = await execFileAsync(psqlBin, [
                '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1',
                '-h', db.host,
                '-p', String(db.port),
                '-U', db.user,
                '-d', db.database,
                '-c', sql
            ], {
                timeout: 15000,
                maxBuffer: 4 * 1024 * 1024,
                env: {
                    ...process.env,
                    PGPASSWORD: db.password,
                    PGCONNECT_TIMEOUT: '5'
                }
            });
            const text = String(stdout || '').trim();
            if (!text) throw new Error('数据库返回空快照');
            const parsed = JSON.parse(text);
            if (!parsed || typeof parsed !== 'object') throw new Error('数据库快照格式无效');
            return parsed;
        } catch (error) {
            const detail = redactSecret(error?.stderr || error?.message || 'psql 执行失败', db.password);
            throw Object.assign(new Error(`读取企业站 Sub2API 数据库失败：${detail}`), { status: 502 });
        }
    }

    function toProbeResult(snapshot) {
        const groups = Array.isArray(snapshot?.groups) ? snapshot.groups : [];
        const activeGroups = groups.filter(g => !g?.status || g.status === 'active');
        const groupNames = activeGroups.map(g => String(g?.name || '').trim()).filter(Boolean);

        const channels = Array.isArray(snapshot?.channels) ? snapshot.channels : [];
        const activeChannelIds = new Set(
            channels.filter(c => !c?.status || c.status === 'active').map(c => c.id)
        );
        const filterByChannel = channels.length > 0;

        const pricingMap = new Map();
        for (const row of Array.isArray(snapshot?.pricing) ? snapshot.pricing : []) {
            if (!row || typeof row !== 'object') continue;
            if (filterByChannel && row.channelId !== undefined && !activeChannelIds.has(row.channelId)) continue;
            const billingMode = String(row.billingMode || '').toLowerCase();
            const endpointTypes = billingMode === 'video' ? ['video'] : (billingMode === 'image' ? ['image'] : []);
            const intervals = Array.isArray(row.intervals) ? row.intervals : [];
            const tierLabels = intervals
                .map(item => String(item?.tier || '').trim())
                .filter(Boolean);
            const rawAmount = row.perRequestPrice ?? intervals[0]?.price;
            const amount = Number(rawAmount);
            const pricing = Number.isFinite(amount) && amount > 0
                ? { status: 'known', amount, currency: cleanCurrency, unit: 'request' }
                : null;
            for (const rawModel of Array.isArray(row.models) ? row.models : []) {
                const modelId = String(rawModel || '').trim();
                if (!modelId) continue;
                const prev = pricingMap.get(modelId);
                pricingMap.set(modelId, {
                    endpointTypes: endpointTypes.length ? endpointTypes : (prev?.endpointTypes || []),
                    tierLabels: tierLabels.length ? [...new Set([...(prev?.tierLabels || []), ...tierLabels])] : (prev?.tierLabels || []),
                    pricing: pricing || prev?.pricing || null
                });
            }
        }

        const warnings = [];
        const allModelIds = new Set();
        const accounts = Array.isArray(snapshot?.accounts) ? snapshot.accounts : [];
        for (const account of accounts) {
            if (!account || account.status !== 'active' || account.schedulable === false) continue;
            const mapping = account.modelMapping && typeof account.modelMapping === 'object' && !Array.isArray(account.modelMapping)
                ? account.modelMapping
                : {};
            const keys = Object.keys(mapping).map(k => String(k).trim()).filter(Boolean);
            if (!keys.length) {
                warnings.push(`账号 ${account.name || account.id} 的 modelMapping 为空`);
            }
            for (const key of keys) allModelIds.add(key);
        }
        for (const modelId of pricingMap.keys()) allModelIds.add(modelId);

        const descriptionMap = new Map();
        const addDescriptions = obj => {
            if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
            for (const [key, val] of Object.entries(obj)) {
                const cleanKey = String(key || '').trim().toLowerCase();
                const cleanVal = typeof val === 'string' ? val.trim() : '';
                if (cleanKey && cleanVal) descriptionMap.set(cleanKey, cleanVal);
            }
        };
        addDescriptions(snapshot?.descriptions);
        for (const ch of channels) {
            if (!ch?.status || ch.status === 'active') addDescriptions(ch?.modelDescriptions);
        }

        const protocolSet = new Set();
        const models = [];
        for (const modelId of [...allModelIds].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
            const meta = pricingMap.get(modelId);
            const endpointTypes = meta?.endpointTypes || [];
            const kind = inferModelKind(modelId, endpointTypes);
            const protocol = inferModelProtocol(modelId, kind, endpointTypes, [], 'bearer');
            const description = descriptionMap.get(modelId.toLowerCase()) || '';
            protocolSet.add(protocol);
            models.push({
                modelId,
                kind,
                protocol,
                authMode: 'bearer',
                supportedEndpointTypes: endpointTypes,
                groups: groupNames,
                inKeyScope: true,
                description,
                tierLabels: meta?.tierLabels || [],
                pricing: meta?.pricing || null
            });
        }

        return {
            ok: true,
            adapterType: 'sub2api',
            siteTitle: cleanSiteName,
            origin: `https://${cleanHost}`,
            originRoot: `https://${cleanHost}`,
            host: cleanHost,
            apiBasePath: '/v1',
            authMode: 'bearer',
            protocols: [...protocolSet],
            keyVerified: false,
            keyModelIds: null,
            warnings,
            probedAt: new Date(now()).toISOString(),
            models
        };
    }

    async function sync({ store, validator, actor = 'admin' } = {}) {
        if (!store || !validator) throw new Error('store and validator are required');
        if (validator.mode && validator.mode !== 'schema' && process.env.ALLOW_DEGRADED_VALIDATOR !== '1') {
            throw Object.assign(new Error('当前处于降级校验模式，拒绝发布；请安装 ajv 或设置 ALLOW_DEGRADED_VALIDATOR=1'), { status: 400 });
        }
        const before = store.current('stable');
        if (!before) throw Object.assign(new Error('当前没有现行 CONFIG，无法同步'), { status: 400 });

        try {
            const snapshot = await query();
            const probe = toProbeResult(snapshot);
            const templates = readTemplates();
            const plan = buildSiteSyncPlan(before.config, probe, {
                siteId: `enterprise-${slugifyHost(cleanHost)}`,
                siteName: cleanSiteName,
                templates,
                enableUnmatchedMedia: false
            });

            const probedByModel = new Map(probe.models.map(item => [item.modelId, item]));
            const autoMatchedModels = new Set();
            for (const entry of plan.nextConfig.models) {
                if (entry.kind !== 'video' || !Array.isArray(entry.catalog?.hosts) || !entry.catalog.hosts.includes(cleanHost)) continue;
                const modelId = entry.catalog.model;
                const discoveredModel = probedByModel.get(modelId);
                if (!discoveredModel) continue;
                const lowerId = String(modelId || '').toLowerCase();
                const shouldApplySpec = Boolean(discoveredModel.description)
                    || (cleanHost === 'vids.ravenhash.org' && Object.hasOwn(BUILTIN_ENTERPRISE_VIDEO_SPECS, lowerId))
                    || (lowerId !== 'seedance-2.5' && Object.hasOwn(BUILTIN_ENTERPRISE_VIDEO_SPECS, lowerId));
                if (!shouldApplySpec) continue;
                const spec = parseVideoSpecFromDescription(modelId, discoveredModel.description, discoveredModel.tierLabels);
                if (spec && applyParsedVideoSpec(entry, spec)) {
                    autoMatchedModels.add(modelId);
                    const planItem = plan.items.find(i => i.modelId === modelId);
                    if (planItem && !planItem.templateMatched) {
                        planItem.templateMatched = true;
                        planItem.enabled = true;
                        entry.catalog.enabled = true;
                        if (plan.summary.unmatchedMedia > 0) plan.summary.unmatchedMedia -= 1;
                    }
                }
            }

            const missingSet = new Set(plan.summary.missingFromUpstream || []);
            if (missingSet.size) {
                for (const entry of plan.nextConfig.models) {
                    if (Array.isArray(entry.catalog?.hosts)
                        && entry.catalog.hosts.includes(cleanHost)
                        && missingSet.has(entry.catalog.model)) {
                        entry.catalog.enabled = false;
                    }
                }
            }

            const hasEnterpriseVideos = plan.nextConfig.models.some(
                entry => entry.kind === 'video' && Array.isArray(entry.catalog?.hosts) && entry.catalog.hosts.includes(cleanHost)
            );
            if (hasEnterpriseVideos) {
                const videoGroupId = `enterprise-${slugifyHost(cleanHost)}-video`.slice(0, 100);
                const videoGroupLabel = `${cleanSiteName} 视频模型`.slice(0, 100);
                plan.nextConfig.catalogGroups = Array.isArray(plan.nextConfig.catalogGroups)
                    ? plan.nextConfig.catalogGroups
                    : [];
                if (!plan.nextConfig.catalogGroups.some(group => group.id === videoGroupId && group.kind === 'video')) {
                    plan.nextConfig.catalogGroups.push({
                        id: videoGroupId,
                        kind: 'video',
                        label: videoGroupLabel,
                        scope: 'catalog',
                        order: 0
                    });
                }
                let orderIdx = plan.nextConfig.models.reduce((max, entry) => (
                    entry.kind === 'video' && entry.presentation?.routeGroup === videoGroupId
                        ? Math.max(max, Number.isFinite(Number(entry.presentation.routeOrder)) ? Number(entry.presentation.routeOrder) + 1 : 0)
                        : max
                ), 0);
                for (const entry of plan.nextConfig.models) {
                    if (entry.kind !== 'video' || !Array.isArray(entry.catalog?.hosts) || !entry.catalog.hosts.includes(cleanHost)) continue;
                    if (entry.catalog?.enabled === false || entry.presentation?.routeGroup !== undefined) continue;
                    entry.presentation = {
                        ...entry.presentation,
                        visible: true,
                        routeGroup: videoGroupId,
                        routeGroupLabel: videoGroupLabel,
                        routeLabel: String(entry.presentation?.routeLabel || entry.label || entry.catalog.model).slice(0, 80),
                        routeGroupScope: 'catalog',
                        routeGroupAlways: true,
                        routeGroupOrder: 0,
                        routeOrder: orderIdx++
                    };
                }
            }

            const validation = validator.validate(plan.nextConfig);
            if (!validation.ok) {
                throw Object.assign(
                    new Error(`同步后的配置未通过 Schema 校验：${validation.errors.slice(0, 5).join('；')}`),
                    { status: 400 }
                );
            }
            if (store.current('stable')?.name !== before.name) {
                throw Object.assign(new Error('同步期间 CONFIG 已被其他操作更新，请重试'), { status: 409 });
            }

            const unmatched = plan.items
                .filter(item => item.kind !== 'text' && item.status === 'added' && !item.templateMatched)
                .map(item => item.modelId);
            const syncAt = new Date(now()).toISOString();

            const unchanged = JSON.stringify(stripVolatile(plan.nextConfig)) === JSON.stringify(stripVolatile(before.config));
            if (unchanged) {
                const items = plan.items.map(item => (item.status === 'updated' ? { ...item, status: 'unchanged' } : item));
                const summary = {
                    ...plan.summary,
                    unchanged: plan.summary.unchanged + plan.summary.updated,
                    updated: 0
                };
                const statePayload = {
                    lastSyncAt: syncAt,
                    lastError: null,
                    saved: {
                        name: before.name,
                        revision: before.config?.revision ?? 0,
                        modelCount: Array.isArray(before.config?.models) ? before.config.models.length : 0
                    },
                    summary,
                    items,
                    unmatched
                };
                writeJsonAtomic(statePath, statePayload);
                return { changed: false, ...statePayload, warnings: probe.warnings };
            }

            const note = `企业站同步 ${cleanSiteName}（+${plan.summary.added}/~${plan.summary.updated}/-${plan.summary.missingFromUpstream.length}）`.slice(0, 200);
            const saved = store.save(plan.nextConfig, { actor, note, channel: 'stable' });
            const statePayload = {
                lastSyncAt: syncAt,
                lastError: null,
                saved: {
                    name: saved.name,
                    revision: saved.revision,
                    modelCount: plan.nextConfig.models.length
                },
                summary: plan.summary,
                items: plan.items,
                unmatched
            };
            writeJsonAtomic(statePath, statePayload);
            return { changed: true, ...statePayload, warnings: probe.warnings };
        } catch (error) {
            const db = readDbConfig();
            const safeMsg = redactSecret(error?.message || '企业站同步失败', db?.password);
            const prev = readState();
            try {
                writeJsonAtomic(statePath, {
                    ...prev,
                    lastSyncAt: prev.lastSyncAt || null,
                    lastError: safeMsg
                });
            } catch { /* ignore secondary state write failure */ }
            const status = [400, 409, 502].includes(error?.status) ? error.status : 500;
            throw Object.assign(new Error(safeMsg), { status });
        }
    }

    function view() {
        const state = readState();
        const db = readDbConfig();
        return {
            lastSyncAt: state.lastSyncAt || null,
            lastError: state.lastError || null,
            saved: state.saved || null,
            summary: state.summary || null,
            items: Array.isArray(state.items) ? state.items : [],
            unmatched: Array.isArray(state.unmatched) ? state.unmatched : [],
            host: cleanHost,
            groupIds: [...cleanGroupIds],
            siteName: cleanSiteName,
            currency: cleanCurrency,
            fixture: Boolean(fixturePath),
            db: db
                ? { host: db.host, port: db.port, database: db.database, user: db.user, hasPassword: Boolean(db.password) }
                : { host: '', port: 5432, database: 'sub2api', user: 'canvas_config_ro', hasPassword: false }
        };
    }

    return { query, toProbeResult, sync, view };
}
