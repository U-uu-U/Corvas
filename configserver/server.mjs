// artconfig.ravenhash.org 的模型能力 CONFIG 服务。
//
//   GET  /config                公开只读：返回现行 CONFIG（客户端就是拉这个地址）
//   GET  /health                健康检查
//   GET  /                      落地页：现行版本摘要 + 入口
//   GET  /admin                 管理面板（需登录）
//   GET  /admin/login           登录页
//   POST /admin/login           校验密码 → 种会话 cookie
//   POST /admin/logout
//   POST /admin/save            校验并保存为新版本（文件名带时间戳），可同时切换现行
//   POST /admin/apply           一键把某个旧版本切回现行（只改指针，不动文件）
//   POST /admin/delete          删除非现行版本
//   POST /admin/validate        只校验不保存（编辑器里的 AJAX）
//   GET  /admin/download?name=  下载某个版本原始 JSON
//
// 设计取舍：
//   · 零框架、零构建：只用 node:http + 原生模块，拷到服务器 `node server.mjs` 就能跑；
//     唯一可选依赖是 ajv（用于跑客户端那份 JSON Schema，装了才有完整校验）。
//   · 默认只监听 127.0.0.1：TLS 与域名交给前面的 nginx/caddy 反代，进程本身不直接暴露。
//   · 管理写操作需要「会话 cookie + CSRF token + Origin 同源」；客户报错单独限流且只返回回执。
//   · /config 带 ETag：客户端暂时不发 If-None-Match，但 CDN/反代可以据此省流量。
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { createConfigStore, normalizeConfigChannel } from './lib/store.mjs';
import { createValidator } from './lib/validate.mjs';
import { createAuth, hashPassword, parseCookies, serializeCookie, SESSION_COOKIE, AUTH_LIMITS } from './lib/auth.mjs';
import { adminPage, loginPage, landingPage, escapeHtml } from './lib/pages.mjs';
import { createAdminBalances } from './lib/admin-balances.mjs';
import { projectAdminModelCosts } from './lib/admin-model-costs.mjs';
import { withCatalogSalePrices } from './lib/catalog-sale-prices.mjs';
import { projectCatalogForClient } from './lib/catalog-client-projection.mjs';
import { createNewApiIntegration } from './lib/newapi-integration.mjs';
import { createCatalogGenerationHealth, withCatalogGenerationHealth } from './lib/catalog-generation-health.mjs';
import { createAdminRequestDiagnostics } from './lib/admin-request-diagnostics.mjs';
import { createCustomerErrorReports } from './lib/customer-error-reports.mjs';
import { createErrorAnalysis } from './lib/error-analysis.mjs';
import { createSiteSources } from './lib/site-sources.mjs';
import { createEnterpriseSource } from './lib/enterprise-source.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY_BYTES = 1024 * 1024;
const DEFAULT_PORT = 8087;
const EDITOR_ASSETS = new Map(['admin-editor.mjs', 'admin-editor-model.mjs', 'admin-catalog-model.mjs', 'admin-catalog-view.mjs', 'admin-balances-client.mjs', 'admin-request-diagnostics-client.mjs', 'customer-error-reports-client.mjs', 'admin-site-sources-client.mjs', 'admin-enterprise-client.mjs']
    .map(name => [`/admin/assets/${name}`, path.join(HERE, 'lib', name)]));
EDITOR_ASSETS.set('/admin/assets/error-analysis-client.mjs', path.join(HERE, 'lib/error-analysis-client.mjs'));
EDITOR_ASSETS.set('/admin/assets/flow-icons.svg', path.join(HERE, 'assets', 'flow-icons.svg'));

function normalizeBasePath(value) {
    const clean = String(value || '').trim().replace(/\/+$/, '');
    if (clean && !/^\/[a-z0-9-]+$/.test(clean)) {
        throw new Error(`CONFIG_BASE_PATH 必须为空或匹配 ^/[a-z0-9-]+$（当前为 ${JSON.stringify(clean)}）`);
    }
    return clean;
}

function stripBasePath(pathname, basePath) {
    const clean = String(pathname || '').replace(/\/+$/, '') || '/';
    if (!basePath) return clean;
    if (clean === basePath) return '/';
    if (clean.startsWith(`${basePath}/`)) return clean.slice(basePath.length) || '/';
    return clean;
}

function parseGroupIds(value) {
    const items = Array.isArray(value) ? value : String(value || '').split(',');
    const ids = [];
    for (const raw of items) {
        const trimmed = String(raw ?? '').trim();
        if (!trimmed) continue;
        const num = Number(trimmed);
        if (!Number.isInteger(num) || num <= 0) {
            throw new Error(`CONFIG_SUB2API_GROUP_IDS 包含无效分组 ID：${trimmed}`);
        }
        if (!ids.includes(num)) ids.push(num);
    }
    return ids;
}

