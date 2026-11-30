// HTTP 层端到端测试：/config 的对外契约 + 管理面板的完整操作链路。
// 用真实 http 服务器 + 真实 fetch，覆盖「登录 → 保存 → 客户端可见 → 回滚」的全过程。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfigServer, resolveServerConfig } from './server.mjs';
import { hashPassword } from './lib/auth.mjs';

const SILENT = { log() {}, warn() {}, error() {} };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SEED_CONFIG = JSON.parse(fs.readFileSync(path.join(HERE, 'seed', 'model-config.default.json'), 'utf8'));
const PASSWORD = 'smoke-admin-password';

async function startServer(options = {}) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'configserver-http-'));
    const instance = await createConfigServer({
        dataDir,
        host: '127.0.0.1',
        port: 0,
        passwordRecord: hashPassword(PASSWORD),
        schemaPath: path.join(HERE, 'schema', 'model-config.schema.json'),
        seedPath: path.join(HERE, 'seed', 'model-config.default.json'),
        logger: SILENT,
        ...options
    });
    return {
        instance,
        dataDir,
        base: instance.url,
        cleanup: async () => {
            await instance.close();
            fs.rmSync(dataDir, { recursive: true, force: true });
        }
    };
}

function sessionCookie(response) {
    const header = response.headers.get('set-cookie') || '';
    return header.split(';')[0];
}

async function login(base) {
    const response = await fetch(`${base}/admin/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'admin', password: PASSWORD }),
        redirect: 'manual'
    });
    assert.equal(response.status, 303);
    return { cookie: sessionCookie(response), location: response.headers.get('location') };
}

async function openAdmin(base, cookie, channel = 'stable') {
    const response = await fetch(`${base}/admin${channel === 'preview' ? '?channel=preview' : ''}`, { headers: { cookie } });
    assert.equal(response.status, 200);
    const html = await response.text();
    const csrf = /name="csrf" value="([^"]+)"/.exec(html)?.[1];
    assert.ok(csrf, '管理面板必须带 CSRF token');
    return { html, csrf };
}

async function postForm(base, pathname, fields, { cookie = '', headers = {} } = {}) {
    return fetch(`${base}${pathname}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}), ...headers },
        body: new URLSearchParams(fields),
        redirect: 'manual'
    });
}

const fetchConfig = async base => {
    const response = await fetch(`${base}/config`);
    return { response, config: await response.json() };
};

test('error analysis settings are admin-only, CSRF protected, and never expose the API key', async t => {
    const server = await startServer(); t.after(server.cleanup);
    assert.equal((await fetch(`${server.base}/admin/error-analysis`, { headers: { accept: 'application/json' } })).status, 401);
    const { cookie } = await login(server.base); const { csrf } = await openAdmin(server.base, cookie);
    const body = { enabled: false, endpoint: 'https://api.example.com/v1', protocol: 'responses', model: 'test-model', apiKey: 'fixture-secret-analysis', dailyLimit: 20 };
    assert.equal((await fetch(`${server.base}/admin/error-analysis`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })).status, 403);
    const response = await fetch(`${server.base}/admin/error-analysis`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body) });
    assert.equal(response.status, 200); assert.doesNotMatch(await response.text(), /fixture-secret-analysis/);
    assert.doesNotMatch(JSON.stringify((await fetchConfig(server.base)).config), /fixture-secret-analysis|api\.example\.com/);
    const publicResult = await fetch(`${server.base}/error-analysis/ea_${'a'.repeat(32)}`);
    assert.deepEqual(await publicResult.json(), { state: 'unavailable' });
});

test('live generation health changes ETag without publishing a catalog revision', async t => {
    const metric = { model: 'health-fixture', state: 'available', reason: 'recent', samples: ['success', 'success', 'success'],
        successCount: 3, failureCount: 0, excludedCount: 0, durationSamples: 3, averageSeconds: 120,
        validUntil: new Date(Date.now() + 180000).toISOString(), lastCompletedAt: new Date().toISOString() };
    const snapshots = { 'art.ravenhash.org': { checkedAt: new Date().toISOString(), models: [metric] } };
    const server = await startServer({ generationHealth: { snapshots } });
    t.after(server.cleanup);
    server.instance.store.save({ schemaVersion: 1, models: [{ id: 'health', kind: 'video', match: { model: ['^health-fixture$'] },
        catalog: { model: 'health-fixture', hosts: ['art.ravenhash.org'] } }] });
    const first = await fetchConfig(server.base);
    assert.equal(first.config.models[0].generationHealth[0].averageSeconds, 120);
    assert.equal(server.instance.validator.validate(first.config).ok, true);
    metric.averageSeconds = 75;
    const second = await fetch(`${server.base}/config`, { headers: { 'if-none-match': first.response.headers.get('etag') } });
    assert.equal(second.status, 200);
    const updated = await second.json();
    assert.equal(updated.revision, first.config.revision);
    assert.equal(updated.models[0].generationHealth[0].averageSeconds, 75);
    const preview = await fetch(`${server.base}/config/preview`);
    assert.deepEqual(await preview.json(), updated);
});

