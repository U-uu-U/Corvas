const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SITES, relaySite, publicTask, findLocalTask } = require('./relay-browser-contract.cjs');
const { createRelayImporter } = require('./relay-browser-import.cjs');
const { GenerationRecoveryStore } = require('./generation-recovery-store.cjs');
const { RelayBrowser } = require('./relay-browser.cjs');

test('site detection uses exact origins; duplicate task numbers stay on their own site', () => {
    assert.equal(relaySite('https://art.ravenhash.org/v1/videos'), 'art');
    assert.equal(relaySite('https://art.ravenhash.org.attacker.test/v1'), null);
    assert.equal(relaySite('https://ai.ravenhash.org:8443'), null);
    const records = ['art', 'ai'].map(site => ({ clientTaskId: site, kind: 'video', taskId: 'task_1', endpoint: SITES[site].origin }));
    assert.equal(findLocalTask(records, 'ai', 'task_1').clientTaskId, 'ai');
    assert.equal(findLocalTask(records, 'art', 'task_1', 'ai'), null);
    assert.equal(findLocalTask([...records, { ...records[0], clientTaskId: 'duplicate' }], 'art', 'task_1'), null);
});

test('task summaries exclude upstream addresses, raw errors, credentials and prices', () => {
    const input = { log_id: 'log1', task_id: 'task1', model: 'video', is_completed: 1,
        preview_urls: ['https://private-upstream/video?token=private'], cost: 0.5, channel_name: 'private', token_key: 'secret' };
    const result = publicTask(input);
    assert.equal(result.count, 1);
    assert.equal(result.status, 'completed');
    assert.doesNotMatch(JSON.stringify(result), /private|secret|cost|channel|preview_urls/);
    assert.equal(publicTask({ ...input, is_completed: 0 }).count, 0);
    assert.equal(publicTask({ ...input, error_message: 'upstream failure' }).count, 0);
});

test('retired browser preferences reopen the current picker and retain historical task identity', () => {
    const browser = Object.create(RelayBrowser.prototype);
    Object.assign(browser, { sites: SITES, site: null, preferences: { site: 'cart' }, accountStates: new Map() });
    assert.equal(browser.snapshot().site, null);
    assert.equal(Object.hasOwn(SITES, 'cart'), false);
    assert.equal(relaySite('https://cart.ravenhash.org/v1'), 'cart');
    browser.preferences.site = 'art';
    assert.equal(browser.snapshot().site, null);
    assert.equal(relaySite('https://art.ravenhash.org/v1'), 'art');
});

test('New API downloads match one owned successful task and preserve the original project', async () => {
    const browser = Object.create(RelayBrowser.prototype);
    const task = { id: 9, task_id: 'task_video', user_id: 7, status: 'SUCCESS', result_url: 'https://media.test/result.mp4',
        properties: { origin_model_name: 'sd2.5-n' }, submit_time: 1792406000 };
    let rows = [task], prepared;
    const web = { isDestroyed: () => false, getURL: () => 'https://ai.ravenhash.org/usage-logs/task',
        session: { fetch: async (url, init) => {
            assert.equal(init.headers['New-Api-User'], '7');
            assert.equal(init.headers.Authorization, undefined, 'cookie login must not invent a bearer credential');
            return Response.json({ success: true, data: url.endsWith('/user/self') ? { id: 7 } : { items: rows } });
        } } };
    Object.assign(browser, { sites: SITES, views: new Map([['ai', { webContents: web }]]),
        capturedAuth: new Map(), capturedUserId: new Map([['ai', '7']]), importer: { prepare: value => { prepared = value; return value; } } });
    const result = await browser.matchTask('ai', '', [task.result_url], { taskId: task.task_id, clientTaskId: 'original' }, 'project1');
    assert.equal(result.projectId, 'project1');
    assert.equal(prepared.clientTaskId, 'original');
    assert.equal(prepared.task.model, 'sd2.5-n');
    for (const invalid of [[{ ...task, user_id: 8 }], [{ ...task, status: 'FAILURE' }], [task, { ...task, id: 10 }]]) {
        rows = invalid;
        assert.equal(await browser.matchTask('ai', '', [task.result_url], null, 'project1'), null);
    }
});

