const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const baseline = require('../shared/model-config.default.json');
const artifactDir = path.join(__dirname, '../output/playwright');
const fixtureKey = 'smoke-local-api-key-never-send-to-config';
const clone = value => JSON.parse(JSON.stringify(value));
function entry(kind, model, label, hosts) {
    return { ...clone(baseline.models.find(model => model.kind === kind)), id: `smoke.${kind}.${model}`,
        match: { model: [`^${model}$`] }, catalog: { model, hosts, enabled: true },
        presentation: { label, routeLabel: label, routeGroup: '', routeOrder: 0 } };
}
const videoA = entry('video', 'sd2.5-route1', 'Remote video A', ['art.ravenhash.org', 'ai.ravenhash.org']);
const videoB = entry('video', 'sd2.5-route2', 'Remote video B', ['art.ravenhash.org', 'ai.ravenhash.org']);
const imageA = entry('image', 'gpt-image-2', 'Remote image A', ['ai.ravenhash.org']);
const config = { schemaVersion: 1, revision: 1, catalogMode: 'remote',
    catalogScope: { hosts: ['art.ravenhash.org', 'ai.ravenhash.org'], kinds: ['video'] },
    fields: baseline.fields, capabilities: baseline.capabilities, models: [videoA, videoB, imageA] };