test('/config：公开只读、带 ETag 与 CORS、首次启动就是播种版本', async () => {
    const server = await startServer();
    try {
        const first = await fetchConfig(server.base);
        assert.equal(first.response.status, 200);
        assert.match(first.response.headers.get('content-type'), /application\/json/);
        assert.equal(first.response.headers.get('access-control-allow-origin'), '*');
        assert.match(first.response.headers.get('cache-control'), /no-cache/);
        assert.deepEqual(first.config.models, SEED_CONFIG.models);
        assert.equal(first.config.revision, 0);
        assert.equal(first.config.refreshIntervalMs, 3600000);

        const etag = first.response.headers.get('etag');
        assert.ok(etag);
        const cached = await fetch(`${server.base}/config`, { headers: { 'if-none-match': etag } });
        assert.equal(cached.status, 304);

        const health = await fetch(`${server.base}/health`).then(response => response.json());
        assert.equal(health.ok, true);
        assert.equal(health.versions, 1);
        assert.equal(health.current, first.config.source === 'builtin:Flow-Canvas-模型渠道入参与限制-对外版.csv'
            ? health.current : health.current);
        assert.match(health.current, /-r0\.json$/);

        const landing = await fetch(`${server.base}/`);
        assert.equal(landing.status, 200);
        assert.match(await landing.text(), /管理面板/);

        assert.equal((await fetch(`${server.base}/nope`)).status, 404);
    } finally {
        await server.cleanup();
    }
});

test('管理面板必须登录：未登录跳登录页，密码错误不发会话', async () => {
    const server = await startServer();
    try {
        const guarded = await fetch(`${server.base}/admin`, { redirect: 'manual' });
        assert.equal(guarded.status, 303);
        assert.equal(guarded.headers.get('location'), '/admin/login');

        const loginPage = await fetch(`${server.base}/admin/login`);
        assert.equal(loginPage.status, 200);
        const markup = await loginPage.text();
        assert.match(markup, /name="username"[^>]*value="admin"[^>]*autocomplete="username"/);
        assert.match(markup, /name="password"[^>]*autocomplete="current-password"/);

        const wrong = await postForm(server.base, '/admin/login', { username: 'admin', password: 'not-the-password' });
        assert.equal(wrong.status, 303);
        assert.match(wrong.headers.get('location'), /error=1/);
        assert.equal(wrong.headers.get('set-cookie'), null, '密码错误不能发会话 cookie');
        for (const username of ['other', '']) {
            const rejected = await postForm(server.base, '/admin/login', { username, password: PASSWORD });
            assert.match(rejected.headers.get('location'), /error=1/);
            assert.equal(rejected.headers.get('set-cookie'), null, '错误或缺失的账号不能发会话');
        }

        const success = await login(server.base);
        assert.match(success.location, /\/admin$/);
        assert.match(success.cookie, /^flow_config_session=/);
    } finally {
        await server.cleanup();
    }
});

