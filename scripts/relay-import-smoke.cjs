const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const baseline = require('../shared/model-config.default.json');

(async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'flow-relay-import-'));
    const models = { image: 'gpt-image-2', video: 'sd2.5-n', text: 'gpt-5.6-terra' };
    const config = { ...baseline, revision: 1, catalogMode: 'remote',
        catalogScope: { hosts: ['ai.ravenhash.org'], kinds: ['image', 'video', 'text'] },
        models: Object.entries(models).map(([kind, model]) => ({
            ...baseline.models.find(entry => entry.kind === kind), id: `fixture-${kind}`,
            match: { model: [`^${model.replaceAll('.', '\\.')}$`] },
            catalog: { model, hosts: ['ai.ravenhash.org'], enabled: true }, presentation: { label: model, visible: true }
        })) };
    const server = http.createServer((_request, response) => {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify(config));
    });
    let app;
    try {
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        await fs.mkdir(path.join(profile, 'data'));
        await fs.writeFile(path.join(profile, 'data/board.json'), JSON.stringify({ version: 1, items: [], connections: [],
            folderGroups: [], mcp: { enabled: false }, viewport: { x: 0, y: 0, scale: 1 } }));
        const env = { ...process.env, FLOW_MCP_SMOKE_PROFILE: profile,
            FLOW_API_CATALOG_SMOKE_URL: `http://127.0.0.1:${server.address().port}/config` };
        delete env.ELECTRON_RUN_AS_NODE;
        app = await electron.launch({ executablePath: require('electron'), args: ['--disable-gpu',
            path.join(__dirname, 'api-catalog-smoke-entry.cjs')], env });
        let page;
        for (let attempt = 0; attempt < 100; attempt++) {
            page = app.windows().find(window => /dist[\\/]index\.html/.test(window.url())
                || process.env.FLOW_SOURCE_SMOKE === '1' && window.url().startsWith('http://127.0.0.1:15321/'));
            if (page) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.ok(page, 'Main application window must open');
        await page.waitForFunction(() => window.__flowCanvasGetModelConfigSnapshot?.().status.origin === 'remote');
        const account = { site: 'ai', userId: '730', tokenId: '2146', tokenName: 'Corvas', username: 'Fixture',
            group: 'default', apiKey: 'sk-importFixtureOnly123' };
        const deliver = (models, selected = account) => app.evaluate(async (_electron, input) => {
            globalThis.apiCatalogSmoke.modelFetchResult = { success: true, models: input.models };
            try {
                await globalThis.apiCatalogSmoke.deliverAccount({ mode: 'selection', site: 'ai', userId: input.account.userId,
                    accounts: [input.account], tokenIds: [input.account.tokenId], unavailableTokens: [] });
                return { success: true };
            } catch (error) { return { success: false, code: error.code, message: error.publicMessage }; }
        }, { models, account: selected });
        const before = await page.evaluate(async () => (await window.flowCanvas.apiConfig.load()).config);
        const empty = await deliver([]);
        assert.equal(empty.code, 'RELAY_NO_MODELS', JSON.stringify(empty));
        assert.doesNotMatch(empty.message, /保存|加密|凭据/);
        assert.deepEqual(await page.evaluate(async () => (await window.flowCanvas.apiConfig.load()).config), before);
        assert.equal((await deliver(Object.values(models), { ...account, group: 'auto' })).success, true);
        const imported = await page.evaluate(async () => (await window.flowCanvas.apiConfig.load()).config);
        assert.deepEqual(imported.providers.map(provider => provider.capability).sort(), ['image', 'text', 'video']);
        assert.ok(imported.providers.every(provider => provider.apiKey === account.apiKey && provider.relayAccount.group === 'auto'));
        assert.equal(new Set(imported.providers.map(provider => provider.relayAccount.tokenId)).size, 1);
        const encrypted = await fs.readFile(path.join(profile, 'data/api-config.v1.json'), 'utf8');
        assert.doesNotMatch(encrypted, /importFixtureOnly123/);
        await page.reload();
        await page.waitForFunction(() => window.__flowCanvasGetModelConfigSnapshot?.().status.origin === 'remote');
        assert.deepEqual((await page.evaluate(async () => (await window.flowCanvas.apiConfig.load()).config)).providers, imported.providers);
        console.log('PASS: real preload retains no-model error codes without writing; one authorized Key imports three roles, encrypts and survives reload.');
    } finally {
        await app?.close();
        await new Promise(resolve => server.close(resolve));
        assert.ok(profile.startsWith(path.join(os.tmpdir(), 'flow-relay-import-')));
        await fs.rm(profile, { recursive: true, force: true });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