test('New API download matching keeps the visible task page instead of always querying the first hundred tasks', async () => {
    const browser = Object.create(RelayBrowser.prototype);
    let searched;
    const web = { isDestroyed: () => false, getURL: () => 'https://ai.ravenhash.org/usage-logs/task', session: { fetch: async (url) => {
        if (url.endsWith('/user/self')) return Response.json({ success: true, data: { id: 7 } });
        searched = new URL(url).searchParams;
        return Response.json({ success: true, data: { items: searched.get('p') === '3' && searched.get('page_size') === '50'
            ? [{ id: 123, user_id: 7, task_id: 'task_old', status: 'SUCCESS', result_url: 'https://media.test/old.mp4',
                submit_time: 1792406000, properties: { origin_model_name: 'video' } }] : [] } });
    } } };
    Object.assign(browser, { sites: SITES, views: new Map([['ai', { webContents: web }]]),
        capturedAuth: new Map(), capturedUserId: new Map([['ai', '7']]), importer: { prepare: value => value } });
    const result = await browser.matchTask('ai', '?p=3&page_size=50', ['https://media.test/old.mp4'], null, 'project1');
    assert.equal(result.task.taskId, 'task_old');
    assert.equal(searched.get('p'), '3');
    await browser.matchTask('ai', '?p=3&page_size=50', ['https://media.test/old.mp4'], { taskId: 'task_old' }, 'project1');
    assert.equal(searched.get('p'), '1');
    assert.equal(searched.get('task_id'), 'task_old');
});

test('website destinations use fixed station routes and reject arbitrary or unavailable pages', async t => {
    const h = accountFixture(t), routes = [];
    Object.assign(h.browser, { window: { isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {} },
        layout() {}, navigate: async route => routes.push(route), checkAccount: async () => {}, send() {} });
    for (const destination of ['logs', 'home', 'login', 'register', 'keys']) await h.browser.open({ destination });
    assert.deepEqual(routes, ['/usage-logs/task', '/dashboard', '/sign-in', '/sign-up', '/keys']);
    await assert.rejects(h.browser.open({ destination: 'https://other.test' }), /站点页面无效/);
    await assert.rejects(h.browser.open({ site: 'art', destination: 'register' }), /暂未配置/);
});

test('reopening the current auth page preserves form input instead of loading the page again', async t => {
    const h = accountFixture(t), loads = [];
    h.browser.navigate = RelayBrowser.prototype.navigate;
    h.web.getURL = () => 'https://ai.ravenhash.org/sign-up?redirect=%2Fdashboard';
    h.web.loadURL = async url => { loads.push(url); };
    await h.browser.navigate('/sign-up', { reuseCurrent: true });
    assert.deepEqual(loads, []);
    await h.browser.navigate('/sign-in', { reuseCurrent: true });
    assert.deepEqual(loads, ['https://ai.ravenhash.org/sign-in']);
});