export function resolveServerConfig(env = process.env) {
    const dataDir = path.resolve(env.CONFIG_DATA_DIR || path.join(HERE, 'data'));
    return {
        host: env.CONFIG_HOST || '127.0.0.1',
        port: Number(env.CONFIG_PORT || DEFAULT_PORT),
        dataDir,
        seedPath: env.CONFIG_SEED_PATH || path.join(HERE, 'seed', 'model-config.default.json'),
        schemaPath: env.CONFIG_SCHEMA_PATH || path.join(HERE, 'schema', 'model-config.schema.json'),
        basePath: normalizeBasePath(env.CONFIG_BASE_PATH),
        mode: env.CONFIG_MODE === 'enterprise' ? 'enterprise' : 'personal',
        sub2apiHost: String(env.CONFIG_SUB2API_HOST || '').trim().toLowerCase(),
        sub2apiGroupIds: parseGroupIds(env.CONFIG_SUB2API_GROUP_IDS || ''),
        sub2apiSiteName: String(env.CONFIG_SUB2API_SITE_NAME || '企业站').trim() || '企业站',
        sub2apiCurrency: String(env.CONFIG_SUB2API_CURRENCY || 'CNY').trim().toUpperCase(),
        sub2apiSyncIntervalMs: Math.max(0, Number(env.CONFIG_SUB2API_SYNC_INTERVAL_MS || 0) || 0),
        sub2apiDbFile: env.CONFIG_SUB2API_DB_FILE || path.join(dataDir, 'sub2api-db.json'),
        templatesPath: env.CONFIG_TEMPLATES_PATH || path.join(dataDir, 'enterprise-templates.json'),
        sub2apiFixture: env.CONFIG_SUB2API_FIXTURE || '',
        adminPassword: env.CONFIG_ADMIN_PASSWORD || '',
        adminPasswordHash: env.CONFIG_ADMIN_PASSWORD_HASH || '',
        publicOrigin: (env.CONFIG_PUBLIC_ORIGIN || '').replace(/\/+$/, ''),
        trustedOrigin: env.CONFIG_TRUSTED_ORIGIN || '',
        tlsCert: env.CONFIG_TLS_CERT || '',
        tlsKey: env.CONFIG_TLS_KEY || '',
        cookieSecure: env.CONFIG_COOKIE_SECURE === '1',
        readAdminFile: () => {
            try {
                return JSON.parse(fs.readFileSync(path.join(dataDir, 'admin.json'), 'utf8'));
            } catch (_) {
                return null;
            }
        }
    };
}

// 密码优先级：环境变量明文 > 环境变量哈希 > data/admin.json
export function resolvePasswordRecord(config, env = process.env) {
    if (config.adminPassword) return hashPassword(config.adminPassword);
    if (config.adminPasswordHash) {
        try {
            const record = JSON.parse(config.adminPasswordHash);
            if (record?.hash && record?.salt) return record;
            throw new Error('缺少 hash/salt');
        } catch (error) {
            throw new Error(`CONFIG_ADMIN_PASSWORD_HASH 不是合法的哈希 JSON：${error.message}（可用 node server.mjs --hash-password 生成）`);
        }
    }
    const file = config.readAdminFile?.();
    if (file?.hash && file?.salt) return file;
    return null;
}

function json(res, status, payload, extraHeaders = {}) {
    const body = `${JSON.stringify(payload)}\n`;
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(body),
        ...extraHeaders
    });
    res.end(body);
}

function html(res, status, body, extraHeaders = {}) {
    res.writeHead(status, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': Buffer.byteLength(body),
        'referrer-policy': 'same-origin',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        ...extraHeaders
    });
    res.end(body);
}

function redirect(res, location, extraHeaders = {}) {
    res.writeHead(303, { location, ...extraHeaders });
    res.end();
}

function adminLocation(channel, params = {}) {
    normalizeConfigChannel(channel);
    const query = new URLSearchParams(params);
    return `/admin${query.size ? `?${query}` : ''}`;
}

function requestChannel(value, res) {
    try { return normalizeConfigChannel(value ?? 'stable'); }
    catch (error) {
        json(res, 400, { success: false, error: error.message });
        return null;
    }
}

function clientIp(req) {
    return reportClientIp(req);
}

async function readBody(req) {
    const lengthHeader = Number(req.headers['content-length']);
    if (Number.isFinite(lengthHeader) && lengthHeader > MAX_BODY_BYTES) {
        throw Object.assign(new Error(`请求体超过 ${Math.round(MAX_BODY_BYTES / 1024)}KB`), { status: 413 });
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
            throw Object.assign(new Error(`请求体超过 ${Math.round(MAX_BODY_BYTES / 1024)}KB`), { status: 413 });
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
}

function parseForm(text) {
    const params = new URLSearchParams(text);
    const result = {};
    for (const [key, value] of params) result[key] = value;
    return result;
}

function sameOrigin(req, config) {
    const origin = req.headers.origin;
    if (!origin) return true; // 同源表单/curl 不带 Origin，交给 cookie + CSRF 判定
    try {
        const parsed = new URL(origin);
        const allowedHosts = new Set([req.headers.host, config.trustedOrigin && new URL(config.trustedOrigin).host,
        config.publicOrigin && new URL(config.publicOrigin).host].filter(Boolean));
        return allowedHosts.has(parsed.host) && ['http:', 'https:'].includes(parsed.protocol);
    } catch (_) {
        return false;
    }
}

function reportClientIp(req) {
    const peer = req.socket?.remoteAddress || 'unknown';
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)) return peer;
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').at(-1)?.trim();
    return isIP(forwarded || '') ? forwarded : peer;
}

function readReportBody(req) {
    const maximum = 2 * 1024 * 1024;
    const tooLarge = () => Object.assign(new Error('错误提交不能超过 2 MiB'), { status: 413 });
    if (Number(req.headers['content-length']) > maximum) {
        req.resume();
        return Promise.reject(tooLarge());
    }
    return new Promise((resolve, reject) => {
        const chunks = [];
        let bytes = 0;
        let failed = false;
        req.on('data', chunk => {
            if (failed) return;
            bytes += chunk.length;
            if (bytes > maximum) {
                failed = true;
                chunks.length = 0;
                reject(tooLarge());
            } else chunks.push(chunk);
        });
        req.once('end', () => { if (!failed) resolve(Buffer.concat(chunks).toString('utf8')); });
        req.once('error', () => reject(Object.assign(new Error('错误提交传输中断'), { status: 400 })));
        req.once('aborted', () => reject(Object.assign(new Error('错误提交传输中断'), { status: 400 })));
    });
}