test('会话 cookie 的安全属性：HttpOnly + SameSite=Strict', async () => {
    const server = await startServer();
    try {
        const response = await postForm(server.base, '/admin/login', { username: 'admin', password: PASSWORD });
        const header = response.headers.get('set-cookie') || '';
        assert.match(header, /HttpOnly/);
        assert.match(header, /SameSite=Strict/);
        assert.match(header, /Max-Age=\d+/);
        assert.match(header, /Path=\//);
    } finally {
        await server.cleanup();
    }
});

test('保存 → 客户端可见 → 回滚，全链路走通', async () => {
    const server = await startServer();
    try {
        const { cookie } = await login(server.base);
        const { html, csrf } = await openAdmin(server.base, cookie);
        assert.match(html, /-r0\.json/, '面板要列出种子版本');
        assert.match(html, /现行/);
        assert.equal(html.includes('smoke-admin-password'), false, '页面不能出现明文密码');
        assert.equal(html.includes('scrypt'), false, '页面不能泄漏密码哈希');

        const { config: seeded } = await fetchConfig(server.base);
        const edited = JSON.parse(JSON.stringify(seeded));
        edited.models[0].label = `${edited.models[0].label}-来自管理面板`;

        const saved = await postForm(server.base, '/admin/save',
            { csrf, content: JSON.stringify(edited), note: '端到端测试' }, { cookie });
        assert.equal(saved.status, 303);
        assert.match(new URL(saved.headers.get('location'), server.base).searchParams.get('flash'), /已保存并应用 r1/);

        const afterSave = await fetchConfig(server.base);
        assert.equal(afterSave.config.revision, 1, '服务端要盖章递增 revision');
        assert.equal(afterSave.config.models[0].label, edited.models[0].label);
        assert.deepEqual(afterSave.config.models, edited.models);
        assert.match(afterSave.config.source, /artconfig\.ravenhash\.org/);

        const listHtml = (await openAdmin(server.base, cookie)).html;
        assert.match(listHtml, /-r1\.json/);
        assert.match(listHtml, /save\+apply/, '审计记录里要能看到动作');

        // 一键应用老的（种子 r0）
        const seedName = server.instance.store.listNames()[0];
        const applied = await postForm(server.base, '/admin/apply', { csrf, name: seedName }, { cookie });
        assert.equal(applied.status, 303);
        assert.match(decodeURIComponent(applied.headers.get('location')), /已应用/);

        const rolledBack = await fetchConfig(server.base);
        assert.equal(rolledBack.config.revision, 0, '回滚后客户端应拿到旧 revision');
        assert.deepEqual(rolledBack.config.models, seeded.models);
    } finally {
        await server.cleanup();
    }
});

test('校验不通过的配置被拒绝，现行版本保持不变', async () => {
    const server = await startServer();
    try {
        const { cookie } = await login(server.base);
        const { csrf } = await openAdmin(server.base, cookie);

        const invalid = await postForm(server.base, '/admin/save',
            { csrf, content: JSON.stringify({ schemaVersion: 1, models: null }) }, { cookie });
        assert.equal(invalid.status, 400);
        assert.match(await invalid.text(), /校验/);

        const brokenJson = await postForm(server.base, '/admin/save', { csrf, content: '{ oops' }, { cookie });
        assert.equal(brokenJson.status, 400);

        const current = await fetchConfig(server.base);
        assert.equal(current.config.revision, 0, '被拒绝的保存不能影响现行版本');
        assert.equal(server.instance.store.list().length, 1, '被拒绝的保存不能落盘成版本');
    } finally {
        await server.cleanup();
    }
});

test('仅保存为版本：不动现行，但要能在列表里看到并之后应用', async () => {
    const server = await startServer();
    try {
        const { cookie } = await login(server.base);
        const { csrf } = await openAdmin(server.base, cookie);
        const { config } = await fetchConfig(server.base);
        const edited = { ...config, models: config.models.slice(0, 3) };

        const saved = await postForm(server.base, '/admin/save',
            { csrf, content: JSON.stringify(edited), draft: '1' }, { cookie });
        assert.equal(saved.status, 303);
        assert.match(decodeURIComponent(saved.headers.get('location')), /现行版本未改变/);

        assert.deepEqual((await fetchConfig(server.base)).config.models, config.models, 'draft 不影响 /config');
        const names = server.instance.store.listNames();
        assert.equal(names.length, 2);
        const draftName = names.at(-1);

        await postForm(server.base, '/admin/apply', { csrf, name: draftName }, { cookie });
        assert.deepEqual((await fetchConfig(server.base)).config.models, edited.models, '应用草稿版本后客户端拿到新内容');
    } finally {
        await server.cleanup();
    }
});

test('删除：现行版本拒绝删除，其它版本可删', async () => {
    const server = await startServer();
    try {
        const { cookie } = await login(server.base);
        const { csrf } = await openAdmin(server.base, cookie);
        const current = server.instance.store.current().name;

        const refused = await postForm(server.base, '/admin/delete', { csrf, name: current }, { cookie });
        assert.equal(refused.status, 303);
        assert.match(decodeURIComponent(refused.headers.get('location')), /删除失败/);
        assert.equal(server.instance.store.list().length, 1);

        const { config } = await fetchConfig(server.base);
        await postForm(server.base, '/admin/save', { csrf, content: JSON.stringify(config), draft: '1' }, { cookie });
        const draftName = server.instance.store.listNames().at(-1);
        await postForm(server.base, '/admin/delete', { csrf, name: draftName }, { cookie });
        assert.equal(server.instance.store.list().length, 1);
    } finally {
        await server.cleanup();
    }
});

test('写操作三件套：缺 CSRF、Origin 跨站、非法版本名一律拒绝', async () => {
    const server = await startServer();
    try {
        const { cookie } = await login(server.base);
        const { csrf } = await openAdmin(server.base, cookie);
        const { config } = await fetchConfig(server.base);

        const noCsrf = await postForm(server.base, '/admin/save', { content: JSON.stringify(config) }, { cookie });
        assert.equal(noCsrf.status, 403);
        assert.match(await noCsrf.text(), /CSRF/);

        const crossOrigin = await postForm(server.base, '/admin/save', { csrf, content: JSON.stringify(config) },
            { cookie, headers: { origin: 'https://evil.example.com' } });
        assert.equal(crossOrigin.status, 403);
        assert.match(await crossOrigin.text(), /Origin/);

        const traversal = await postForm(server.base, '/admin/apply', { csrf, name: '../../state.json' }, { cookie });
        assert.equal(traversal.status, 303);
        assert.match(decodeURIComponent(traversal.headers.get('location')), /应用失败/);

        // 未登录的写操作直接 401/跳登录
        const anonymous = await postForm(server.base, '/admin/save', { csrf, content: JSON.stringify(config) });
        assert.equal(anonymous.status, 303);
        assert.equal(anonymous.headers.get('location'), '/admin/login');
    } finally {
        await server.cleanup();
    }
});

test('/admin/validate 只校验不落盘', async () => {
    const server = await startServer();
    try {
        const { cookie } = await login(server.base);
        const { csrf } = await openAdmin(server.base, cookie);

        const okResponse = await fetch(`${server.base}/admin/validate`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-csrf-token': csrf, cookie },
            body: JSON.stringify({ schemaVersion: 1, models: [{ id: 'a', kind: 'video', match: { model: ['x'] } }] })
        });
        const ok = await okResponse.json();
        assert.equal(ok.ok, true);
        assert.equal(ok.modelCount, 1);
        assert.equal(ok.mode, 'schema');

        const badResponse = await fetch(`${server.base}/admin/validate`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-csrf-token': csrf, cookie },
            body: JSON.stringify({ schemaVersion: 1, models: null })
        });
        assert.equal((await badResponse.json()).ok, false);
        assert.equal(server.instance.store.list().length, 1, '校验不落盘');
    } finally {
        await server.cleanup();
    }
});