function accountFixture(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-account-state-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const h = { time: 1000000, status: 200, userId: '7', calls: [], deliveries: [], selections: 0,
        selection: null, linked: [], tokens: [{ id: 1, user_id: 7, status: 1, key: 'masked', group: 'image', expired_time: -1 }] };
    const web = { isDestroyed: () => false, getURL: () => 'https://ai.ravenhash.org/dashboard', session: {
        fetch: async (url, init) => {
            h.calls.push({ url, init });
            if (h.status !== 200) return new Response('{}', { status: h.status });
            if (url.endsWith('/api/user/self')) return Response.json({ success: true,
                data: { id: Number(h.userId), username: `User ${h.userId}`, status: 1 } });
            if (/\/api\/token\/\d+\/key$/.test(url)) return Response.json({ success: true, data: { key: `fixtureSecret${url.split('/').at(-2)}` } });
            return Response.json({ success: true, data: { items: h.tokens, total: h.tokens.length } });
        }
    } };
    const browser = new RelayBrowser({ directory, now: () => h.time,
        sites: { ...SITES, ai: { ...SITES.ai, active: true } },
        getLinkedAccounts: (_site, userId) => h.linked.filter(account => account.userId === userId),
        onSelectAccounts: async () => { h.selections++; return h.selection; },
        onAccount: async value => {
            h.deliveries.push(value);
            const existing = h.linked.filter(account => account.userId === value.userId);
            h.linked = h.linked.filter(account => account.userId !== value.userId);
            for (const tokenId of new Set([...existing.map(account => account.tokenId), ...value.tokenIds])) {
                const previous = existing.find(account => account.tokenId === tokenId);
                if (value.mode === 'refresh' && !value.tokenIds.includes(tokenId)) { h.linked.push(previous); continue; }
                const selected = value.tokenIds.includes(tokenId);
                h.linked.push({ tokenId, userId: value.userId, selected,
                    enabled: selected && !value.unavailableTokens.some(token => token.id === tokenId) });
            }
        } });
    browser.site = 'ai'; browser.views.set('ai', { webContents: web });
    browser.capturedUserId.set('ai', h.userId);
    browser.preferences.keyPickerSeen = { ai: h.userId };
    browser.saveSession = async () => {};
    browser.navigate = async route => { h.navigation = route; };
    h.browser = browser;
    h.web = web;
    return h;
}

test('temporary account failures retry automatically without caching the failed authentication check', async t => {
    const h = accountFixture(t);
    h.status = 503;
    await h.browser.checkAccount();
    assert.equal(h.browser.accountAuth.has('ai'), false);
    h.status = 200;
    await h.browser.checkAccount();
    assert.equal(h.calls.length, 1, 'automatic failures are throttled');
    h.time += 10000;
    await h.browser.checkAccount();
    assert.equal(h.calls.length, 3);
    assert.equal(h.browser.snapshot().accounts.ai.state, 'signed-in');
    assert.equal(h.browser.snapshot().accounts.ai.authenticated, true);
    assert.equal(h.browser.snapshot().accounts.ai.userId, '7');
    assert.equal(h.browser.snapshot().accounts.ai.checkedAt, new Date(h.time).toISOString());
});

test('cookie authentication is revalidated after TTL and a fresh login for the same user can recover', async t => {
    const h = accountFixture(t);
    await h.browser.checkAccount();
    const calls = h.calls.length;
    h.status = 401;
    h.time += 59999;
    await h.browser.checkAccount();
    assert.equal(h.calls.length, calls);
    h.time++;
    await h.browser.checkAccount();
    assert.equal(h.browser.snapshot().accounts.ai.state, 'signed-out');
    assert.equal(h.browser.snapshot().accounts.ai.authenticated, false);
    assert.equal(h.browser.snapshot().accounts.ai.errorCode, 'RELAY_AUTH_EXPIRED');
    assert.equal(h.browser.accountAuth.has('ai'), false);
    h.status = 200; h.time += 10000;
    await h.browser.checkAccount();
    assert.equal(h.browser.snapshot().accounts.ai.state, 'signed-in');
    assert.equal(h.browser.loggedOutSites.has('ai'), false);
});

test('refresh synchronizes only previously selected keys and reports revoked keys without inventing a binding', async t => {
    const h = accountFixture(t);
    h.linked = [{ userId: '7', tokenId: '1' }, { userId: '7', tokenId: '2' }, { userId: '7', tokenId: '3' }];
    h.tokens.push({ ...h.tokens[0], id: 2, status: 2 }, { ...h.tokens[0], id: 4 });
    const snapshot = await h.browser.refresh('ai');
    assert.equal(h.selections, 0);
    assert.equal(h.deliveries.length, 1);
    const value = h.deliveries[0];
    assert.equal(value.mode, 'refresh');
    assert.deepEqual(value.tokenIds, ['1', '2', '3']);
    assert.deepEqual(value.accounts.map(account => account.tokenId), ['1']);
    assert.deepEqual(value.unavailableTokens.map(token => token.id), ['2', '3']);
    assert.equal(snapshot.accounts.ai.linkedCount, 1);
    assert.equal(snapshot.accounts.ai.unavailableCount, 2);
    assert.equal(snapshot.accounts.ai.availableKeyCount, 2);
    assert.equal(h.calls.some(call => call.url.endsWith('/4/key')), false);
    h.tokens[1].status = 1;
    const restored = await h.browser.refresh('ai');
    assert.equal(restored.accounts.ai.linkedCount, 2, 'a selected but suspended Key is rechecked and restored');
});