(async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'flow-api-catalog-smoke-'));
    const requests = [];
    const errors = [];
    let app;
    let page;
    const server = http.createServer(async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        requests.push({ url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() });
        response.setHeader('content-type', 'application/json');
        response.setHeader('cache-control', 'no-store');
        response.end(JSON.stringify(config));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        await fs.mkdir(artifactDir, { recursive: true });
        await fs.mkdir(path.join(profile, 'data'));
        await fs.writeFile(path.join(profile, 'data/relay-browser.json'), JSON.stringify({ onboardingSkipped: true }));
        const items = [{ id: 'api-catalog-video', kind: 'op', nodeType: 'video', x: 100, y: 100, width: 320, height: 180,
            config: { prompt: 'Local fixture only', duration: 30, ratio: '16:9', resolution: '720p' } }];
        await fs.writeFile(path.join(profile, 'data/board.json'), JSON.stringify({ version: 1, activeGroupId: 'catalog-smoke', items,
            connections: [], folderGroups: [{ id: 'catalog-smoke', name: 'API catalog smoke', savedItems: items,
                connections: [], folders: [], boardRevision: 0 }], mcp: { enabled: false }, viewport: { x: 0, y: 0, scale: 1 } }));
        const env = { ...process.env, FLOW_MCP_SMOKE_PROFILE: profile,
            FLOW_API_CATALOG_SMOKE_URL: `http://127.0.0.1:${server.address().port}/config` };
        delete env.ELECTRON_RUN_AS_NODE;
        app = await electron.launch({ executablePath: require('electron'), args: ['--disable-gpu',
            path.join(__dirname, 'api-catalog-smoke-entry.cjs')], env });
        for (let attempt = 0; attempt < 100; attempt++) {
            page = app.windows().find(window => /dist[\\/]index\.html/.test(window.url())
                || (process.env.FLOW_SOURCE_SMOKE === '1' && window.url().startsWith('http://127.0.0.1:15321/')));
            if (page) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.ok(page, 'The main window must open');
        page.on('pageerror', error => errors.push(error.message));
        page.on('dialog', dialog => { errors.push(`Unexpected dialog: ${dialog.message()}`); void dialog.dismiss(); });
        await page.waitForFunction(() => window.__flowCanvasGetModelConfigSnapshot?.().status.origin === 'remote');
        const saved = () => page.evaluate(async () => (await window.flowCanvas.apiConfig.load()).config);
        const form = page.locator('#agentApiForm');
        const choices = () => page.locator('#agentFetchedModelSelect option').evaluateAll(options => options
            .filter(option => option.value && !option.disabled).map(option => ({ value: option.value, label: option.textContent })));
        const expandedModels = async kind => {
            await page.locator(`#agentModelTabs [data-agent-model-kind="${kind}"]`).evaluate(button => button.click());
            return page.locator('.agent-model-list-item strong').allTextContents();
        };
        const refresh = async () => {
            config.revision++;
            await page.evaluate(() => window.__flowCanvasRefreshModelConfig());
            await page.waitForFunction(revision => window.__flowCanvasGetModelConfigSnapshot?.().status.revision === revision, config.revision);
        };
        let creationSettingsChecked = false;
        const openSettings = async () => {
            const onboarding = page.locator('#siteLoginDialog[open]');
            if (await onboarding.count()) {
                assert.equal(await onboarding.locator('[data-auth-login]').count(), 1);
                assert.equal(await onboarding.locator('[data-auth-register]').count(), 1);
                assert.equal(await onboarding.locator('[data-login-site]').count(), 0, 'First use starts with New API authentication, not a station picker');
                await onboarding.locator('header img').evaluate(image => image.decode());
                const bounds = await onboarding.evaluate(element => {
                    const rect = element.getBoundingClientRect();
                    return { centerX: rect.x + rect.width / 2, centerY: rect.y + rect.height / 2,
                        width: globalThis.innerWidth, height: globalThis.innerHeight };
                });
                assert.ok(Math.abs(bounds.centerX - bounds.width / 2) < 2 && Math.abs(bounds.centerY - bounds.height / 2) < 2);
                await page.screenshot({ path: path.join(artifactDir, 'site-login-first-launch.png') });
                await onboarding.locator('[data-auth-register]').click();
                await page.waitForFunction(() => !document.querySelector('[data-auth-login]').disabled);
                assert.deepEqual((await app.evaluate(() => globalThis.apiCatalogSmoke.openedRelayPages)).at(-1),
                    { site: 'ai', login: true, destination: 'register' });
                assert.equal(await onboarding.isVisible(), true, 'The welcome screen waits for a saved binding');
                await onboarding.locator('[data-auth-login]').click();
                await page.waitForFunction(() => !document.querySelector('[data-auth-login]').disabled);
                assert.deepEqual((await app.evaluate(() => globalThis.apiCatalogSmoke.openedRelayPages)).at(-1),
                    { site: 'ai', login: true, destination: 'login' });
                await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
                    .find(window => /index\.html|^http:\/\/127\.0\.0\.1:15321\//.test(window.webContents.getURL())).setSize(900, 760));
                assert.equal(await onboarding.evaluate(element => element.scrollWidth > element.clientWidth), false);
                await page.screenshot({ path: path.join(artifactDir, 'site-login-first-launch-compact.png') });
                await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
                    .find(window => /index\.html|^http:\/\/127\.0\.0\.1:15321\//.test(window.webContents.getURL())).setSize(1400, 900));
                await onboarding.locator('[data-login-skip]').click();
                await page.reload();
                await onboarding.waitFor();
                assert.equal(await onboarding.locator('[data-auth-login]').count(), 1, 'An empty API list must prompt again after reload, even with a legacy skip flag');
                await onboarding.locator('[data-login-manual]').click();
                await form.waitFor();
                assert.equal(await page.locator('#agentApiSettingsPane').isVisible(), true);
                await page.locator('#agentApiFormClose').click();
            }
            if (!await page.locator('#agentSettings.show').isVisible()) {
                await page.locator('#agentToggleBtn').hover();
                await page.locator('#agentSettingsBtn').click();
            }
            await page.locator('#agentApiSettingsTab').click();
            assert.equal(await page.locator('#agentStationAccounts [data-station]').count(), 2);
            assert.equal(await page.locator('#agentLegacyApiConfiguration').isVisible(), true);
            assert.equal(await page.locator('#agentCreationSettingsPane #mcpClientSettings').count(), 1);
            assert.equal(await page.locator('#agentCreationSettingsPane #agentApiDiagnostics').count(), 1);
            assert.equal(await page.locator('#agentApiSettingsPane #mcpClientSettings, #agentApiSettingsPane #agentApiDiagnostics').count(), 0);
            if (!creationSettingsChecked) {
                await page.locator('#agentCreationSettingsTab').click();
                const mcp = page.locator('#mcpClientSettings');
                await mcp.locator('[data-action=add]').click();
                assert.equal(await mcp.locator('[name=name]').isVisible(), true);
                await mcp.locator('[data-action=cancel]').click();
                await page.locator('#diagnosticsSettings summary').click();
                assert.equal(await page.locator('#diagnosticsSettings [data-debug=copy]').isVisible(), true);
                await page.locator('#diagnosticsSettings summary').click();
                await mcp.scrollIntoViewIfNeeded();
                await page.screenshot({ path: path.join(artifactDir, 'creation-mcp-settings.png') });
                await page.locator('#agentApiSettingsTab').click();
                creationSettingsChecked = true;
            }
            await page.screenshot({ path: path.join(artifactDir, 'site-login-settings.png') });
        };
        const fill = async (name, endpoint) => {
            await page.locator('#agentAddApiBtn').click();
            await page.locator('#agentFormName').fill(name);
            await page.locator('#agentFormEndpoint').fill(endpoint);
            await page.locator('#agentFormKey').fill(fixtureKey);
        };
        const assertManaged = async kind => {
            assert.equal(await page.locator('#agentFormCapability').inputValue(), kind);
            for (const id of ['agentAddModelSlotBtn', 'agentAdditionalModels', 'agentFormModel']) {
                assert.equal(await page.locator(`#${id}`).isVisible(), false, `${id} must be hidden for remote catalog`);
            }
            assert.equal(await page.locator('#agentFetchedModelSelect').isVisible(), true);
            assert.equal(await page.locator('#agentFetchModelsBtn').isVisible(), true);
        };
        const save = async (name, endpoint) => {
            await page.locator('#agentFormSaveBtn').click();
            await form.waitFor({ state: 'hidden' });
            for (let attempt = 0; attempt < 50; attempt++) {
                const provider = (await saved()).providers.find(provider => provider.name === name);
                if (provider && (!endpoint || provider.endpoint === endpoint)) return provider;
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            throw new Error(`Saved provider missing or endpoint not persisted: ${name}`);
        };
        const edit = async name => {
            await page.locator('.agent-provider-card').filter({ has: page.getByText(name, { exact: true }) })
                .locator('[title="编辑"]').click();
        };
        const snapshot = async (label, width) => {
            await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()
                .find(window => /index\.html|^http:\/\/127\.0\.0\.1:15321\//.test(window.webContents.getURL())).setSize(width, 1000), width);
            await page.locator('#agentFormSaveBtn').scrollIntoViewIfNeeded();
            const issues = await form.evaluate(root => {
                const controls = [...root.querySelectorAll('input, select, button')].filter(element => {
                    const rect = element.getBoundingClientRect();
                    return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== 'hidden';
                });
                const bounds = root.getBoundingClientRect();
                const issues = controls.filter(element => {
                    const rect = element.getBoundingClientRect();
                    return rect.left < bounds.left - 1 || rect.right > bounds.right + 1 || element.scrollWidth > element.clientWidth + 3;
                }).map(element => element.id || element.className);
                for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
                    const a = controls[i].getBoundingClientRect();
                    const b = controls[j].getBoundingClientRect();
                    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2
                        && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) issues.push(`${controls[i].id}/${controls[j].id}`);
                }
                return issues;
            });
            assert.deepEqual(issues, [], `Form controls overflow or overlap at width ${width}`);
            await page.screenshot({ path: path.join(artifactDir, `api-catalog-${label}.png`) });
        };

        await page.locator('#siteLoginDialog[open]').waitFor();
        await openSettings();
        await page.locator('#agentAddApiBtn').click();
        await page.locator('[data-template="ravenhash-video-ai"]').click();
        assert.equal(await page.locator('#agentFormEndpoint').inputValue(), 'https://ai.ravenhash.org/v1',
            'The Cart quick template must select the new station explicitly');
        await assertManaged('video');
        await page.locator('#agentApiFormClose').click();
        await fill('Art remote', 'https://art.ravenhash.org/v1');
        await assertManaged('video');
        assert.deepEqual((await choices()).map(option => option.value), ['sd2.5-route1', 'sd2.5-route2']);
        await page.locator('#agentFetchedModelSelect').selectOption('sd2.5-route2');
        await snapshot('desktop', 1440);
        await snapshot('compact', 820);
        const art = await save('Art remote');
        assert.equal(art.endpoint, 'https://art.ravenhash.org/v1');
        assert.equal(art.modelCatalog, 'remote');
        assert.deepEqual(art.models, []);
        assert.equal(art.model, 'sd2.5-route2');
        assert.ok((await saved()).globalConfig.videoProviderId.includes(art.id));

        await fill('Cart remote', 'https://ai.ravenhash.org/v1');
        await page.locator('[data-template="ravenhash-video"]').click();
        assert.equal(await page.locator('#agentFormEndpoint').inputValue(), 'https://ai.ravenhash.org/v1',
            'Selecting the video template must preserve the manually entered Cart endpoint');
        await page.locator('#agentFormName').fill('Cart remote');
        await assertManaged('video');
        await page.locator('#agentGetApiBtn').click();
        assert.deepEqual(await app.evaluate(() => globalThis.apiCatalogSmoke.openedSites), ['ai'],
            'Get API on a Cart account must route to the Cart site without opening a real browser');
        assert.deepEqual(await app.evaluate(() => globalThis.apiCatalogSmoke.openedUrls), ['https://ai.ravenhash.org/'],
            'The main process must map the Cart site to the exact new-station URL');
        const cart = await save('Cart remote', 'https://ai.ravenhash.org/v1');
        assert.equal(cart.endpoint, 'https://ai.ravenhash.org/v1');
        assert.equal(cart.modelCatalog, 'remote');
        assert.deepEqual(cart.models, []);
        assert.equal(cart.model, 'sd2.5-route1');
        await page.locator('#agentToggleBtn').hover();
        await page.locator('#agentSettingsBtn').click();
        await page.waitForFunction(() => window.Konva?.stages[0]?.findOne('#api-catalog-video'));
        await page.evaluate(() => window.Konva.stages[0].findOne('#api-catalog-video').fire('click', { evt: { button: 0 } }));
        await page.locator('[data-model]').click();
        assert.ok((await page.locator('.generation-composer-model-options').innerText()).includes('Remote video B'));
        await page.locator('[data-model]').click();

        config.defaultModels = { video: videoB.id };
        await refresh();
        const readBoard = async () => JSON.parse(await fs.readFile(path.join(profile, 'data/board.json'), 'utf8'));
        const waitForBoardItem = async predicate => {
            for (let attempt = 0; attempt < 100; attempt++) {
                const item = (await readBoard()).items.find(predicate);
                if (item) return item;
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            throw new Error('Expected saved video node was not found');
        };
        const createVideoNode = async () => {
            const ids = (await readBoard()).items.map(item => item.id);
            await page.locator('.node-palette-item[data-node-type="video"]').evaluate(button => button.click());
            return waitForBoardItem(item => item.nodeType === 'video' && !ids.includes(item.id));
        };
        const inheritedNode = await createVideoNode();
        assert.equal(inheritedNode.config.model, videoB.catalog.model);
        assert.equal(inheritedNode.config.sourceProviderId, cart.id, 'Remote default must retain the preferred account');
        await page.evaluate(id => window.Konva.stages[0].findOne(`#${id}`).fire('click', { evt: { button: 0 } }), inheritedNode.id);
        await page.locator('[data-model]').click();
        await page.locator('.generation-composer-model-option').filter({ hasText: 'Remote video A' }).first().click();
        const explicitNode = await waitForBoardItem(item => item.id === inheritedNode.id && item.config.model === 'sd2.5-route1');
        config.defaultModels.video = videoA.id;
        await refresh();
        config.defaultModels.video = videoB.id;
        await refresh();
        videoA.catalog.enabled = false;
        await refresh();
        const retainedNode = (await readBoard()).items.find(item => item.id === inheritedNode.id);
        assert.deepEqual(retainedNode.config, explicitNode.config, 'Refresh and retirement must never replace a user-selected node model');
        const newDefaultNode = await createVideoNode();
        assert.equal(newDefaultNode.config.model, videoB.catalog.model);
        videoA.catalog.enabled = true;
        delete config.defaultModels;
        await refresh();

        await openSettings();
        await edit('Art remote');
        await page.locator('#agentFormEndpoint').fill('ai.ravenhash.org');
        await assertManaged('video');
        await page.locator('#agentFetchedModelSelect').selectOption('sd2.5-route2');
        const migratedArt = await save('Art remote', 'https://ai.ravenhash.org/v1');
        assert.equal(migratedArt.id, art.id, 'Changing station must edit the original account');
        assert.equal((await saved()).providers.filter(provider => provider.name === 'Art remote').length, 1);
        await page.reload();
        await page.waitForFunction(() => window.__flowCanvasGetModelConfigSnapshot?.().status.origin === 'remote');
        assert.equal(await page.locator('#siteLoginDialog[open]').count(), 0, 'A restored manual API account suppresses startup setup');
        assert.equal((await saved()).providers.find(provider => provider.id === art.id).endpoint, 'https://ai.ravenhash.org/v1',
            'The migrated account must keep the Cart endpoint after reload');
        await openSettings();
        await edit('Art remote');
        assert.equal(await page.locator('#agentFormEndpoint').inputValue(), 'https://ai.ravenhash.org/v1',
            'Reopening the migrated account must not restore the old station URL');
        await page.locator('#agentApiFormClose').click();
        await fill('Image remote', 'https://ai.ravenhash.org/v1');
        await assertManaged('image');
        const image = await save('Image remote');
        assert.equal(image.modelCatalog, 'remote');
        assert.deepEqual(image.models, []);
        assert.equal(image.model, 'gpt-image-2');
        const imageB = entry('image', 'gpt-image-2-extra', 'Remote image B', ['ai.ravenhash.org']);
        config.models.push(imageB);
        await refresh();
        const imageModels = await expandedModels('image');
        assert.equal(imageModels.length, 2);
        assert.ok(imageModels.some(label => label.includes('Remote image B')), 'Saved image account must dynamically expand added CONFIG model');
        await edit('Image remote');
        assert.deepEqual((await choices()).map(option => option.value), ['gpt-image-2', 'gpt-image-2-extra']);
        assert.equal(await page.locator('#agentFetchedModelSelect').inputValue(), 'gpt-image-2');
        await page.locator('#agentApiFormClose').click();

        await edit('Art remote');
        videoB.presentation.label = videoB.presentation.routeLabel = 'Remote video B renamed';
        const videoC = entry('video', 'sd2.5-extra', 'Remote video C', videoA.catalog.hosts);
        config.models.push(videoC);
        videoA.catalog.enabled = false;
        await refresh();
        assert.deepEqual(await choices(), [{ value: 'sd2.5-route2', label: 'Remote video B renamed' },
            { value: 'sd2.5-extra', label: 'Remote video C' }]);
        assert.equal(await page.locator('#agentFetchedModelSelect').inputValue(), 'sd2.5-route2');
        videoB.catalog.enabled = false;
        await refresh();
        assert.equal(await page.locator('#agentFetchedModelSelect').inputValue(), 'sd2.5-route2', 'Disabling selected model must retain its binding');
        assert.equal(await page.locator('#agentFetchedModelSelect option:checked').isDisabled(), true);
        config.models = [];
        await refresh();
        await assertManaged('video');
        assert.deepEqual(await choices(), []);
        assert.equal(await page.locator('#agentFetchedModelSelect').isDisabled(), true);
        await page.locator('#agentApiFormClose').click();
        await edit('Image remote');
        await assertManaged('image');
        assert.deepEqual(await choices(), [], 'Removed image catalog must not restore local models outside scope');
        assert.deepEqual(await expandedModels('image'), [], 'Cleared image catalog must also clear generation choices');
        await page.locator('#agentApiFormClose').click();

        await fill('Custom text', 'https://custom.example.invalid/v1');
        await page.locator('#agentFormCapability').selectOption('text');
        assert.equal(await page.locator('#agentFetchModelsBtn').isVisible(), true);
        assert.equal(await page.locator('#agentAddModelSlotBtn').isVisible(), true);
        await page.locator('#agentFormModel').fill('custom-text-v1');
        const custom = await save('Custom text');
        assert.notEqual(custom.modelCatalog, 'remote');
        assert.deepEqual(custom.models, ['custom-text-v1']);
        assert.equal(custom.model, 'custom-text-v1');
        assert.ok((await expandedModels('text')).some(label => label.includes('custom-text-v1')));
        config.models = [videoC];
        await refresh();
        const beforeSelection = await saved();
        const offerKeys = async (create = false) => app.evaluate(({ BrowserWindow, ipcMain }, create) => {
            const web = BrowserWindow.getAllWindows().find(window => /index\.html|^http:\/\/127\.0\.0\.1:15321\//.test(window.webContents.getURL())).webContents;
            const id = `smoke-selection-${Date.now()}`;
            globalThis.keySelectionReply = new Promise(resolve => {
                const complete = (event, received, result) => {
                    if (event.sender !== web || received !== id) return;
                    ipcMain.removeListener('relay-account:complete', complete); resolve(result);
                };
                ipcMain.on('relay-account:complete', complete);
            });
            web.send('relay-account:select', { id, catalog: { site: create ? 'ai' : 'art', userId: 'smoke-user', username: 'Fixture user', tokens: create ? [] : [
                { id: '42', name: 'Production Key', maskedKey: 'sk-...1234', enabled: true },
                { id: '43', name: 'A longer named API Key for a separate creative team', maskedKey: 'sk-...5678', enabled: true },
                { id: '44', name: 'Disabled Key', maskedKey: 'sk-...9012', enabled: false, reason: '已停用' },
                { id: '45', name: '<img src=x onerror=alert(1)>', maskedKey: 'sk-...3456', enabled: true }
            ] } });
        }, create);
        await offerKeys(true);
        const emptyPicker = page.locator('#relayKeyPicker');
        await emptyPicker.waitFor({ state: 'visible' });
        assert.equal(await emptyPicker.locator('[data-confirm]').innerText(), '创建画布专用 Key');
        assert.equal(await emptyPicker.locator('.relay-key-authorization').count(), 1);
        await emptyPicker.locator('[data-cancel]').click();
        assert.deepEqual(await app.evaluate(() => globalThis.keySelectionReply), { canceled: true });
        assert.deepEqual(await saved(), beforeSelection);
        await offerKeys(true);
        await emptyPicker.waitFor({ state: 'visible' });
        await emptyPicker.screenshot({ path: path.join(artifactDir, 'newapi-canvas-key-consent.png') });
        await emptyPicker.locator('[data-confirm]').click();
        assert.deepEqual(await app.evaluate(() => globalThis.keySelectionReply), { create: true });
        assert.deepEqual(await saved(), beforeSelection, 'Creation consent cannot save a Key before the server returns it');
        await offerKeys();
        const picker = page.locator('#relayKeyPicker');
        await picker.waitFor({ state: 'visible' });
        assert.equal(await picker.locator('[data-confirm]').isDisabled(), true);
        assert.equal(await picker.locator('input[value="44"]').isDisabled(), true);
        assert.equal(await picker.locator('img').count(), 0);
        await picker.locator('input[value="42"]').check();
        await picker.locator('[data-cancel]').click();
        assert.deepEqual(await app.evaluate(() => globalThis.keySelectionReply), { canceled: true });
        assert.deepEqual(await saved(), beforeSelection, 'Canceling the picker cannot alter API config');
        await offerKeys();
        await picker.waitFor({ state: 'visible' });
        await picker.locator('[data-all]').check();
        await picker.locator('input[value="45"]').uncheck();
        assert.match(await picker.locator('[data-count]').textContent(), /2 \/ 4/);
        await picker.screenshot({ path: path.join(artifactDir, 'relay-key-selection.png') });
        await (await app.browserWindow(page)).evaluate(window => window.setSize(820, 700));
        await page.waitForTimeout(200);
        assert.equal(await picker.evaluate(element => element.scrollWidth > element.clientWidth), false);
        await page.screenshot({ path: path.join(artifactDir, 'relay-key-selection-compact.png') });
        await picker.locator('[data-confirm]').click();
        assert.deepEqual(await app.evaluate(() => globalThis.keySelectionReply), { tokenIds: ['42', '43'] });
        assert.deepEqual(await saved(), beforeSelection, 'The selection response contains IDs only; saving is a separate acknowledged step');
        const importAccount = async (site, tokenIds = ['42'], mode = '') => {
            await app.evaluate(({ BrowserWindow, ipcMain }, { site, tokenIds, mode }) => new Promise((resolve, reject) => {
                const web = BrowserWindow.getAllWindows().find(window => /index\.html|^http:\/\/127\.0\.0\.1:15321\//.test(window.webContents.getURL())).webContents;
                const id = `smoke-account-${site}`;
                const timer = setTimeout(() => { ipcMain.removeListener('relay-account:complete', complete); reject(new Error('Account acknowledgement timeout')); }, 15000);
                const complete = (event, received, result) => {
                    if (event.sender !== web || received !== id) return;
                    clearTimeout(timer); ipcMain.removeListener('relay-account:complete', complete);
                    if (result.success) resolve(); else reject(new Error('Account import failed'));
                };
                ipcMain.on('relay-account:complete', complete);
                const accounts = tokenIds.map(tokenId => ({ site, userId: 'smoke-user', username: 'Linked user',
                    tokenId, tokenName: `Selected ${tokenId}`, apiKey: `sk-${site}LinkedFixture${tokenId}` }));
                web.send('relay-account:connect', { id, account: mode ? { mode, site, userId: 'smoke-user', accounts, tokenIds, unavailableTokens: [] } : accounts });
            }), { site, tokenIds, mode });
        };
        await app.evaluate(() => { globalThis.apiCatalogSmoke.modelFetchResult = { success: true, models: ['sd2.5-extra'] }; });
        await importAccount('art', ['42', '43']);
        await importAccount('art', ['42', '43']);
        await importAccount('ai');
        const linked = (await saved()).providers.filter(provider => provider.relayAccount);
        assert.equal(linked.length, 3);
        assert.equal(linked[0].endpoint, 'https://art.ravenhash.org/v1');
        assert.equal(linked[1].endpoint, 'https://art.ravenhash.org/v1');
        assert.equal(linked[2].endpoint, 'https://ai.ravenhash.org/v1');
        assert.deepEqual(linked.map(provider => provider.relayAccount.tokenId), ['42', '43', '42']);
        assert.equal(linked[0].modelCatalog, 'remote');
        assert.ok((await saved()).providers.some(provider => provider.id === custom.id), 'Existing custom API is preserved');
        assert.equal(JSON.stringify(requests).includes('LinkedFixture'), false);
        assert.equal(await app.evaluate(() => globalThis.apiCatalogSmoke.fetchModelsCalls), 5, 'Only explicit key imports trigger permission checks');
        assert.ok(linked.every(provider => provider.modelAvailability.models.join(',') === 'sd2.5-extra'));
        assert.equal(await page.locator('[data-station="art"] [data-station-keys] li').count(), 2);
        assert.equal(await page.locator('#agentProviderList').getByText('视频站 · Selected 42', { exact: true }).count(), 0,
            'Website Keys belong in the account panel, not duplicated manual API cards');
        await app.evaluate(({ BrowserWindow }) => {
            const web = BrowserWindow.getAllWindows().find(window => /index\.html|^http:\/\/127\.0\.0\.1:15321\//.test(window.webContents.getURL())).webContents;
            web.send('relay-browser:accounts', { accounts: { ai: { state: 'connected', authenticated: true,
                userId: 'smoke-user', username: 'Linked user', checkedAt: new Date().toISOString() } } });
        });
        await page.locator('[data-station="ai"] [data-station-state]').filter({ hasText: '已登录' }).waitFor();
        assert.match(await page.locator('[data-station="ai"] [data-station-summary]').innerText(), /已绑定 1 个 Key/);
        await page.screenshot({ path: path.join(artifactDir, 'site-account-center.png') });
        const beforeRefresh = (await saved()).revision;
        await importAccount('ai', ['42'], 'selection');
        const beforeUnchangedRefresh = (await saved()).revision;
        assert.ok(beforeUnchangedRefresh >= beforeRefresh);
        await importAccount('ai', ['42'], 'refresh');
        assert.equal((await saved()).revision, beforeUnchangedRefresh, 'Unchanged permission checks must not rewrite encrypted configuration');
        await importAccount('ai', [], 'selection');
        assert.equal((await saved()).providers.find(provider => provider.id === linked[2].id).relayAccount.enabled, false);
        assert.ok((await saved()).providers.filter(provider => provider.relayAccount?.site === 'art').every(provider => provider.relayAccount.enabled !== false));
        assert.match(await page.locator('[data-station="ai"] [data-station-summary]').innerText(), /已绑定 0 个 Key/);
        videoA.catalog.enabled = true;
        videoB.catalog.enabled = true;
        config.models = [videoA, videoB, imageA];
        await refresh();
        await edit('Art remote');
        await app.evaluate(() => { globalThis.apiCatalogSmoke.modelFetchResult = { success: true, models: ['sd2.5-route1', 'unpublished-model'] }; });
        await page.locator('#agentFetchModelsBtn').click();
        await page.waitForFunction(() => document.querySelector('#agentModelFetchStatus').textContent.includes('当前目录可用 1 个'));
        assert.deepEqual((await choices()).map(option => option.value), ['sd2.5-route1']);
        assert.equal(await page.locator('#agentFetchedModelSelect').inputValue(), 'sd2.5-route2');
        assert.equal(await page.locator('#agentFetchedModelSelect option:checked').isDisabled(), true);
        await page.locator('#agentFormSaveBtn').click();
        assert.equal(await form.isVisible(), true);
        assert.match(await page.locator('#agentModelFetchStatus').innerText(), /分组权限/);
        await app.evaluate(() => { globalThis.apiCatalogSmoke.modelFetchResult = { success: false, error: 'Fixture temporary outage' }; });
        await page.locator('#agentFetchModelsBtn').click();
        await page.waitForFunction(() => document.querySelector('#agentModelFetchStatus').textContent.includes('拉取失败'));
        assert.deepEqual((await choices()).map(option => option.value), ['sd2.5-route1']);
        await app.evaluate(() => { globalThis.apiCatalogSmoke.modelFetchResult = { success: true, models: [] }; });
        await page.locator('#agentFetchModelsBtn').click();
        await page.waitForFunction(() => document.querySelector('#agentModelFetchStatus').textContent.includes('没有可用模型'));
        assert.deepEqual(await choices(), []);
        await page.locator('#agentFormKey').fill(fixtureKey + '-changed');
        assert.equal((await choices()).length, 2);
        await app.evaluate(() => { globalThis.apiCatalogSmoke.modelFetchResult = { success: true, models: ['sd2.5-route1', 'sd2.5-route2'] }; });
        await page.locator('#agentFetchModelsBtn').click();
        await page.waitForFunction(() => document.querySelector('#agentModelFetchStatus').textContent.includes('当前目录可用 2 个'));
        for (const [theme, width] of [['dark', 1440], ['light', 820]]) {
            await page.evaluate(theme => {
                document.documentElement.dataset.theme = theme;
                document.documentElement.style.setProperty('--accent', '#ffffff');
                document.documentElement.style.setProperty('--accent-hover', '#ffffff');
            }, theme);
            await snapshot(`manual-fetch-${theme}`, width);
            const contrast = await page.locator('#agentFormSaveBtn').evaluate(button => {
                const style = getComputedStyle(button);
                const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
                    const s = value / 255;
                    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
                }).reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
                const text = luminance(style.color), background = luminance(style.backgroundColor);
                return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
            });
            assert.ok(contrast >= 4.5, `Save button contrast ${contrast} in ${theme}`);
            await form.screenshot({ path: path.join(artifactDir, `api-form-manual-fetch-${theme}.png`) });
        }
        assert.equal(await app.evaluate(() => globalThis.apiCatalogSmoke.fetchModelsCalls), 11);
        assert.ok(requests.length >= 5, 'Real localhost CONFIG requests must be observed');
        assert.equal(JSON.stringify(requests).includes(fixtureKey), false, 'CONFIG server must never receive API keys');
        assert.ok(requests.every(request => !request.headers.authorization && !request.headers['x-api-key']));
        assert.deepEqual(errors, []);
        console.log(`PASS API catalog ${process.env.FLOW_SOURCE_SMOKE === '1' ? 'source' : 'packaged'} desktop smoke: empty API startup prompts despite old skip flags, manual setup and saved-account reload; permission checks on explicit key import and manual lookup; no CONFIG key leakage; desktop and compact layout.`);
    } catch (error) {
        console.error('Renderer errors:', errors);
        if (app) console.error('Early renderer errors:', await app.evaluate(() => globalThis.apiCatalogSmoke.rendererErrors));
        if (page && !page.isClosed()) {
            console.error('CONFIG status:', await page.evaluate(() => window.__flowCanvasGetModelConfigSnapshot?.().status));
            console.error('Fixture requests:', requests.length);
            console.error('Saved providers:', await page.evaluate(async () => (await window.flowCanvas.apiConfig.load()).config.providers
                .map(({ name, model, modelCatalog, endpoint }) => ({ name, model, modelCatalog, endpoint }))));
            await page.screenshot({ path: path.join(artifactDir, 'api-catalog-failure.png') }).catch(() => {});
        }
        throw error;
    } finally {
        await app?.close();
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        assert.ok(profile.startsWith(path.join(os.tmpdir(), 'flow-api-catalog-smoke-')));
        await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