function projectAdminModelPrices(value) {
    const object = item => item !== null && typeof item === 'object' && !Array.isArray(item);
    const text = item => typeof item === 'string';
    const nonemptyText = item => text(item) && item.trim().length > 0;
    const timestamp = item => nonemptyText(item) && Number.isFinite(Date.parse(item));
    const currencyCode = item => text(item) && /^[A-Z]{3}$/.test(item);
    const fail = () => { throw new Error('Invalid model price catalog'); };
    if (!object(value) || !timestamp(value.checkedAt) || !Array.isArray(value.sites)) fail();
    const hosts = new Set();
    const sites = value.sites.map(site => {
        if (!object(site) || !['art.ravenhash.org', 'ai.ravenhash.org', 'cart.ravenhash.org'].includes(site.host)
            || hosts.has(site.host) || !nonemptyText(site.label) || !timestamp(site.checkedAt)
            || !currencyCode(site.currency) || !Number.isFinite(site.exchangeToCny) || site.exchangeToCny <= 0
            || !Array.isArray(site.models)) fail();
        hosts.add(site.host);
        const modelNames = new Set();
        const models = site.models.map(model => {
            if (!object(model) || !nonemptyText(model.model) || modelNames.has(model.model)
                || !nonemptyText(model.status) || typeof model.active !== 'boolean'
                || !currencyCode(model.currency) || !Array.isArray(model.prices)
                || (model.reason !== undefined && !text(model.reason))
                || (model.ids !== undefined && (!Array.isArray(model.ids) || !model.ids.every(nonemptyText)))) fail();
            modelNames.add(model.model);
            const prices = model.prices.map(price => {
                if (!object(price) || !text(price.label) || !nonemptyText(price.unit)
                    || !Number.isFinite(price.amount) || price.amount < 0) fail();
                return { label: price.label, amount: price.amount, unit: price.unit };
            });
            return {
                model: model.model, status: model.status, active: model.active, currency: model.currency,
                prices, reason: model.reason, ...(model.ids === undefined ? {} : { ids: model.ids })
            };
        });
        return {
            host: site.host, label: site.label, checkedAt: site.checkedAt, currency: site.currency,
            exchangeToCny: site.exchangeToCny, models
        };
    });
    return { checkedAt: value.checkedAt, sites: sites.filter(site => site.host !== 'cart.ravenhash.org') };
}

/**
 * 启动服务。返回 { port, url, close(), store, validator }，便于测试里直接拿到端口。
 */