test('empty explicit selection is delivered as unbind while cancel preserves all saved keys', async t => {
    const h = accountFixture(t);
    h.linked = [{ userId: '7', tokenId: '1' }];
    await h.browser.checkAccount(true);
    assert.equal(h.deliveries.length, 0);
    assert.equal(h.browser.snapshot().accounts.ai.linkedCount, 1);
    h.selection = [];
    await h.browser.checkAccount(true);
    assert.deepEqual(h.deliveries[0], { mode: 'selection', site: 'ai', userId: '7', accounts: [], tokenIds: [], unavailableTokens: [] });
    assert.equal(h.browser.snapshot().accounts.ai.linkedCount, 0);
    assert.equal(h.browser.snapshot().accounts.ai.state, 'signed-in');
    await h.browser.refresh('ai');
    assert.equal(h.browser.snapshot().accounts.ai.linkedCount, 0, 'unselected Keys stay unbound');
});

test('API synchronization failures retain a verified website identity without treating a failed login as authenticated', async t => {
    const h = accountFixture(t);
    h.linked = [{ userId: '7', tokenId: '1' }];
    h.browser.onAccount = async () => { throw new Error('local save failed'); };
    const state = (await h.browser.refresh('ai')).accounts.ai;
    assert.equal(state.state, 'error');
    assert.equal(state.authenticated, true);
    assert.equal(state.userId, '7');
    assert.equal(state.username, 'User 7');
    h.status = 503;
    const failed = (await h.browser.refresh('ai')).accounts.ai;
    assert.equal(failed.state, 'error');
    assert.equal(failed.authenticated, false);
    assert.equal(failed.userId, undefined);
});

test('website authentication stays known when listing API Keys fails after a valid profile', async t => {
    const h = accountFixture(t);
    const fetch = h.web.session.fetch;
    h.web.session.fetch = (url, init) => url.includes('/api/token/') ? Promise.resolve(new Response('{}', { status: 503 })) : fetch(url, init);
    const state = (await h.browser.refresh('ai')).accounts.ai;
    assert.equal(state.state, 'error');
    assert.equal(state.authenticated, true);
    assert.equal(state.userId, '7');
});

test('manual key-selection intent survives the required website login', async t => {
    const h = accountFixture(t);
    h.linked = [{ userId: '7', tokenId: '1' }];
    h.browser.capturedUserId.clear();
    await h.browser.checkAccount(true);
    assert.equal(h.navigation, '/sign-in');
    h.browser.capturedUserId.set('ai', '7');
    await h.browser.checkAccount();
    assert.equal(h.selections, 1, 'previously linked users still receive their requested key picker');
});

test('registration stays on the original signup page and resumes Key selection after authentication', async t => {
    const h = accountFixture(t);
    h.browser.capturedUserId.clear();
    Object.assign(h.browser, { window: { isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {} }, layout() {}, send() {} });
    h.browser.focus = { site: 'ai', taskId: 'old-task' };
    await h.browser.open({ site: 'ai', login: true, destination: 'register' });
    await h.browser.accountChecks.get('ai');
    assert.equal(h.navigation, '/sign-up');
    assert.equal(h.browser.focus, null);
    assert.equal(h.browser.accountSelectionPending.has('ai'), true);
    await h.browser.checkAccount();
    assert.equal(h.navigation, '/sign-up', 'signed-out polling must not replace registration with sign-in');
    h.browser.capturedUserId.set('ai', '7');
    await h.browser.checkAccount();
    assert.equal(h.selections, 1);
    assert.equal(h.browser.accountEntryDestinations.has('ai'), false);
});

