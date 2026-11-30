const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const net = require('node:net');
const { _electron: electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { DEFAULT_MCP_CONFIG } = require('../shared/plan-service-core.cjs');

(async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'corvas-account-mcp-'));
    const requests = [];
    const server = http.createServer((request, response) => {
        requests.push({ path: request.url, method: request.method, auth: request.headers.authorization });
        response.setHeader('content-type', 'application/json');
        if (request.url.startsWith('/config')) {
            assert.equal(request.headers.authorization, undefined);
            response.end(JSON.stringify({ schemaVersion: 1, revision: 1, catalogMode: 'remote',
                catalogScope: { hosts: ['127.0.0.1'], kinds: ['image'] }, models: ['mj_imagine', 'gpt-image-2'].map(model => ({
                    id: model, kind: 'image', match: { model: [model] }, catalog: { model, hosts: ['127.0.0.1'], enabled: true }
                })) }));
        } else if (request.method === 'GET' && request.url === '/v1/models') {
            const model = request.headers.authorization === 'Bearer fixture-gpt' ? 'gpt-image-2' : 'mj_imagine';
            response.end(JSON.stringify({ data: [{ id: model }] }));
        } else { response.statusCode = 400; response.end('{}'); }
    });
    let app;
    try {
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const probe = net.createServer();
        await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
        const port = probe.address().port;
        await new Promise(resolve => probe.close(resolve));
        await fs.mkdir(path.join(profile, 'data'));
        await fs.writeFile(path.join(profile, 'data/board.json'), JSON.stringify({ activeGroupId: 'fixture', items: [], connections: [],
            folderGroups: [{ id: 'fixture', savedItems: [], connections: [], folders: [] }], mcp: { ...DEFAULT_MCP_CONFIG, port, enabled: true } }));
        const origin = `http://127.0.0.1:${server.address().port}`;
        const env = { ...process.env, FLOW_MCP_SMOKE_PROFILE: profile, FLOW_ACCOUNT_SMOKE_ORIGIN: origin };
        delete env.ELECTRON_RUN_AS_NODE;
        app = await electron.launch({ executablePath: require('electron'), args: ['--disable-gpu', path.join(__dirname, 'account-mcp-smoke-entry.cjs')], env });
        const base = `http://127.0.0.1:${port}`;
        async function call(action, input) {
            const response = await fetch(`${base}/account/tools/flow_canvas.account.${action}`, { method: 'POST',
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
            const data = await response.json();
            return { status: response.status, ...data };
        }
        let listed;
        for (let i = 0; i < 120; i++) {
            try { listed = await call('list', { kind: 'image' }); if (listed.success) break; } catch { /* Wait for the isolated bridge. */ }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.equal(listed?.success, true, JSON.stringify(listed));
        assert.equal(listed.result.revision, 1);
        assert.ok(listed.result.accounts.every(account => account.models.length === 0));
        assert.doesNotMatch(JSON.stringify(listed), /fixture-gpt|fixture-mj|apiKey/);
        const verifiedMj = await call('verify', { accountId: 'mj', baseRevision: 1 });
        assert.equal(verifiedMj.success, true, JSON.stringify(verifiedMj));
        const rejected = await call('select', { accountId: 'mj', model: 'gpt-image-2', kind: 'image', baseRevision: verifiedMj.result.revision });
        assert.equal(rejected.code, 'ACCOUNT_MODEL_UNAVAILABLE');
        const verified = await call('verify', { accountId: 'gpt', baseRevision: verifiedMj.result.revision });
        assert.equal(verified.success, true, JSON.stringify(verified));
        const selected = await call('select', { accountId: 'gpt', model: 'gpt-image-2', kind: 'image', baseRevision: verified.result.revision });
        assert.equal(selected.success, true, JSON.stringify(selected));
        assert.equal(selected.result.defaults.image, 'gpt::model:gpt-image-2');
        const stale = await call('select', { accountId: 'mj', model: 'mj_imagine', kind: 'image', baseRevision: 1 });
        assert.equal(stale.code, 'ACCOUNT_CONFIG_CONFLICT');
        const page = app.windows().find(window => /index\.html/.test(window.url()));
        assert.ok(page);
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#agentProviderList .agent-provider-card.active .agent-provider-name')]
            .map(element => element.textContent)), ['gpt'], 'Renderer selection must change in the same acknowledged operation');
        const saved = await page.evaluate(async () => {
            const loaded = await window.flowCanvas.apiConfig.load();
            const before = loaded.config.globalConfig.imageProviderId;
            const stale = await window.flowCanvas.apiConfig.commit({ ...loaded.config, revision: 2 }, 1);
            const after = await window.flowCanvas.apiConfig.load();
            return { before, after: after.config.globalConfig.imageProviderId, stale, configRevision: after.config.revision };
        });
        assert.equal(saved.before, 'gpt::model:gpt-image-2');
        assert.equal(saved.after, saved.before);
        assert.equal(saved.stale.code, 'ACCOUNT_CONFIG_CONFLICT');
        await page.reload();
        await page.waitForFunction(() => window.__flowCanvasGetModelConfigSnapshot?.().status.origin === 'remote');
        const reloaded = await call('list', { kind: 'image' });
        assert.equal(reloaded.result.defaults.image, saved.before);
        assert.ok(requests.every(request => request.method === 'GET'), 'No generation request was submitted');
        assert.equal(requests.filter(request => request.path === '/v1/models').length, 2);
        assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(window => window.isVisible())), false);
        console.log(JSON.stringify({ success: true, hidden: true, persistedRevision: saved.configRevision,
            permissionsVerified: true, invalidBindingRejected: true, staleWritesRejected: true, credentialsExposed: false, generationSubmitted: false }));
    } finally {
        await app?.close();
        await new Promise(resolve => server.close(resolve));
        assert.equal(path.dirname(profile), os.tmpdir());
        await fs.rm(profile, { recursive: true, force: true });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