export async function createConfigServer(options = {}) {
    const env = options.env || process.env;
    const config = { ...resolveServerConfig(env), ...options };
    config.mode = config.mode === 'enterprise' ? 'enterprise' : 'personal';
    config.sub2apiGroupIds = parseGroupIds(config.sub2apiGroupIds);
    const isEnterprise = config.mode === 'enterprise';
    const basePath = normalizeBasePath(config.basePath);
    config.basePath = basePath;
    const withBase = p => (basePath && p.startsWith('/') ? `${basePath}${p}` : p);
    const sessionCookieName = basePath
        ? `${SESSION_COOKIE}_${basePath.slice(1).replace(/[^a-z0-9]+/gi, '_')}`
        : SESSION_COOKIE;
    const logger = options.logger || console;
    const newApi = options.newApi || createNewApiIntegration({ dataDir: config.dataDir });
    const requestDiagnostics = options.requestDiagnostics || createAdminRequestDiagnostics({ dataDir: config.dataDir, newApi });
    const passwordRecord = options.passwordRecord || resolvePasswordRecord(config, env);
    if (!passwordRecord) {
        throw new Error('未配置管理密码：请设置 CONFIG_ADMIN_PASSWORD，或运行 `node server.mjs --hash-password` 后把结果写入 <data>/admin.json');
    }
    if (isEnterprise && !options.enterpriseSource) {
        if (!config.sub2apiHost) throw new Error('企业模式必须配置 CONFIG_SUB2API_HOST');
        if (!config.sub2apiGroupIds.length) throw new Error('企业模式必须配置 CONFIG_SUB2API_GROUP_IDS');
    }

    const store = options.store || createConfigStore({
        dataDir: config.dataDir,
        seedPath: config.seedPath,
        logger
    });
    store.ensureSeed();
    const validator = options.validator || await createValidator({ schemaPath: config.schemaPath });
    const auth = createAuth({ passwordRecord, logger });
    const balances = options.balances || createAdminBalances({
        dataDir: config.dataDir,
        seedPath: path.join(HERE, 'seed', 'admin-balance-accounts.json')
    });
    const startedAt = Date.now();
    const generationHealth = options.generationHealth || createCatalogGenerationHealth({ dataDir: config.dataDir, newApi });
    const errorAnalysis = options.errorAnalysis || createErrorAnalysis({ dataDir: config.dataDir, requestDiagnostics });
    const siteSources = options.siteSources || createSiteSources({ dataDir: config.dataDir, fetchImpl: options.siteProbeFetch });
    const enterpriseSource = isEnterprise
        ? (options.enterpriseSource || createEnterpriseSource({
            dataDir: config.dataDir,
            host: config.sub2apiHost,
            groupIds: config.sub2apiGroupIds,
            siteName: config.sub2apiSiteName,
            currency: config.sub2apiCurrency,
            dbFile: config.sub2apiDbFile,
            templatesPath: config.templatesPath,
            fixturePath: config.sub2apiFixture || undefined,
            queryImpl: options.enterpriseQuery
        }))
        : null;
    const customerReports = options.customerReports || createCustomerErrorReports({
        dataDir: config.dataDir,
        requestDiagnostics, limits: options.customerReportLimits
    });
    const errorAnalysisHits = new Map();
    const ERROR_ANALYSIS_WINDOW_MS = 60 * 1000;
    const ERROR_ANALYSIS_LIMIT = 60;
    function admitErrorAnalysisLookup(ip) {
        const now = Date.now();
        if (errorAnalysisHits.size > 2000) {
            for (const [key, entry] of errorAnalysisHits) {
                if (now - entry.start >= ERROR_ANALYSIS_WINDOW_MS) errorAnalysisHits.delete(key);
            }
            while (errorAnalysisHits.size >= 2000) {
                const oldest = errorAnalysisHits.keys().next().value;
                if (oldest === undefined) break;
                errorAnalysisHits.delete(oldest);
            }
        }
        const entry = errorAnalysisHits.get(ip);
        if (!entry || now - entry.start >= ERROR_ANALYSIS_WINDOW_MS) {
            errorAnalysisHits.set(ip, { start: now, count: 1 });
            return true;
        }
        if (entry.count >= ERROR_ANALYSIS_LIMIT) return false;
        entry.count += 1;
        return true;
    }

    if (validator.mode !== 'schema') {
        logger.warn(`[configserver] ${validator.note}（建议在 configserver 目录执行 npm install 装上 ajv）`);
    }

    function wantsJson(req) {
        const accept = String(req.headers.accept || '');
        return accept.includes('application/json') && !accept.includes('text/html');
    }

    function currentSession(req) {
        const token = parseCookies(req.headers.cookie).get(sessionCookieName);
        return { token, session: auth.session(token) };
    }

    function requireAdmin(req, res) {
        const { token, session } = currentSession(req);
        if (!session) {
            if (wantsJson(req)) json(res, 401, { success: false, error: '未登录' });
            else redirect(res, withBase('/admin/login'));
            return null;
        }
        return { token, session };
    }

    function requireCsrf(req, res, form) {
        const { session } = currentSession(req);
        const provided = String(form?.csrf || req.headers['x-csrf-token'] || '');
        const expected = String(session?.csrf || '');
        const providedBuf = Buffer.from(provided, 'utf8');
        const expectedBuf = Buffer.from(expected, 'utf8');
        if (!session || !provided || !expected || providedBuf.length !== expectedBuf.length
            || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
            json(res, 403, { success: false, error: 'CSRF 校验失败，请刷新页面后重试' });
            return false;
        }
        return true;
    }

    function handleConfig(req, res, channel = 'stable') {
        const active = store.current(channel);
        if (!active) {
            json(res, 404, { success: false, error: '尚未发布任何 CONFIG 版本' });
            return;
        }
        let prices = null;
        try { prices = readAdminModelPrices(); } catch { /* Unavailable snapshots remain explicitly unknown. */ }
        const projected = withCatalogGenerationHealth(withCatalogSalePrices(active.config, prices), generationHealth.snapshots);
        const published = projectCatalogForClient(projected, new URL(req.url, 'http://localhost').searchParams.get('capabilities') || '');
        const text = `${JSON.stringify(published, null, 2)}\n`;
        const etag = `"${crypto.createHash('sha256').update(text).digest('hex').slice(0, 32)}"`;
        if (req.headers['if-none-match'] === etag) {
            res.writeHead(304, { etag, 'cache-control': 'no-cache' });
            res.end();
            return;
        }
        res.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'content-length': Buffer.byteLength(text),
            'cache-control': 'no-cache',
            etag,
            // /config 是设计上公开的只读接口，放开 CORS 方便浏览器/调试工具直接查看。
            'access-control-allow-origin': '*'
        });
        res.end(text);
    }

    function readAdminModelPrices() {
        const localPath = path.join(config.dataDir, 'admin-model-prices.json');
        const prices = JSON.parse(fs.readFileSync(fs.existsSync(localPath)
            ? localPath : path.join(HERE, 'seed', 'admin-model-prices.json'), 'utf8'));
        if (newApi.state.prices) prices.sites = [...prices.sites.filter(site => site.host !== 'ai.ravenhash.org'), newApi.state.prices];
        return projectAdminModelPrices(prices);
    }

    function renderAdmin(res, { csrf = '', flash = '', error = '', requestedVersion = '', channel = 'stable' } = {}) {
        let editorText = '';
        let editingName = '';
        const current = store.current(channel);
        try {
            if (requestedVersion && requestedVersion !== 'current') {
                const file = store.read(requestedVersion);
                editorText = file.text;
                editingName = file.name;
            } else {
                const active = current;
                if (active) {
                    editorText = active.text;
                    editingName = active.name;
                }
            }
        } catch (readError) {
            error = error || `无法读取版本：${readError.message}`;
        }
        html(res, 200, adminPage({
            versions: store.list(),
            current,
            channel,
            editorText,
            editing: editingName,
            history: store.history(50),
            flash,
            error,
            csrf,
            validatorMode: validator.mode,
            validatorNote: validator.mode === 'schema' ? '' : `${validator.note}：当前只做结构校验，强烈建议安装 ajv。`,
            publicConfigPath: '/config',
            publicOrigin: config.publicOrigin,
            basePath,
            mode: config.mode
        }));
    }

    async function route(req, res) {
        let url;
        try {
            url = new URL(req.url || '/', 'http://localhost');
        } catch {
            return json(res, 400, { success: false, error: '请求地址无效' });
        }
        const pathname = stripBasePath(url.pathname, basePath);
        const method = req.method || 'GET';
        if (method === 'GET' && /^\/error-analysis\/ea_[a-f0-9]{32}$/.test(pathname)) {
            if (!admitErrorAnalysisLookup(reportClientIp(req))) {
                return json(res, 429, { success: false, error: '查询过于频繁，请稍后重试' }, { 'retry-after': '60', 'cache-control': 'no-store' });
            }
            return json(res, 200, errorAnalysis.lookup(pathname.split('/').at(-1)), { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        }
        if (pathname === '/admin/error-analysis' && ['GET', 'POST'].includes(method)) {
            res.setHeader('cache-control', 'no-store');
            if (!requireAdmin(req, res)) return;
            if (method === 'GET') return json(res, 200, { settings: errorAnalysis.viewSettings(), jobs: errorAnalysis.list() });
            if (!sameOrigin(req, config)) return json(res, 403, { error: '来源校验失败' });
            if (!requireCsrf(req, res)) return;
            try {
                const body = JSON.parse(await readBody(req));
                if (body.operation === 'run') { void errorAnalysis.cycle().catch(() => { }); return json(res, 202, { accepted: true }); }
                if (body.operation === 'retry') { errorAnalysis.retry(body.key); void errorAnalysis.cycle().catch(() => { }); return json(res, 202, { accepted: true }); }
                const settings = errorAnalysis.configure(body);
                return json(res, 200, { settings });
            } catch (error) { return json(res, 400, { error: error.status === 400 ? error.message : '分析配置无法保存' }); }
        }

        if (method === 'POST' && pathname === '/error-reports') {
            res.setHeader('cache-control', 'no-store');
            res.setHeader('x-content-type-options', 'nosniff');
            try { customerReports.admit(reportClientIp(req)); }
            catch (error) {
                req.resume();
                if (error.status === 429) res.setHeader('retry-after', '3600');
                return json(res, error.status === 429 ? 429 : 503,
                    { success: false, error: error.status === 429 ? '提交过于频繁，请稍后重试' : '错误提交暂时无法保存，请稍后重试' });
            }
            if (!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?\s*$/i.test(String(req.headers['content-type'] || ''))
                || (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')) {
                req.resume();
                return json(res, 415, { success: false, error: '请使用 application/json 提交错误' });
            }
            try {
                const input = JSON.parse(await readReportBody(req));
                return json(res, 200, customerReports.submit(input, reportClientIp(req), { rateChecked: true }));
            } catch (error) {
                const status = [400, 413, 429, 503].includes(error.status) ? error.status : error instanceof SyntaxError ? 400 : 500;
                if (status === 429) res.setHeader('retry-after', '3600');
                const message = status === 500 ? '错误提交暂时无法保存，请稍后重试'
                    : error instanceof SyntaxError ? '错误提交 JSON 格式无效' : error.message;
                return json(res, status, { success: false, error: message });
            }
        }

        const reportRoute = pathname.match(/^\/admin\/error-reports(?:\/(er_[a-f0-9]{32})(?:\/(status|refresh))?)?$/);
        if (reportRoute && ['GET', 'POST'].includes(method)) {
            res.setHeader('cache-control', 'no-store');
            if (!requireAdmin(req, res)) return;
            const [, id, operation] = reportRoute;
            try {
                if (method === 'GET' && !operation) {
                    const data = id ? customerReports.get(id) : customerReports.list({
                        status: url.searchParams.get('status') || '',
                        q: url.searchParams.get('q') || '', offset: url.searchParams.get('offset') || 0
                    });
                    if (id && url.searchParams.get('download') === '1') {
                        res.setHeader('content-disposition', `attachment; filename="${id}.json"`);
                    }
                    return json(res, 200, data);
                }
                if (method !== 'POST' || !id || !operation) return json(res, 405, { error: '请求方法无效' });
                if (!sameOrigin(req, config)) return json(res, 403, { error: 'Origin 校验失败' });
                if (!requireCsrf(req, res)) return;
                if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
                    return json(res, 415, { error: '请使用 application/json' });
                }
                const body = JSON.parse(await readBody(req));
                const data = operation === 'status' ? customerReports.setStatus(id, body) : await customerReports.refresh(id);
                return json(res, 200, data);
            } catch (error) {
                return json(res, [400, 404, 503].includes(error.status) ? error.status : error instanceof SyntaxError ? 400 : 500,
                    { error: error.status ? error.message : '错误提交操作失败，请稍后重试' });
            }
        }

        if (method === 'GET' && EDITOR_ASSETS.has(pathname)) {
            if (!requireAdmin(req, res)) return;
            const body = fs.readFileSync(EDITOR_ASSETS.get(pathname));
            res.writeHead(200, {
                'content-type': pathname.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript; charset=utf-8', 'content-length': body.length,
                'cache-control': 'no-cache', 'x-content-type-options': 'nosniff'
            });
            return res.end(body);
        }

        if (method === 'GET' && pathname === '/admin/request-diagnostics') {
            res.setHeader('cache-control', 'no-store');
            if (!requireAdmin(req, res)) return;
            const result = await requestDiagnostics.get(url.searchParams.get('site'), url.searchParams.get('requestId'), { review: url.searchParams.get('review') === '1' });
            return json(res, result.status, result.body);
        }

        if (method === 'GET' && pathname === '/admin/model-sources') {
            if (!requireAdmin(req, res)) return;
            const localPath = path.join(config.dataDir, 'admin-model-sources.json');
            try {
                const sources = JSON.parse(fs.readFileSync(fs.existsSync(localPath)
                    ? localPath : path.join(HERE, 'seed', 'admin-model-sources.json'), 'utf8'));
                if (!Array.isArray(sources.entries)) throw new Error('Invalid source catalog');
                const entries = sources.entries.map(({ ids, models, hosts, name, url }) => ({ ids, models, hosts, name, url }));
                return json(res, 200, { entries }, { 'cache-control': 'no-store' });
            } catch {
                return json(res, 500, { error: '无法读取上游来源资料' }, { 'cache-control': 'no-store' });
            }
        }

        if (method === 'GET' && pathname === '/admin/model-prices') {
            res.setHeader('cache-control', 'no-store');
            if (!requireAdmin(req, res)) return;
            try {
                return json(res, 200, readAdminModelPrices());
            } catch {
                return json(res, 500, { error: '无法读取中转站价格资料' });
            }
        }

        if (method === 'GET' && pathname === '/admin/model-costs') {
            res.setHeader('cache-control', 'no-store');
            if (!requireAdmin(req, res)) return;
            const localPath = path.join(config.dataDir, 'admin-model-costs.json');
            try {
                const costs = JSON.parse(fs.readFileSync(fs.existsSync(localPath)
                    ? localPath : path.join(HERE, 'seed', 'admin-model-costs.json'), 'utf8'));
                return json(res, 200, projectAdminModelCosts(costs));
            } catch { return json(res, 500, { error: '无法读取上游成本资料' }); }
        }

        if (pathname === '/admin/site-sources' && method === 'GET') {
            res.setHeader('cache-control', 'no-store');
            if (!requireAdmin(req, res)) return;
            return json(res, 200, { sites: siteSources.list() });
        }
        if (method === 'POST' && ['/admin/site-sources', '/admin/site-sources/probe', '/admin/site-sources/sync'].includes(pathname)) {
            res.setHeader('cache-control', 'no-store');
            const guard = requireAdmin(req, res);
            if (!guard) return;
            if (!sameOrigin(req, config)) return json(res, 403, { error: 'Origin 校验失败' });
            if (!requireCsrf(req, res)) return;
            if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
                return json(res, 415, { error: '请使用 application/json' });
            }
            try {
                const body = JSON.parse(await readBody(req));
                if (pathname === '/admin/site-sources') {
                    const data = body?.action === 'remove'
                        ? siteSources.remove(body.id)
                        : { site: siteSources.save(body) };
                    return json(res, 200, data);
                }
                if (pathname === '/admin/site-sources/probe') {
                    const currentConfig = store.current('stable')?.config || { schemaVersion: 1, models: [] };
                    return json(res, 200, await siteSources.probe(body, currentConfig));
                }
                if (isEnterprise) {
                    return json(res, 400, { success: false, error: '企业 CONFIG 只能从企业站 Sub2API 同步' });
                }
                return json(res, 200, await siteSources.sync(body, { store, validator, actor: `admin@${clientIp(req)}` }));
            } catch (error) {
                const status = [400, 404, 409].includes(error?.status) || error?.code === 'PRIVATE_SITE_URL' || error?.code === 'INVALID_SITE_URL' ? (error.status || 400) : 400;
                return json(res, status, { success: false, error: error?.message || '站点源操作失败' });
            }
        }

        if (pathname === '/admin/enterprise-source' && method === 'GET') {
            if (!enterpriseSource) return json(res, 404, { error: 'Not Found' });
            res.setHeader('cache-control', 'no-store');
            if (!requireAdmin(req, res)) return;
            return json(res, 200, enterpriseSource.view());
        }
        if (pathname === '/admin/enterprise-source/sync' && method === 'POST') {
            if (!enterpriseSource) return json(res, 404, { error: 'Not Found' });
            res.setHeader('cache-control', 'no-store');
            const guard = requireAdmin(req, res);
            if (!guard) return;
            if (!sameOrigin(req, config)) return json(res, 403, { error: 'Origin 校验失败' });
            if (!requireCsrf(req, res)) return;
            if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
                return json(res, 415, { error: '请使用 application/json' });
            }
            try {
                await readBody(req);
                const result = await enterpriseSource.sync({ store, validator, actor: `admin@${clientIp(req)}` });
                return json(res, 200, result);
            } catch (error) {
                const status = [400, 409, 502].includes(error?.status) ? error.status : 500;
                return json(res, status, { success: false, error: error?.message || '企业站同步失败' });
            }
        }

        if (pathname === '/admin/balances' && method === 'GET') {
            if (!requireAdmin(req, res)) return;
            try { return json(res, 200, await balances.list(), { 'cache-control': 'no-store' }); }
            catch { return json(res, 500, { error: '余额服务暂时无法访问' }, { 'cache-control': 'no-store' }); }
        }
        if (method === 'POST' && ['/admin/balances/refresh', '/admin/balances/threshold'].includes(pathname)) {
            if (!requireAdmin(req, res)) return;
            if (!sameOrigin(req, config)) return json(res, 403, { error: 'Origin 校验失败' });
            if (!requireCsrf(req, res)) return;
            try {
                const body = JSON.parse(await readBody(req));
                const result = pathname.endsWith('/threshold') ? balances.setThreshold(body.id, body.threshold) : await balances.list({ force: true });
                return json(res, 200, result, { 'cache-control': 'no-store' });
            } catch { return json(res, 400, { error: '余额操作未完成，请检查输入或稍后重试' }, { 'cache-control': 'no-store' }); }
        }

        if (method === 'GET' && pathname === '/config') return handleConfig(req, res);
        if (method === 'GET' && pathname === '/config/preview') return handleConfig(req, res, 'preview');
        if (method === 'GET' && pathname === '/health') {
            return json(res, 200, {
                ok: true,
                current: store.current()?.name || null,
                preview: store.current('preview')?.name || null,
                versions: store.list().length,
                validator: validator.mode,
                uptimeSeconds: Math.round((Date.now() - startedAt) / 1000)
            });
        }
        if (method === 'GET' && pathname === '/') {
            return html(res, 200, landingPage({ current: store.current(), publicConfigPath: '/config', adminPath: withBase('/admin'), basePath }));
        }
        if (method === 'GET' && pathname === '/admin/login') {
            const code = url.searchParams.get('error');
            const message = code === '2' ? '尝试过于频繁，请稍后再试' : (code === '1' ? '账号或密码不正确' : '');
            return html(res, 200, loginPage({ error: message, basePath }));
        }
        if (method === 'POST' && pathname === '/admin/login') {
            if (!sameOrigin(req, config)) return json(res, 403, { success: false, error: 'Origin 校验失败' });
            const body = await readBody(req);
            const form = parseForm(body);
            const channel = 'stable';
            const result = auth.login(form.password || '', { ip: clientIp(req), username: form.username || '' });
            if (!result.ok) {
                logger.warn(`[configserver] 登录失败 ip=${clientIp(req)}：${result.error}`);
                return redirect(res, withBase(`/admin/login?error=${result.retryAfter ? 2 : 1}`));
            }
            const secure = config.cookieSecure || Boolean(config.tlsKey) || String(req.headers['x-forwarded-proto'] || '') === 'https';
            logger.log(`[configserver] 登录成功 ip=${clientIp(req)}`);
            return redirect(res, withBase(adminLocation(channel)), {
                'set-cookie': serializeCookie(sessionCookieName, result.token, {
                    maxAgeSeconds: Math.floor(AUTH_LIMITS.SESSION_TTL_MS / 1000),
                    secure,
                    path: basePath || '/'
                })
            });
        }
        if (method === 'POST' && pathname === '/admin/logout') {
            if (!sameOrigin(req, config)) return json(res, 403, { success: false, error: 'Origin 校验失败' });
            const form = parseForm(await readBody(req));
            if (!requireCsrf(req, res, form)) return;
            auth.logout(parseCookies(req.headers.cookie).get(sessionCookieName));
            return redirect(res, withBase('/admin/login'), { 'set-cookie': serializeCookie(sessionCookieName, '', { maxAgeSeconds: 0, path: basePath || '/' }) });
        }
        if (method === 'GET' && pathname === '/admin') {
            const guard = requireAdmin(req, res);
            if (!guard) return;
            const channel = requestChannel(url.searchParams.get('channel'), res);
            if (!channel) return;
            return renderAdmin(res, {
                channel,
                csrf: guard.session.csrf,
                flash: url.searchParams.get('flash') || '',
                requestedVersion: url.searchParams.get('version') || ''
            });
        }
        if (method === 'GET' && pathname === '/admin/download') {
            if (!requireAdmin(req, res)) return;
            const name = url.searchParams.get('name') || '';
            try {
                const file = store.read(name);
                res.writeHead(200, {
                    'content-type': 'application/json; charset=utf-8',
                    'content-disposition': `attachment; filename="${name}"`,
                    'content-length': Buffer.byteLength(file.text)
                });
                res.end(file.text);
            } catch (error) {
                return json(res, 404, { success: false, error: error.message });
            }
            return;
        }
        if (method === 'POST' && pathname === '/admin/validate') {
            if (!requireAdmin(req, res)) return;
            if (!sameOrigin(req, config)) return json(res, 403, { success: false, error: 'Origin 校验失败' });
            if (!requireCsrf(req, res, null)) return;
            const body = await readBody(req);
            const result = validator.validate(body);
            return json(res, 200, {
                ok: result.ok,
                errors: result.errors,
                mode: result.mode,
                modelCount: result.config?.models?.length || 0
            });
        }
        if (method === 'POST' && pathname === '/admin/save') {
            const guard = requireAdmin(req, res);
            if (!guard) return;
            if (!sameOrigin(req, config)) return json(res, 403, { success: false, error: 'Origin 校验失败' });
            const form = parseForm(await readBody(req));
            if (!requireCsrf(req, res, form)) return;
            const channel = requestChannel(form.channel, res);
            if (!channel) return;
            const result = validator.validate(form.content || '');
            if (!result.ok) {
                logger.warn(`[configserver] 保存被拒绝：校验未通过（${result.errors.length} 项）`);
                return html(res, 400, adminPage({
                    versions: store.list(),
                    current: store.current(channel),
                    channel,
                    editorText: String(form.content || ''),
                    editing: form.basedOn || '',
                    draft: form.draft === '1',
                    note: form.note || '',
                    history: store.history(50),
                    error: `保存失败，配置未通过校验（${result.mode} 模式）：${result.errors.slice(0, 6).join('；')}`,
                    csrf: guard.session.csrf,
                    validatorMode: validator.mode,
                    validatorNote: validator.mode === 'schema' ? '' : `${validator.note}：当前只做结构校验，建议安装 ajv。`,
                    publicOrigin: config.publicOrigin,
                    publicConfigPath: '/config',
                    basePath,
                    mode: config.mode
                }));
            }
            const applied = form.draft !== '1';
            const saved = store.save(result.config, {
                actor: `admin@${clientIp(req)}`,
                apply: applied,
                note: form.note || '',
                channel
            });
            logger.log(`[configserver] 已保存版本 ${saved.name}（r${saved.revision}${applied ? '，已切换现行' : '，未切换现行'}）`);
            return redirect(res, withBase(adminLocation(channel, {
                flash: applied
                    ? `已保存并应用 r${saved.revision}（${saved.name}）`
                    : `已保存 r${saved.revision}（${saved.name}），现行版本未改变`
            })));
        }
        if (method === 'POST' && pathname === '/admin/apply') {
            const guard = requireAdmin(req, res);
            if (!guard) return;
            if (!sameOrigin(req, config)) return json(res, 403, { success: false, error: 'Origin 校验失败' });
            const form = parseForm(await readBody(req));
            if (!requireCsrf(req, res, form)) return;
            const channel = requestChannel(form.channel, res);
            if (!channel) return;
            try {
                const result = store.apply(form.name, { actor: `admin@${clientIp(req)}`, note: form.note || '', channel });
                logger.log(`[configserver] 已把现行版本切换为 ${result.name}（r${result.revision}），原现行 ${result.previous || '无'}`);
                return redirect(res, withBase(adminLocation(channel, { flash: `已应用 ${result.name}（r${result.revision}）为现行版本` })));
            } catch (error) {
                return redirect(res, withBase(adminLocation(channel, { flash: `应用失败：${error.message}` })));
            }
        }
        if (method === 'POST' && pathname === '/admin/delete') {
            const guard = requireAdmin(req, res);
            if (!guard) return;
            if (!sameOrigin(req, config)) return json(res, 403, { success: false, error: 'Origin 校验失败' });
            const form = parseForm(await readBody(req));
            if (!requireCsrf(req, res, form)) return;
            const channel = requestChannel(form.channel, res);
            if (!channel) return;
            try {
                store.remove(form.name, { actor: `admin@${clientIp(req)}` });
                return redirect(res, withBase(adminLocation(channel, { flash: `已删除版本 ${form.name}` })));
            } catch (error) {
                return redirect(res, withBase(adminLocation(channel, { flash: `删除失败：${error.message}` })));
            }
        }
        if (method === 'OPTIONS') {
            if (['/config', '/config/preview', '/health'].includes(pathname)) {
                res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS' });
            } else {
                res.writeHead(204);
            }
            res.end();
            return;
        }
        return html(res, 404, landingPage({ current: store.current(), publicConfigPath: '/config', adminPath: withBase('/admin'), basePath }));
    }

    const handler = (req, res) => {
        const started = Date.now();
        const pathname = String(req.url || '').split('?')[0];
        res.on('finish', () => {
            // 只记路径，不记 cookie / 请求体 / 密码
            logger.log(`[configserver] ${req.method} ${pathname} → ${res.statusCode} ${Date.now() - started}ms ip=${clientIp(req)}`);
        });
        route(req, res).catch(error => {
            logger.error(`[configserver] 处理 ${pathname} 失败：`, error);
            if (res.headersSent) {
                res.end();
                return;
            }
            // 对外只给可读信息，不吐堆栈（堆栈只进日志）。
            const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
            if (status === 413) {
                json(res, 413, { success: false, error: error.message });
                return;
            }
            if (stripBasePath(pathname, basePath).startsWith('/admin')) {
                html(res, status, `<div style="font:14px sans-serif;padding:24px">服务内部错误：${escapeHtml(error.message)}</div>`);
            } else {
                json(res, status, { success: false, error: status === 500 ? '服务内部错误' : error.message });
            }
        });
    };

    const useTls = Boolean(config.tlsKey && config.tlsCert);
    const server = useTls
        ? https.createServer({ key: fs.readFileSync(config.tlsKey), cert: fs.readFileSync(config.tlsCert) }, handler)
        : http.createServer(handler);

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(Number(config.port) || 0, config.host, () => {
            server.off('error', reject);
            resolve();
        });
    });

    let enterpriseSyncTimer = null;
    let enterpriseAutoSyncInflight = null;
    const runEnterpriseAutoSync = () => {
        if (!enterpriseSource || enterpriseAutoSyncInflight) return enterpriseAutoSyncInflight;
        enterpriseAutoSyncInflight = enterpriseSource.sync({ store, validator, actor: 'auto-sync' })
            .then(result => {
                if (result?.changed) {
                    logger.log(`[configserver] 企业站自动同步已发布 r${result.saved?.revision}（模型数 ${result.saved?.modelCount}）`);
                }
            })
            .catch(err => {
                logger.warn(`[configserver] 企业站自动同步未完成：${err?.message || err}`);
            })
            .finally(() => {
                enterpriseAutoSyncInflight = null;
            });
        return enterpriseAutoSyncInflight;
    };

    const address = server.address();
    if (!isEnterprise) {
        newApi.start?.();
        generationHealth.start?.();
        errorAnalysis.start?.();
    } else if (config.sub2apiSyncIntervalMs >= 5000) {
        void runEnterpriseAutoSync();
        enterpriseSyncTimer = setInterval(() => {
            void runEnterpriseAutoSync();
        }, config.sub2apiSyncIntervalMs);
        enterpriseSyncTimer.unref?.();
    }
    const port = typeof address === 'object' && address ? address.port : Number(config.port);
    const scheme = useTls ? 'https' : 'http';
    const url = `${scheme}://${config.host}:${port}`;
    logger.log(`[configserver] 已启动 ${url}（模式 ${config.mode}，数据目录 ${config.dataDir}，校验模式 ${validator.mode}）`);
    logger.log(`[configserver] 客户端地址 ${config.publicOrigin || url}/config · 管理面板 ${config.publicOrigin || url}${withBase('/admin')}`);

    return {
        server,
        port,
        url,
        store,
        validator,
        config,
        auth,
        customerReports,
        siteSources,
        enterpriseSource,
        close: async () => {
            if (enterpriseSyncTimer) {
                clearInterval(enterpriseSyncTimer);
                enterpriseSyncTimer = null;
            }
            if (enterpriseAutoSyncInflight) {
                await enterpriseAutoSyncInflight.catch(() => {});
            }
            newApi.close?.();
            generationHealth.close?.();
            await errorAnalysis.close?.();
            await customerReports.close();
            await new Promise(resolve => server.close(() => resolve()));
        }
    };
}