test('an earlier manual login check cannot override a later registration request', async t => {
    const h = accountFixture(t);
    Object.assign(h.browser, { window: { isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {} }, layout() {}, send() {} });
    let release;
    h.browser.readAccountAuth = () => new Promise(resolve => { release = resolve; });
    const pending = h.browser.checkAccount(true);
    await h.browser.open({ site: 'ai', login: true, destination: 'register' });
    assert.equal(h.navigation, '/sign-up');
    release(''); await pending;
    assert.equal(h.navigation, '/sign-up');
});

test('an empty New API account creates a canvas Key only after an explicit selection confirmation', async t => {
    const h = accountFixture(t);
    h.tokens = [];
    let creates = 0;
    h.browser.createAccount = async options => {
        creates++;
        assert.equal(options.site, 'ai');
        assert.equal(await options.stillCurrent(), true);
        assert.equal(h.browser.snapshot().accounts.ai.state, 'connecting');
        assert.equal(h.browser.snapshot().accounts.ai.message, '正在创建画布专用 Key');
        return { site: 'ai', userId: '7', tokenId: '9', username: 'User 7', tokenName: 'Corvas', apiKey: 'sk-fixtureCreatedOnly' };
    };
    await h.browser.checkAccount();
    assert.equal(creates, 0, 'routine login checks never create a Key');
    await h.browser.checkAccount(true);
    assert.equal(creates, 0, 'canceling the picker does not create a Key');
    h.selection = { create: true };
    await h.browser.checkAccount(true);
    assert.equal(creates, 1);
    assert.equal(h.deliveries.length, 1);
    assert.equal(h.deliveries[0].mode, 'selection');
    assert.deepEqual(h.deliveries[0].tokenIds, ['9']);
    assert.equal(h.browser.snapshot().accounts.ai.linkedCount, 1);
    assert.equal(h.browser.snapshot().accounts.ai.availableKeyCount, 1);
});

test('a create confirmation cannot create a second Key when the account already has one', async t => {
    const h = accountFixture(t);
    h.selection = { create: true };
    let creates = 0;
    h.browser.createAccount = async () => { creates++; throw new Error('must not call'); };
    await h.browser.checkAccount(true);
    assert.equal(creates, 0);
    assert.equal(h.deliveries.length, 0);
    assert.match(h.browser.snapshot().accounts.ai.message, /已有 API Key/);
    assert.equal(h.browser.snapshot().accounts.ai.authenticated, true);
});

test('pending Key creation persists metadata only and a successful manual Corvas binding clears it', async t => {
    const h = accountFixture(t);
    const state = h.browser.keyCreationState('ai');
    state.set('7', { name: 'Corvas', pending: true, startedAt: '2026-10-25T12:00:00.000Z', apiKey: 'sk-must-not-persist' });
    assert.deepEqual(state.get('7'), { name: 'Corvas', pending: true, startedAt: '2026-10-25T12:00:00.000Z' });
    assert.doesNotMatch(fs.readFileSync(h.browser.preferenceFile, 'utf8'), /must-not-persist|apiKey/);
    const restored = new RelayBrowser({ directory: h.browser.directory });
    assert.deepEqual(restored.keyCreationState('ai').get('7'), state.get('7'));
    h.tokens[0].name = 'Corvas'; h.selection = ['1'];
    await h.browser.checkAccount(true);
    assert.equal(state.get('7'), null);
});

test('an account change during verification cannot overwrite the newer website identity', async t => {
    const h = accountFixture(t);
    const fetch = h.web.session.fetch;
    let release;
    const barrier = new Promise(resolve => { release = resolve; });
    h.web.session.fetch = async (...args) => { const result = await fetch(...args); await barrier; return result; };
    const pending = h.browser.checkAccount();
    await new Promise(resolve => setImmediate(resolve));
    h.browser.capturedUserId.set('ai', '8');
    h.browser.accountStates.set('ai', { state: 'signed-in', userId: '8' });
    release(); await pending;
    assert.equal(h.browser.snapshot().accounts.ai.userId, '8');
    assert.equal(h.deliveries.length, 0);
    assert.equal(h.browser.accountAuth.has('ai'), false);
});