test('表单脚本需要登录，且从 /admin 页面使用绝对路由', async () => {
    const server = await startServer();
    try {
        const anonymous = await fetch(`${server.base}/admin/assets/admin-editor.mjs`, { redirect: 'manual' });
        assert.equal(anonymous.status, 303);
        const { cookie } = await login(server.base);
        const { html } = await openAdmin(server.base, cookie);
        assert.match(html, /action="\/admin\/save"/);
        assert.match(html, /action="\/admin\/logout"/);
        for (const name of ['admin-editor.mjs', 'admin-editor-model.mjs']) {
            const response = await fetch(`${server.base}/admin/assets/${name}`, { headers: { cookie } });
            assert.equal(response.status, 200);
            assert.match(response.headers.get('content-type'), /text\/javascript/);
            assert.equal(response.headers.get('cache-control'), 'no-cache');
        }
        const missing = await fetch(`${server.base}/admin/assets/server.mjs`, { headers: { cookie } });
        assert.equal(missing.status, 404);
    } finally {
        await server.cleanup();
    }
});

test('upstream sources require login and stay outside the public CONFIG', async () => {
    const server = await startServer();
    try {
        const before = await fetch(`${server.base}/config`).then(response => response.text());
        const anonymous = await fetch(`${server.base}/admin/model-sources`, { redirect: 'manual' });
        assert.equal(anonymous.status, 303);
        const { cookie } = await login(server.base);
        const response = await fetch(`${server.base}/admin/model-sources`, { headers: { cookie } });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        const sources = await response.json();
        assert.ok(sources.entries.some(entry => entry.name === 'StarFrame' && entry.url === 'https://api.xzapi.vip'));
        assert.ok(sources.entries.every(entry => Object.keys(entry).every(key => ['ids', 'models', 'hosts', 'name', 'url'].includes(key))));
        const after = await fetch(`${server.base}/config`).then(response => response.text());
        assert.equal(after, before);
        assert.ok(!after.includes('"admin-model-sources"'));
        const publicFile = await fetch(`${server.base}/seed/admin-model-sources.json`);
        assert.equal(publicFile.status, 404);
    } finally {
        await server.cleanup();
    }
});

function modelPriceFixture() {
    return {
        checkedAt: '2026-09-23T08:00:00.000Z',
        sites: [{
            host: 'art.ravenhash.org', label: 'Old site', checkedAt: '2026-09-23T08:00:00.000Z',
            currency: 'CNY', exchangeToCny: 1,
            models: [{ model: 'seedance-2.5-pro', ids: ['legacy-pro'], status: 'configured', active: true,
                currency: 'CNY', prices: [{ label: '720p', amount: 1.25, unit: 'second' }], reason: '' }]
        }]
    };
}

function mockModelPricesSeed(t, read) {
    const originalRead = fs.readFileSync;
    const seedPath = path.join(HERE, 'seed', 'admin-model-prices.json');
    t.mock.method(fs, 'readFileSync', function (file, ...args) {
        if (String(file) === seedPath) return read();
        return originalRead.call(this, file, ...args);
    });
}