// ── CLI ──────────────────────────────────────────────────────
async function main(argv) {
    const env = process.env;
    if (argv.includes('--hash-password')) {
        let password = String(env.CONFIG_ADMIN_PASSWORD || '');
        if (!password) {
            const { createInterface } = await import('node:readline/promises');
            process.stdout.write('请输入管理密码（≥8 位，输入不显示）：');
            const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
            // 遮掉回显：把 readline 的逐字符输出替换成 '*'
            const originalWrite = rl._writeToOutput.bind(rl);
            rl._writeToOutput = text => {
                if (String(text).includes('\n') || String(text).includes('\r')) originalWrite(text);
                else rl.output.write('*');
            };
            password = String(await rl.question('')).trim();
            rl.close();
            process.stdout.write('\n');
        }
        if (password.length < 8) {
            console.error('密码至少 8 位。');
            process.exitCode = 1;
            return;
        }
        const record = hashPassword(password);
        const target = path.join(path.resolve(env.CONFIG_DATA_DIR || path.join(HERE, 'data')), 'admin.json');
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const temporary = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
        try {
            fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
            fs.renameSync(temporary, target);
        } finally {
            if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
        }
        console.log(`已写入 ${target}（这是唯一的密码凭据文件，请确保它不在版本库里）`);
        console.log('也可以改用环境变量、完全不落盘：');
        console.log(`CONFIG_ADMIN_PASSWORD_HASH='${JSON.stringify(record)}'`);
        return;
    }

    const instance = await createConfigServer({});
    const shutdown = async signal => {
        console.log(`[configserver] 收到 ${signal}，正在关闭…`);
        await instance.close();
        process.exit(0);
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
    main(process.argv.slice(2)).catch(error => {
        console.error(`[configserver] 启动失败：${error.message}`);
        process.exitCode = 1;
    });
}