async function setup(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-import-test-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const { AgentBoardService } = await import('./agent-board-service.mjs');
    const { installGenerationRecoveryBoard } = await import('./generation-recovery-board.mjs');
    const original = { id: 'video-node', kind: 'op', nodeType: 'video', config: { prompt: 'retained' }, width: 320, height: 180 };
    let state = { activeGroupId: 'current', items: [], connections: [], folderGroups: [
        { id: 'original', savedItems: [original], connections: [], defaultSaveFolder: directory },
        { id: 'current', savedItems: [], connections: [], defaultSaveFolder: directory }
    ] };
    const store = { load: () => structuredClone(state), save: value => { state = value; return true; } };
    const board = new AgentBoardService({ store });
    const recoveryStore = new GenerationRecoveryStore(path.join(directory, 'recovery'));
    recoveryStore.update('client1', { kind: 'video', taskId: 'task1', projectId: 'original', nodeId: 'video-node',
        endpoint: SITES.art.origin, model: 'video', prompt: 'retained' });
    const bridge = { recoveryStore, activeGenerationRequests: new Map(), _rememberResult(request, result) {
        recoveryStore.update(request.clientTaskId, { kind: request.kind, endpoint: request.providerConfig.endpoint,
            projectId: request.projectId, nodeId: request.nodeId, result });
    } };
    installGenerationRecoveryBoard(bridge, board);
    const importer = createRelayImporter({ bridge, store, board, getSaveDir: () => directory });
    const task = { logId: 'log1', taskId: 'task1', model: 'video' };
    const prepare = (site = 'art', accountId = 'user1') => importer.prepare({ site, task, accountId, index: 0 });
    const video = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypisom000000000000000')]);
    return { board, bridge, importer, prepare, video };
}

test('import restores original project/node; repeated import reuses file and node', async t => {
    const h = await setup(t);
    const context = h.prepare();
    assert.equal(context.request.projectId, 'original');
    fs.writeFileSync(context.filePath, h.video);
    await h.importer.finish(context, context.filePath);
    const again = h.prepare();
    assert.equal(again.existingPath, context.filePath);
    await h.importer.finish(again, again.existingPath);
    assert.equal(h.board.readProject('original').items.length, 1);
    assert.equal(h.board.readProject('current').items.length, 0);
    const node = h.board.readProject('original').items[0];
    assert.equal(node.runStatus, 'done');
    assert.equal(node.generation.relaySite, 'art');
});

test('independent website task imports to frozen current project and isolates account/site', async t => {
    const h = await setup(t);
    const context = h.prepare('ai');
    assert.equal(context.request.projectId, 'current');
    assert.notEqual(context.filePath, h.prepare('art').filePath);
    assert.notEqual(context.filePath, h.prepare('ai', 'user2').filePath);
    fs.writeFileSync(context.filePath, h.video);
    await h.importer.finish(context, context.filePath);
    const again = h.prepare('ai');
    await h.importer.finish(again, again.existingPath);
    assert.equal(h.board.readProject('current').items.length, 1);
});

test('editing original node during download preserves edit and keeps recoverable local result', async t => {
    const h = await setup(t), context = h.prepare();
    fs.writeFileSync(context.filePath, h.video);
    await h.board.updateProject('original', project => { project.items[0].config.prompt = 'edited'; });
    await assert.rejects(h.importer.finish(context, context.filePath), /被修改/);
    assert.equal(h.board.readProject('original').items[0].config.prompt, 'edited');
    assert.equal(h.bridge.recoveryStore.get('client1').result.filePath, context.filePath);
});