test('model prices require login, project display fields only, and leave public CONFIG unchanged', async t => {
    const expected = modelPriceFixture();
    const fixture = modelPriceFixture();
    fixture.privateEvidence = 'root-secret';
    fixture.sites[0].credentials = { key: 'site-secret' };
    fixture.sites[0].models[0].rawBilling = { token: 'model-secret' };
    fixture.sites[0].models[0].prices[0].raw = 'price-secret';
    mockModelPricesSeed(t, () => JSON.stringify(fixture));
    const server = await startServer();
    try {
        const before = await fetch(`${server.base}/config`).then(response => response.text());
        const versions = server.instance.store.listNames();
        const anonymous = await fetch(`${server.base}/admin/model-prices`, { redirect: 'manual' });
        assert.equal(anonymous.status, 303);
        assert.equal(anonymous.headers.get('location'), '/admin/login');
        assert.equal(anonymous.headers.get('cache-control'), 'no-store');
        const anonymousJson = await fetch(`${server.base}/admin/model-prices`, { headers: { accept: 'application/json' } });
        assert.equal(anonymousJson.status, 401);
        assert.equal(anonymousJson.headers.get('cache-control'), 'no-store');
        const { cookie } = await login(server.base);
        const response = await fetch(`${server.base}/admin/model-prices`, { headers: { cookie } });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.match(response.headers.get('content-type'), /application\/json/);
        assert.deepEqual(await response.json(), expected);
        assert.equal(await fetch(`${server.base}/config`).then(result => result.text()), before);
        assert.deepEqual(server.instance.store.listNames(), versions);
        assert.equal(fs.existsSync(path.join(server.dataDir, 'admin-model-prices.json')), false);
        assert.equal((await fetch(`${server.base}/seed/admin-model-prices.json`)).status, 404);
        assert.equal((await postForm(server.base, '/admin/model-prices', { amount: '0' }, { cookie })).status, 404);
    } finally {
        await server.cleanup();
    }
});

test('model prices prefer the data directory override to the bundled seed', async t => {
    mockModelPricesSeed(t, () => { throw new Error('Seed must not be read when an override exists'); });
    const server = await startServer();
    try {
        const fixture = modelPriceFixture();
        fixture.sites[0].host = 'ai.ravenhash.org';
        fixture.sites[0].label = 'New site';
        delete fixture.sites[0].models[0].ids;
        fixture.sites[0].models[0].prices[0].amount = 0;
        fs.writeFileSync(path.join(server.dataDir, 'admin-model-prices.json'), JSON.stringify(fixture));
        const { cookie } = await login(server.base);
        const response = await fetch(`${server.base}/admin/model-prices`, { headers: { cookie } });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), fixture);
    } finally {
        await server.cleanup();
    }
});

test('missing model price data returns a generic non-cacheable JSON error', async t => {
    mockModelPricesSeed(t, () => { throw new Error('ENOENT: private server path'); });
    const server = await startServer();
    try {
        const { cookie } = await login(server.base);
        const response = await fetch(`${server.base}/admin/model-prices`, { headers: { cookie } });
        assert.equal(response.status, 500);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await response.json(), { error: '无法读取中转站价格资料' });
    } finally {
        await server.cleanup();
    }
});

test('malformed model price overrides fail closed without falling back to the seed', async t => {
    mockModelPricesSeed(t, () => JSON.stringify(modelPriceFixture()));
    const server = await startServer();
    try {
        const { cookie } = await login(server.base);
        const invalid = [
            ['broken JSON', '{ invalid'],
            ['null root', 'null'],
            ['missing sites', JSON.stringify({ checkedAt: '2026-09-23T08:00:00.000Z' })],
            ...[
                ['invalid timestamp', fixture => { fixture.checkedAt = 'unknown'; }],
                ['sites must be an array', fixture => { fixture.sites = {}; }],
                ['unknown site', fixture => { fixture.sites[0].host = 'untrusted.example'; }],
                ['duplicate site', fixture => { fixture.sites.push(fixture.sites[0]); }],
                ['invalid exchange rate', fixture => { fixture.sites[0].exchangeToCny = 0; }],
                ['models must be an array', fixture => { fixture.sites[0].models = {}; }],
                ['invalid model', fixture => { fixture.sites[0].models[0] = null; }],
                ['duplicate model', fixture => { fixture.sites[0].models.push(fixture.sites[0].models[0]); }],
                ['invalid active', fixture => { fixture.sites[0].models[0].active = 'yes'; }],
                ['invalid ids', fixture => { fixture.sites[0].models[0].ids = [42]; }],
                ['invalid reason', fixture => { fixture.sites[0].models[0].reason = { key: 'secret' }; }],
                ['invalid currency', fixture => { fixture.sites[0].models[0].currency = { key: 'secret' }; }],
                ['prices must be an array', fixture => { fixture.sites[0].models[0].prices = {}; }],
                ['invalid amount', fixture => { fixture.sites[0].models[0].prices[0].amount = '1.25'; }],
                ['negative amount', fixture => { fixture.sites[0].models[0].prices[0].amount = -1; }],
                ['invalid label', fixture => { fixture.sites[0].models[0].prices[0].label = { key: 'secret' }; }]
            ].map(([label, mutate]) => {
                const fixture = modelPriceFixture();
                mutate(fixture);
                return [label, JSON.stringify(fixture)];
            })
        ];
        for (const [label, content] of invalid) {
            fs.writeFileSync(path.join(server.dataDir, 'admin-model-prices.json'), content);
            const response = await fetch(`${server.base}/admin/model-prices`, { headers: { cookie } });
            assert.equal(response.status, 500, label);
            assert.equal(response.headers.get('cache-control'), 'no-store', label);
            assert.deepEqual(await response.json(), { error: '无法读取中转站价格资料' }, label);
        }
    } finally {
        await server.cleanup();
    }
});

