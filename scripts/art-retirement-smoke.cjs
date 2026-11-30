const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const baseline = require('../shared/model-config.default.json');

(async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'flow-art-retirement-'));
    const artifacts = path.join(__dirname, '../output/playwright');
    const config = { ...baseline, revision: 1, catalogMode: 'remote',
        catalogScope: { hosts: ['art.ravenhash.org', 'ai.ravenhash.org'], kinds: ['video'] },
        models: [{ ...baseline.models.find(entry => entry.kind === 'video'), id: 'fixture-video',
            catalog: { model: 'fixture-video', hosts: ['art.ravenhash.org', 'ai.ravenhash.org'], enabled: true },
            match: { model: ['^fixture-video$'] }, presentation: { label: 'Fixture video', visible: true } }] };
    const server = http.createServer((_request, response) => {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify(config));
    });
    let app;
    try {
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        await fs.mkdir(artifacts, { recursive: true });
        await fs.mkdir(path.join(profile, 'data'));
        await fs.writeFile(path.join(profile, 'data/board.json'), JSON.stringify({ version: 1, items: [], connections: [],
            folderGroups: [], mcp: { enabled: false }, viewport: { x: 0, y: 0, scale: 1 } }));
        const env = { ...process.env, FLOW_MCP_SMOKE_PROFILE: profile,
            FLOW_API_CATALOG_SMOKE_URL: `http://127.0.0.1:${server.address().port}/config` };
        delete env.ELECTRON_RUN_AS_NODE;
        delete env.FLOW_SOURCE_SMOKE;
        app = await electron.launch({ executablePath: require('electron'), args: ['--disable-gpu',
            path.join(__dirname, 'api-catalog-smoke-entry.cjs')], env });
        let page;
        for (let attempt = 0; attempt < 100; attempt++) {
            page = app.windows().find(window => /dist[\\/]index\.html/.test(window.url()));
            if (page) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.ok(page, 'Main application window must open');
        await page.waitForFunction(() => window.__flowCanvasGetModelConfigSnapshot?.().status.origin === 'remote');
        const legacy = { id: 'art-history', capability: 'video', type: 'openai', name: 'Historical art',
            model: 'fixture-video', endpoint: 'https://art.ravenhash.org/v1', apiKey: 'sk-artFixtureOnly123' };
        const saved = await page.evaluate(provider => window.flowCanvas.apiConfig.save({ version: 1,
            providers: [provider], globalConfig: { videoProviderId: provider.id } }), legacy);
        assert.equal(saved.success, true);
        await page.reload();
        const onboarding = page.locator('#siteLoginDialog[open]');
        await onboarding.waitFor();
        await onboarding.locator('[data-login-manual]').click();
        await page.locator('#agentApiFormClose').click();
        await page.locator('#agentApiSettingsTab').click();
        assert.equal(await page.locator('#agentStationAccounts [data-station]').count(), 1);
        assert.equal(await page.locator('[data-station="ai"]').isVisible(), true);
        assert.equal(await page.locator('[data-station="art"], [data-template="ravenhash-video"]').count(), 0);
        assert.deepEqual(await page.evaluate(async () => (await window.flowCanvas.apiConfig.load()).config.providers), [legacy]);
        for (const [label, width, height] of [['desktop', 1400, 900], ['compact', 900, 760]]) {
            await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()
                .find(window => /index\.html/.test(window.webContents.getURL())).setSize(...size), [width, height]);
            const card = page.locator('[data-station="ai"]');
            await card.scrollIntoViewIfNeeded();
            assert.equal(await card.evaluate(element => element.scrollWidth > element.clientWidth), false);
            await page.locator('#agentApiSettingsPane').screenshot({ path: path.join(artifacts, `art-retirement-${label}.png`) });
        }
        assert.equal(await app.evaluate(() => globalThis.apiCatalogSmoke.fetchModelsCalls), 0);
        console.log('PASS: New API is the only login card; retired credentials survive; stale CONFIG cannot restore art; desktop and compact screenshots captured.');
    } finally {
        await app?.close();
        await new Promise(resolve => server.close(resolve));
        assert.ok(profile.startsWith(path.join(os.tmpdir(), 'flow-art-retirement-')));
        await fs.rm(profile, { recursive: true, force: true });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