test('HTML error pages cannot be imported as successful videos', async t => {
    const h = await setup(t), context = h.prepare();
    fs.writeFileSync(context.filePath, '<html>not a video</html>');
    await assert.rejects(h.importer.finish(context, context.filePath), /不是支持的视频/);
    assert.equal(h.board.readProject('original').items[0].filePath, undefined);
});

test('browser IPC rejects remote views and iframes', async () => {
    const browser = Object.create(RelayBrowser.prototype);
    browser.window = { webContents: { mainFrame: {} } };
    await assert.rejects(browser.command({ sender: {}, senderFrame: {} }, 'download', {}), /Invalid/);
    await assert.rejects(browser.command({ sender: browser.window.webContents, senderFrame: {} }, 'list'), /Invalid/);
});

test('Enterprise Sub2API login reads localStorage auth_token, imports selected Keys with rateMultiplier, and matches video-tasks downloads', async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-sub2api-state-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const deliveries = [];
    const web = {
        isDestroyed: () => false,
        getURL: () => 'https://vids.ravenhash.org/dashboard',
        executeJavaScript: async () => 'sub2api-jwt-fixture-token',
        session: {
            fetch: async url => {
                const pathname = new URL(url).pathname;
                if (pathname === '/api/v1/auth/me') {
                    return Response.json({ code: 0, data: { id: 4, email: 'agent@example.com', username: 'AgentUser', status: 'active' } });
                }
                if (pathname === '/api/v1/groups/rates') {
                    return Response.json({ code: 0, data: { '2': 2.758621 } });
                }
                if (pathname === '/api/v1/keys') {
                    return Response.json({
                        code: 0,
                        data: {
                            total: 1,
                            items: [{
                                id: 32,
                                user_id: 4,
                                name: '视频专用',
                                key: 'sk-0d4enterpriseFixtureKey123456',
                                status: 'active',
                                group_id: 2,
                                group: { id: 2, name: '视频中转', rate_multiplier: 1 },
                                quota: 0,
                                quota_used: 0
                            }]
                        }
                    });
                }
                if (pathname === '/api/v1/video-tasks') {
                    return Response.json({
                        code: 0,
                        data: {
                            items: [{
                                id: 92,
                                task_id: 'video_2017620ea3e341a2b25828d8a408ec00',
                                model: 'seedance2.5-V',
                                status: 'completed',
                                result_url: 'https://vids.ravenhash.org/media/videos/2026/11/29/video_2017620ea3e341a2b25828d8a408ec00.mp4',
                                created_at: '2026-11-29T15:36:41Z'
                            }]
                        }
                    });
                }
                return new Response('{}', { status: 404 });
            }
        }
    };
    const browser = new RelayBrowser({
        directory,
        sites: SITES,
        getLinkedAccounts: () => [],
        onSelectAccounts: async catalog => {
            assert.equal(catalog.site, 'vids');
            assert.equal(catalog.tokens.length, 1);
            assert.equal(catalog.tokens[0].group, '视频中转');
            return ['32'];
        },
        onAccount: async payload => { deliveries.push(payload); }
    });
    browser.site = 'vids';
    browser.views.set('vids', { webContents: web });
    browser.saveSession = async () => {};
    browser.importer = { prepare: value => value };

    await browser.checkAccount(true, { site: 'vids' });
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].site, 'vids');
    assert.equal(deliveries[0].accounts[0].apiKey, 'sk-0d4enterpriseFixtureKey123456');
    assert.equal(deliveries[0].accounts[0].group, '视频中转');
    assert.equal(deliveries[0].accounts[0].rateMultiplier, 2.758621);

    const matched = await browser.matchTask(
        'vids',
        '',
        ['https://vids.ravenhash.org/media/videos/2026/11/29/video_2017620ea3e341a2b25828d8a408ec00.mp4'],
        { taskId: 'video_2017620ea3e341a2b25828d8a408ec00', clientTaskId: 'canvas-node-1' },
        'proj-ent'
    );
    assert.equal(matched.clientTaskId, 'canvas-node-1');
    assert.equal(matched.task.model, 'seedance2.5-V');
});