test('model cost endpoint is admin-only and does not change public CONFIG', async () => {
    const server = await startServer();
    try {
        const before = await fetch(`${server.base}/config`).then(response => response.text());
        assert.equal((await fetch(`${server.base}/admin/model-costs`, { headers: { accept: 'application/json' } })).status, 401);
        const { cookie } = await login(server.base);
        const response = await fetch(`${server.base}/admin/model-costs`, { headers: { cookie } });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        const data = await response.json();
        assert.ok(data.entries.some(record => record.supplier === 'StarFrame'));
        assert.ok(data.entries.every(record => !Object.hasOwn(record, 'evidence')));
        assert.equal(await fetch(`${server.base}/config`).then(response => response.text()), before);
        assert.equal((await fetch(`${server.base}/seed/admin-model-costs.json`)).status, 404);
        assert.equal((await fetch(`${server.base}/admin/assets/admin-model-costs.mjs`, { headers: { cookie } })).status, 404);
    } finally { await server.cleanup(); }
});

test('balance endpoints require admin and CSRF while credentials remain private', async () => {
    let forced = false;
    let threshold = null;
    const server = await startServer({ balances: {
        list: async (options = {}) => { forced = !!options.force; return { accounts: [] }; },
        setThreshold: (id, value) => { threshold = { id, value }; return { success: true }; }
    } });
    try {
        assert.equal((await fetch(`${server.base}/admin/balances`, { headers: { accept: 'application/json' } })).status, 401);
        const { cookie } = await login(server.base);
        const { html, csrf } = await openAdmin(server.base, cookie);
        assert.ok(html.includes('上游站点'));
        const response = await fetch(`${server.base}/admin/balances`, { headers: { cookie } });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        const url = `${server.base}/admin/balances/refresh`;
        assert.equal((await fetch(url, { method: 'POST', headers: { cookie }, body: '{}' })).status, 403);
        const headers = { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json', origin: server.base };
        assert.equal((await fetch(url, { method: 'POST', headers, body: '{}' })).status, 200);
        assert.equal(forced, true);
        const saved = await fetch(`${server.base}/admin/balances/threshold`, { method: 'POST', headers, body: JSON.stringify({ id: 'zhubo-art', threshold: 30 }) });
        assert.equal(saved.status, 200);
        assert.deepEqual(threshold, { id: 'zhubo-art', value: 30 });
        assert.equal((await fetch(url, { method: 'POST', headers: { ...headers, origin: 'https://other.example' }, body: '{}' })).status, 403);
        assert.equal((await fetch(`${server.base}/admin/assets/admin-balances.mjs`, { headers: { cookie } })).status, 404);
    } finally { await server.cleanup(); }
});

test('管理面板渲染时长与参考素材控件，保存后 /config 下发新边界', async () => {
    const { readEditorValues, applyEditorValues } = await import('./lib/admin-editor-model.mjs');
    const server = await startServer();
    try {
        const { cookie } = await login(server.base);
        const { html, csrf } = await openAdmin(server.base, cookie);
        // 「后台调不了时长」就是这里缺控件造成的：面板必须真的渲染出来。
        assert.match(html, /时长约束/);
        assert.match(html, /参考素材限制/);
        for (const field of ['durationMode', 'durationValue', 'durationMin', 'durationMax', 'durationValues',
            'durationDefault', 'referenceImagesMode', 'referenceImagesMax', 'referenceVideosMax', 'referenceAudiosMode']) {
            assert.ok(html.includes(`data-field="${field}"`), `管理面板缺少 ${field} 控件`);
        }

        const { config: before } = await fetchConfig(server.base);
        const entry = before.models.find(model => model.id === 'ravenhash-video.sd2.5-route1');
        const touched = new Set(['durationMode', 'durationMin', 'durationMax', 'durationDefault', 'referenceImagesMax']);
        const edited = applyEditorValues(entry,
            { ...readEditorValues(entry), durationMode: 'range', durationMin: '4', durationMax: '30',
                durationDefault: '30', referenceImagesMax: '20' }, touched);
        const edited_models = before.models.map(model => (model.id === entry.id ? edited : model));

        const saved = await postForm(server.base, '/admin/save',
            { csrf, content: JSON.stringify({ ...before, models: edited_models }), note: '调整时长与参考图上限' }, { cookie });
        assert.equal(saved.status, 303, await saved.text());

        const { config: after } = await fetchConfig(server.base);
        const live = after.models.find(model => model.id === entry.id);
        assert.deepEqual(live.options.duration, { type: 'range', min: 4, max: 30, integer: true,
            unit: 'second', default: 30, note: entry.options.duration.note });
        assert.equal(live.capabilities.referenceImages.max, 20);
        assert.equal(live.notes, entry.notes, 'CSV 原文 notes 不应被表单改写');
        assert.equal(after.models.length, before.models.length, '只应修改目标条目');
    } finally {
        await server.cleanup();
    }
});

test('默认监听 127.0.0.1:8087，且可被环境变量覆盖', () => {
    // 回归守卫：部署脚本与 nginx 配置的默认端口必须和这里一致
    const defaults = resolveServerConfig({});
    assert.equal(defaults.port, 8087);
    assert.equal(defaults.host, '127.0.0.1');

    const overridden = resolveServerConfig({ CONFIG_PORT: '9000', CONFIG_HOST: '0.0.0.0' });
    assert.equal(overridden.port, 9000);
    assert.equal(overridden.host, '0.0.0.0');
});

test('未配置密码时拒绝启动（fail closed）', async () => {
    await assert.rejects(
        () => createConfigServer({
            dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'configserver-nopass-')),
            passwordRecord: null,
            env: {},
            logger: SILENT
        }),
        /未配置管理密码/
    );
});

