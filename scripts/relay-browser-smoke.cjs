const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { _electron: electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'corvas-relay-smoke-'));
    let app;
    const servers = [], queries = [];
    let downloadCount = 0, mutations = 0, keyCreations = 0, allowKeyCreation = false;
    const accountKeys = Object.fromEntries(['ai', 'art'].map(site => [site, [1, 2, 3].map(id => ({
        id, user_id: site === 'ai' ? 1 : 'user1', name: `Existing ${site} ${id}`, status: id === 3 ? 2 : 1,
        expired_time: -1, is_active: id === 3 ? 0 : 1, token_key: `sk-${site}FixtureOnly${id}123`
    }))]));
    try {
        const fixture = path.join(profile, 'fixture.mp4');
        const encoded = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=10',
            '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', fixture], { encoding: 'utf8' });
        assert.equal(encoded.status, 0, encoded.stderr);
        const bytes = await fs.readFile(fixture);
        for (const site of ['ai', 'art']) {
            const server = http.createServer(async (req, res) => {
                const url = new URL(req.url, 'http://fixture');
                if (req.method !== 'GET') mutations++;
                if (site === 'ai' && url.pathname.startsWith('/api/')) {
                    res.setHeader('content-type', 'application/json');
                    if (req.headers['new-api-user'] !== '1' || !String(req.headers.cookie || '').includes('imageLoggedIn=1')) { res.statusCode = 401; res.end('{}'); return; }
                    if (url.pathname === '/api/user/self') { res.end(JSON.stringify({ success: true, data: { id: 1, username: 'Image User', status: 1, group: 'default' } })); return; }
                    if (url.pathname === '/api/status') { res.end(JSON.stringify({ success: true, data: { default_use_auto_group: false } })); return; }
                    if (url.pathname === '/api/user/self/groups') { res.end(JSON.stringify({ success: true, data: { default: { desc: 'Default', ratio: 1 } } })); return; }
                    if (/^\/api\/token\/\d+\/key$/.test(url.pathname)) {
                        res.end(JSON.stringify({ success: true, data: { key: `aiFixtureOnly${url.pathname.split('/')[3]}123` } })); return;
                    }
                    if (req.method === 'POST' && url.pathname === '/api/token/') {
                        if (!allowKeyCreation || accountKeys.ai.length) { res.statusCode = 500; res.end('{}'); return; }
                        const chunks = [];
                        for await (const chunk of req) chunks.push(chunk);
                        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                        assert.equal(body.name, 'Corvas');
                        assert.equal(body.group, 'default');
                        keyCreations++;
                        accountKeys.ai.push({ id: 9, user_id: 1, status: 1, expired_time: -1, name: body.name, group: body.group, key: 'masked***' });
                        res.end(JSON.stringify({ success: true, data: null })); return;
                    }
                    res.end(JSON.stringify({ success: true, data: { items: accountKeys.ai, total: accountKeys.ai.length } })); return;
                }
                if (url.pathname === '/api/v1/user/profile' || url.pathname === '/api/v1/tokens') {
                    res.setHeader('content-type', 'application/json');
                    if (req.headers.authorization !== `Bearer ${site}-fixture`) { res.statusCode = 401; res.end('{}'); return; }
                    if (url.pathname.endsWith('/profile')) {
                        res.end(JSON.stringify({ id: 'user1', username: `${site} User`, is_active: 1 })); return;
                    }
                    if (req.method === 'POST') {
                        res.statusCode = 500; res.end('{}'); return;
                    }
                    res.end(JSON.stringify({ data: accountKeys[site] })); return;
                }
                if (url.pathname === '/video.mp4') {
                    downloadCount++; res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': bytes.length }); res.end(bytes); return;
                }
                if (url.pathname === '/api/v1/task_logs') {
                    queries.push({ site, query: url.search });
                    res.setHeader('content-type', 'application/json');
                    if (req.headers.authorization !== `Bearer ${site}-fixture`) { res.statusCode = 401; res.end('{}'); return; }
                    res.end(JSON.stringify({ data: [{ log_id: 'log1', task_id: 'task1', user_id: 'user1', model: 'fixture', is_completed: 1,
                        preview_urls: [`http://127.0.0.1:${server.address().port}/video.mp4?signature=private`] }], total: 1 })); return;
                }
                res.setHeader('content-type', 'text/html; charset=utf-8');
                res.end(`<html><body style="background:#fff;color:#222;font:16px sans-serif;padding:40px"><h1>${site} 原站页面</h1>
                    <button id="login" onclick="${site === 'ai' ? "document.cookie='imageLoggedIn=1;path=/';" : `${site === 'art' ? 'sessionStorage' : 'localStorage'}.setItem('token','${site}-fixture');sessionStorage.setItem('user','{&quot;id&quot;:&quot;user1&quot;}');`}location.href='/dashboard'">登录</button>
                    <a id="download" href="/video.mp4?signature=private" download="result.mp4">下载视频</a>
                    <script>if('${site}'==='ai'&&document.cookie.includes('imageLoggedIn=1')) fetch('/api/user/self',{headers:{'New-Api-User':'1'}});if(location.pathname==='/task-logs') fetch('/api/v1/task_logs?page=1&per_page=20&start_date=2026-10-07&end_date=2026-10-07',{headers:{Authorization:'Bearer '+localStorage.getItem('token')}}).then(r=>r.json()).then(()=>document.body.dataset.ready='yes')</script>
                    </body></html>`);
            });
            await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); servers.push(server);
        }
        const node = { id: 'node1', kind: 'op', nodeType: 'video', config: { prompt: 'original' }, width: 320, height: 180 };
        await fs.writeFile(path.join(profile, 'board.json'), JSON.stringify({ activeGroupId: 'current', items: [], connections: [],
            folderGroups: [{ id: 'original', savedItems: [node], connections: [] }, { id: 'current', savedItems: [], connections: [] }] }));
        const env = { ...process.env, RELAY_SMOKE_PROFILE: profile,
            RELAY_SMOKE_AI: `http://127.0.0.1:${servers[0].address().port}`,
            RELAY_SMOKE_ART: `http://127.0.0.1:${servers[1].address().port}` };
        delete env.ELECTRON_RUN_AS_NODE;
        const launch = () => electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, 'relay-browser-smoke-entry.cjs')], env });
        app = await launch();
        const page = await app.firstWindow();
        const errors = []; page.on('pageerror', error => errors.push(error.message));
        await page.locator('[data-site="art"]').waitFor();
        await fs.mkdir(path.join(__dirname, '../output/playwright'), { recursive: true });
        await page.screenshot({ path: path.join(__dirname, '../output/playwright/relay-picker.png') });
        assert.equal(await page.locator('#records, #panel').count(), 0, 'no duplicate station task UI');
        const inSite = async (site, script) => app.evaluate(async (_electron, { site, script }) => {
            const web = global.relaySmoke.views.get(site).webContents;
            if (web.isLoading()) await new Promise(resolve => web.once('did-finish-load', resolve));
            return web.executeJavaScript(script);
        }, { site, script });
        for (const site of ['ai', 'art']) {
            if (site === 'ai') {
                await app.evaluate(() => global.relaySmoke.open({ site: 'ai', destination: 'login', login: true }));
                assert.equal(await inSite(site, 'location.pathname'), '/sign-in');
                await app.evaluate(async () => {
                    await global.relaySmoke.open({ site: 'ai', destination: 'register', login: true });
                    await global.relaySmoke.checkAccount();
                    await global.relaySmoke.checkAccount();
                });
                assert.equal(await inSite(site, 'location.pathname'), '/sign-up', 'Automatic checks preserve the requested registration page');
                await inSite(site, "document.body.dataset.typedDraft='keep-registration-input'");
                await app.evaluate(() => global.relaySmoke.open({ site: 'ai', destination: 'register', login: true }));
                assert.equal(await inSite(site, 'document.body.dataset.typedDraft'), 'keep-registration-input', 'Reopening registration keeps the existing form');
            } else {
                await page.locator('#switch').click();
                await page.locator(`[data-site="${site}"]`).click();
            }
            await inSite(site, "document.getElementById('login').click()");
            await page.locator('#connect[data-state="connected"]').waitFor();
            await page.locator('#connect').click();
            await page.locator('#connect[data-state="connected"]').waitFor();
            assert.equal(accountKeys[site].length, 3, 'Importing existing keys must not create a dedicated key');
            if (site === 'ai') {
                assert.equal(await inSite(site, "localStorage.getItem('token')"), null, 'New API authentication comes from its own HTTP session');
                await app.evaluate(() => global.relaySmoke.open({ site: 'ai', destination: 'keys' }));
                assert.equal(await inSite(site, 'location.pathname'), '/keys');
                continue;
            }
            await page.locator('#logs').click();
            await inSite(site, "document.getElementById('download').click()");
            await page.getByText('视频已导入画布', { exact: true }).waitFor();
            assert.equal(await inSite(site, 'typeof window.relayBrowser'), 'undefined');
            const board = JSON.parse(await fs.readFile(path.join(profile, 'board.json')));
            assert.equal(board.folderGroups[0].savedItems.length, 1);
            assert.ok(board.folderGroups[0].savedItems[0].filePath);
            assert.equal(board.folderGroups[1].savedItems.length, site === 'art' ? 0 : 1);
            assert.doesNotMatch(JSON.stringify(board), /private|signature|preview_urls/);
        }
        await app.evaluate(() => global.relaySmoke.open({ site: 'art', taskId: 'task1', clientTaskId: 'original-task' }));
        await page.locator('#task-label').filter({ hasText: 'task1' }).waitFor();
        await inSite('art', 'document.body.textContent');
        for (let i = 0; i < 50 && !queries.some(entry => entry.query.includes('task_id=task1')); i++) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.ok(queries.some(entry => entry.site === 'art' && entry.query.includes('task_id=task1') && !entry.query.includes('start_date')), JSON.stringify(queries));
        await inSite('art', "document.getElementById('download').click()");
        await page.getByText('视频已导入画布', { exact: true }).waitFor();
        const board = JSON.parse(await fs.readFile(path.join(profile, 'board.json')));
        assert.equal(board.folderGroups[0].savedItems.length, 1);
        await app.evaluate(() => global.relaySmoke.window.setContentSize(640, 600));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        const view = await app.evaluate(async () => {
            const browser = global.relaySmoke, view = browser.views.get('art');
            return { bounds: view.getBounds(), width: browser.window.getContentSize()[0],
                png: (await view.webContents.capturePage()).toPNG().toString('base64') };
        });
        assert.equal(view.bounds.width, view.width, 'station page retains the full browser width');
        await fs.writeFile(path.join(__dirname, '../output/playwright/relay-original-site.png'), Buffer.from(view.png, 'base64'));
        await page.screenshot({ path: path.join(__dirname, '../output/playwright/relay-connected-toolbar.png') });
        await page.locator('#clear-task').click();
        assert.equal(await page.locator('#clear-task').isVisible(), false);
        assert.deepEqual(await app.evaluate(() => global.relayRevealed), []);
        const reopenedPromise = app.waitForEvent('window');
        await app.evaluate(async () => {
            const window = global.relaySmoke.window;
            await new Promise(resolve => { window.once('closed', resolve); window.close(); });
            if (Object.keys(global.relayStates.at(-1).accounts).length) throw new Error('Closed browser still reports a verified login');
            await global.relaySmoke.open({ site: 'ai' });
        });
        const reopened = await reopenedPromise;
        await reopened.locator('#connect[data-state="connected"]').waitFor();
        assert.equal(accountKeys.ai.length, 3, 'Saved image login is reused after closing the browser');
        assert.equal(Object.values(accountKeys).reduce((count, keys) => count + keys.length, 0), 6);
        const linked = await app.evaluate(() => global.relayAccountStore.load().config.providers);
        assert.equal(linked.length, 4);
        assert.equal(linked[0].endpoint, 'https://ai.ravenhash.org/v1');
        assert.equal(linked[0].capability, 'image');
        assert.equal(linked[2].endpoint, 'https://art.ravenhash.org/v1');
        assert.ok(linked.every(provider => ['1', '2'].includes(provider.relayAccount.tokenId)));
        accountKeys.ai[1].status = 2;
        const invalidated = await app.evaluate(() => global.relaySmoke.refresh('ai'));
        assert.equal(invalidated.accounts.ai.linkedCount, 1);
        assert.equal(invalidated.accounts.ai.unavailableCount, 1);
        const inactive = await app.evaluate(() => global.relayAccountStore.load().config.providers.find(provider =>
            provider.relayAccount.site === 'ai' && provider.relayAccount.tokenId === '2'));
        assert.equal(inactive.relayAccount.enabled, false);
        accountKeys.ai[1].status = 1;
        await app.evaluate(() => global.relaySmoke.refresh('ai'));
        assert.equal(await app.evaluate(() => global.relaySmoke.snapshot().accounts.ai.linkedCount), 2,
            'A selected Key resumes when the website enables it again');
        await app.evaluate(async () => { global.relayNextSelection = null; await global.relaySmoke.checkAccount(true); });
        assert.equal(await app.evaluate(() => global.relaySmoke.snapshot().accounts.ai.linkedCount), 2);
        await app.evaluate(async () => { global.relayNextSelection = []; await global.relaySmoke.checkAccount(true); });
        assert.equal(await app.evaluate(() => global.relaySmoke.snapshot().accounts.ai.state), 'signed-in');
        await app.evaluate(() => global.relaySmoke.refresh('ai'));
        assert.equal(await app.evaluate(() => global.relaySmoke.snapshot().accounts.ai.linkedCount), 0,
            'An explicitly unselected Key is never reimported by automatic refresh');
        assert.equal(await app.evaluate(() => global.relayAccountStore.load().config.providers.filter(provider =>
            provider.relayAccount.site === 'art' && provider.relayAccount.enabled !== false).length), 2,
        'Unbinding AI Keys preserves the other station');
        await app.evaluate(() => global.relaySmoke.checkAccount(true));
        assert.equal(await app.evaluate(() => global.relaySmoke.snapshot().accounts.ai.linkedCount), 2);
        await inSite('ai', "document.cookie='imageLoggedIn=;path=/;max-age=0'");
        assert.equal((await app.evaluate(() => global.relaySmoke.refresh('ai'))).accounts.ai.state, 'signed-out');
        await inSite('ai', "document.cookie='imageLoggedIn=1;path=/'");
        assert.equal((await app.evaluate(() => global.relaySmoke.refresh('ai'))).accounts.ai.state, 'connected',
            'A renewed cookie for the same user is accepted without restarting the application');
        assert.doesNotMatch(JSON.stringify(await app.evaluate(() => global.relaySelections)), /FixtureOnly|token_key|apiKey/);
        const encrypted = await fs.readFile(path.join(profile, 'data/api-config.v1.json'), 'utf8');
        assert.equal(JSON.parse(encrypted).format, 'safe-storage');
        assert.doesNotMatch(encrypted, /FixtureOnly123|art-fixture|cart-fixture/);
        await app.close();
        app = await launch();
        const restarted = await app.firstWindow();
        await restarted.locator('#connect[data-state="connected"]').waitFor();
        assert.equal(await app.evaluate(() => global.relaySmoke.site), 'ai');
        assert.equal(accountKeys.ai.length, 3, 'Application restart restores the saved session without creating another key');
        await restarted.locator('#switch').click();
        await restarted.locator('[data-site="art"]').click();
        await restarted.locator('#connect[data-state="connected"]').waitFor();
        assert.equal(accountKeys.art.length, 3, 'Video sessionStorage survives application restart');
        assert.equal(await inSite('art', "sessionStorage.getItem('token')"), 'art-fixture');
        assert.equal(await inSite('art', "localStorage.getItem('token')"), null);
        const sessionFile = await fs.readFile(path.join(profile, 'relay-sessions.v1.json'), 'utf8');
        assert.doesNotMatch(sessionFile, /art-fixture|imageLoggedIn|cart-fixture/);
        await inSite('art', 'sessionStorage.clear(); localStorage.clear();');
        await app.evaluate(() => global.relaySmoke.saveSession('art'));
        await app.evaluate(() => global.relaySmoke.open({ site: 'ai' }));
        await inSite('ai', "document.cookie='imageLoggedIn=;path=/;max-age=0';fetch('/api/user/auth/logout',{method:'POST',headers:{'New-Api-User':'1'}})");
        await app.close(); app = await launch();
        const loggedOut = await app.firstWindow();
        await loggedOut.locator('#connect[data-state="signed-out"]').waitFor();
        assert.equal(await inSite('ai', "document.cookie.includes('imageLoggedIn=1')"), false);
        await loggedOut.locator('#switch').click();
        await loggedOut.locator('[data-site="art"]').click();
        await loggedOut.locator('#connect[data-state="signed-out"]').waitFor();
        assert.equal(await inSite('art', "sessionStorage.getItem('token')"), null);
        accountKeys.ai = [];
        allowKeyCreation = true;
        await app.evaluate(async () => {
            global.relayNextSelection = { create: true };
            await global.relaySmoke.open({ site: 'ai', destination: 'register', login: true });
        });
        assert.equal(keyCreations, 0, 'Opening registration never creates an API Key');
        await inSite('ai', "document.getElementById('login').click()");
        await loggedOut.locator('#connect[data-state="connected"]').waitFor();
        assert.equal(keyCreations, 1);
        assert.equal(accountKeys.ai[0].name, 'Corvas');
        const created = await app.evaluate(() => global.relayAccountStore.load().config.providers.find(provider =>
            provider.relayAccount.site === 'ai' && provider.relayAccount.tokenId === '9'));
        assert.equal(created.relayAccount.enabled, true);
        assert.equal(created.apiKey, 'sk-aiFixtureOnly9123');
        assert.doesNotMatch(await fs.readFile(path.join(profile, 'relay-browser.json'), 'utf8'), /aiFixtureOnly|apiKey/);
        await app.evaluate(async () => { global.relayNextSelection = { create: true }; await global.relaySmoke.checkAccount(true); });
        assert.equal(keyCreations, 1, 'A repeated confirmation cannot create a second Key');
        await app.close(); app = await launch();
        await (await app.firstWindow()).locator('#connect[data-state="connected"]').waitFor();
        assert.equal(keyCreations, 1, 'Application restart restores the selected Key without creating another one');
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ ok: true, downloadCount, mutations, keyCreations, originalSiteUI: true, originalNodeRestored: true, separateSites: true }));
    } finally {
        await app?.close();
        for (const server of servers) await new Promise(resolve => server.close(resolve));
        await fs.rm(profile, { recursive: true, force: true });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