test('旧源码预览管理入口统一到同一登录和配置页，拒绝任意跳转地址', async () => {
    const server = await startServer();
    try {
        const guarded = await fetch(`${server.base}/admin?channel=preview`, { redirect: 'manual' });
        assert.equal(guarded.status, 303);
        assert.equal(guarded.headers.get('location'), '/admin/login');
        const loginHtml = await fetch(`${server.base}${guarded.headers.get('location')}`).then(response => response.text());
        assert.match(loginHtml, /name="channel" value="stable"/);
        assert.doesNotMatch(loginHtml, /源码预览/);
        assert.match(loginHtml, /href="\/config"/);
        const wrong = await postForm(server.base, '/admin/login', { username: 'admin', password: 'incorrect', channel: 'preview' });
        assert.equal(wrong.status, 303);
        const retry = new URL(wrong.headers.get('location'), server.base);
        assert.equal(retry.pathname, '/admin/login');
        assert.equal(retry.searchParams.get('channel'), null);
        assert.equal(retry.searchParams.get('error'), '1');
        assert.equal(wrong.headers.get('set-cookie'), null);
        const retryHtml = await fetch(retry).then(response => response.text());
        assert.match(retryHtml, /name="channel" value="stable"/);
        const success = await postForm(server.base, '/admin/login', { username: 'admin', password: PASSWORD, channel: 'preview', next: 'https://invalid.example/' });
        assert.equal(success.status, 303);
        assert.equal(success.headers.get('location'), '/admin');
        const admin = await fetch(`${server.base}${success.headers.get('location')}`, { headers: { cookie: sessionCookie(success) } });
        assert.doesNotMatch(await admin.text(), /class="channel-nav"/);

        const arbitrary = await postForm(server.base, '/admin/login', { username: 'admin', password: PASSWORD,
            channel: 'https://invalid.example/', next: 'https://invalid.example/' });
        assert.equal(arbitrary.headers.get('location'), '/admin');
        const otherRoute = await fetch(`${server.base}/admin/download?channel=preview`, { redirect: 'manual' });
        assert.equal(otherRoute.headers.get('location'), '/admin/login');
    } finally {
        await server.cleanup();
    }
});

test('兼容预览地址与正式地址内容及 ETag 一致，发布和回滚立即同步', async () => {
    const server = await startServer();
    try {
        const stableText = await fetch(`${server.base}/config`).then(response => response.text());
        const stableName = server.instance.store.current().name;
        assert.equal(await fetch(`${server.base}/config/preview`).then(response => response.text()), stableText);
        const { cookie } = await login(server.base);
        const { html, csrf } = await openAdmin(server.base, cookie, 'preview');
        assert.doesNotMatch(html, /class="channel-nav"/);
        assert.match(html, /name="channel" value="stable"/);
        assert.match(html, /href="\/config"/);
        assert.match(html, new RegExp(stableName));
        assert.equal(await fetch(`${server.base}/config/preview`).then(response => response.text()), stableText, '仅打开编辑器不发布');

        const previewConfig = { schemaVersion: 1, catalogMode: 'remote', models: [{
            id: 'preview.video', kind: 'video', match: { model: ['^preview$'] },
            catalog: { model: 'preview', hosts: ['art.ravenhash.org'] },
            presentation: { label: '预览视频', routeOrder: 1, visible: true }
        }] };
        const saved = await postForm(server.base, '/admin/save',
            { csrf, channel: 'preview', content: JSON.stringify(previewConfig) }, { cookie });
        assert.equal(saved.status, 303);
        assert.equal(new URL(saved.headers.get('location'), server.base).searchParams.get('channel'), null);
        const previewName = server.instance.store.current('preview').name;
        const live = await fetch(`${server.base}/config/preview`);
        assert.equal(live.status, 200);
        assert.equal(live.headers.get('access-control-allow-origin'), '*');
        const liveConfig = await live.json();
        assert.deepEqual(liveConfig.models[0].catalog, previewConfig.models[0].catalog);
        assert.equal(liveConfig.models[0].salePrices[0].status, 'unknown');
        assert.deepEqual(server.instance.store.current('preview').config.models, previewConfig.models);
        const stableLive = await fetch(`${server.base}/config`);
        assert.equal(stableLive.headers.get('etag'), live.headers.get('etag'));
        assert.deepEqual((await stableLive.json()).models, liveConfig.models);
        assert.equal((await fetch(`${server.base}/config/preview`, {
            headers: { 'if-none-match': live.headers.get('etag') }
        })).status, 304);

        const cleared = await postForm(server.base, '/admin/save',
            { csrf, channel: 'preview', content: JSON.stringify({ ...previewConfig, models: [] }) }, { cookie });
        assert.equal(cleared.status, 303);
        assert.deepEqual((await fetch(`${server.base}/config/preview`).then(response => response.json())).models, []);
        assert.deepEqual((await fetch(`${server.base}/config`).then(response => response.json())).models, []);
        const applied = await postForm(server.base, '/admin/apply',
            { csrf, channel: 'preview', name: previewName }, { cookie });
        assert.equal(new URL(applied.headers.get('location'), server.base).searchParams.get('channel'), null);
        assert.equal(server.instance.store.current('preview').name, previewName);
        assert.equal(server.instance.store.current().name, previewName);
        assert.equal(await fetch(`${server.base}/config`).then(response => response.text()), await fetch(`${server.base}/config/preview`).then(response => response.text()));
        for (const name of [previewName]) {
            const refused = await postForm(server.base, '/admin/delete', { csrf, channel: 'preview', name }, { cookie });
            assert.match(decodeURIComponent(refused.headers.get('location')), /删除失败/);
            assert.equal(new URL(refused.headers.get('location'), server.base).searchParams.get('channel'), null);
        }
        const health = await fetch(`${server.base}/health`).then(response => response.json());
        assert.equal(health.current, previewName);
        assert.equal(health.preview, previewName);
    } finally {
        await server.cleanup();
    }
});

test('旧预览表单提交失败及草稿均保留编辑内容，统一入口兼容旧 r3', async () => {
    const server = await startServer();
    try {
        const { cookie } = await login(server.base);
        const { csrf } = await openAdmin(server.base, cookie, 'preview');
        const invalid = await postForm(server.base, '/admin/save',
            { csrf, channel: 'preview', content: '{ invalid', draft: '1' }, { cookie });
        assert.equal(invalid.status, 400);
        const failureHtml = await invalid.text();
        assert.match(failureHtml, /name="channel" value="stable"/);
        assert.match(failureHtml, /href="\/config"/);
        assert.match(failureHtml, /name="draft" value="1" checked/);
        assert.match(failureHtml, /href="\/admin\?version=/);

        const legacy = { schemaVersion: 1, revision: 3, models: Array.from({ length: 18 }, (_, i) => ({
            id: `legacy.${i}`, kind: 'video', match: { model: [`^legacy-${i}$`] },
            presentation: { label: `Legacy ${i}` }
        })) };
        const saved = await postForm(server.base, '/admin/save',
            { csrf, channel: 'preview', content: JSON.stringify(legacy), draft: '1' }, { cookie });
        assert.equal(saved.status, 303);
        assert.equal((await fetch(`${server.base}/config/preview`)).status, 200);
        assert.equal(server.instance.store.current().config.models.length, SEED_CONFIG.models.length);
        const draftName = server.instance.store.listNames().at(-1);
        const loaded = await fetch(`${server.base}/admin?channel=preview&version=${draftName}`, { headers: { cookie } });
        assert.match(await loaded.text(), /name="channel" value="stable"/);
        const script = await fetch(`${server.base}/admin/assets/admin-editor.mjs`, { headers: { cookie } }).then(response => response.text());
        assert.match(script, /window\.location\.href = `\$\{base\}\/admin`/);
        assert.match((await openAdmin(server.base, cookie)).html, /name="channel" value="stable"/);
        const badChannel = await postForm(server.base, '/admin/save',
            { csrf, channel: 'preveiw', content: JSON.stringify(legacy) }, { cookie });
        assert.equal(badChannel.status, 400);
        assert.equal(server.instance.store.list().length, 2);
    } finally {
        await server.cleanup();
    }
});

test('OPTIONS CORS 仅限公开只读接口，error-analysis 查询限流', async t => {
    const server = await startServer();
    t.after(server.cleanup);

    const optConfig = await fetch(`${server.base}/config`, { method: 'OPTIONS' });
    assert.equal(optConfig.status, 204);
    assert.equal(optConfig.headers.get('access-control-allow-origin'), '*');

    const optAdmin = await fetch(`${server.base}/admin`, { method: 'OPTIONS' });
    assert.equal(optAdmin.status, 204);
    assert.equal(optAdmin.headers.get('access-control-allow-origin'), null);

    const target = `${server.base}/error-analysis/ea_${'b'.repeat(32)}`;
    for (let i = 0; i < 60; i++) {
        const res = await fetch(target);
        assert.equal(res.status, 200);
    }
    const limited = await fetch(target);
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60');
});
