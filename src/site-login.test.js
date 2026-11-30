import test from 'node:test';
import assert from 'node:assert/strict';
import { createSiteLogin, describeSiteAccount } from './site-login.js';

function harness(t, providers = [], relayState = { onboardingSkipped: true }) {
    const previous = { window: globalThis.window, document: globalThis.document };
    t.after(() => Object.assign(globalThis, previous));
    function element() {
        const nodes = new Map(), listeners = new Map();
        return { dataset: {}, open: false, showCount: 0, textContent: '',
            setAttribute() {}, append() {},
            querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, element()); return nodes.get(selector); },
            querySelectorAll() { return []; },
            addEventListener(type, fn) { listeners.set(type, fn); },
            fire(type, event = {}) { return listeners.get(type)?.(event); },
            showModal() { this.open = true; this.showCount++; }, close() { this.open = false; }
        };
    }
    const root = element(), status = element(), dialog = element();
    const state = { providers, manual: 0, skips: 0, reads: 0, relay: relayState, onState: null, opened: [], refreshed: [] };
    globalThis.document = { getElementById: id => id === 'agentStationAccounts' ? root : status,
        createElement: () => dialog, body: { append() {} } };
    globalThis.window = { flowCanvas: { relay: {
        status: async () => { state.reads++; return state.relay; },
        onState: fn => { state.onState = fn; }, open: async options => { state.opened.push(options); },
        refresh: async site => { state.refreshed.push(site); return state.relay; },
        skipOnboarding: () => { state.skips++; }
    } } };
    const login = createSiteLogin({ getProviders: () => state.providers, onManualSetup: () => { state.manual++; } });
    return { login, state, dialog, root };
}

test('empty API configuration prompts despite an old skip flag or an existing website login', async t => {
    const { login, state, dialog } = harness(t, [], { onboardingSkipped: true, accounts: { ai: { state: 'connected' } } });
    await login.start();
    assert.equal(dialog.open, true);
    dialog.querySelector('[data-login-skip]').fire('click');
    assert.equal(dialog.open, false);
    assert.equal(state.skips, 0, 'Dismissal must not create a persistent skip flag');
    await login.start();
    assert.equal(dialog.open, true);
});

test('failed configuration restore is never treated as an empty new account', async t => {
    const { login, state, dialog } = harness(t);
    await login.start({ configReady: false });
    assert.equal(dialog.open, false);
    assert.equal(state.reads, 0);
});

test('first-use login targets Enterprise Sub2API and waits for a saved canvas binding', async t => {
    const { login, state, dialog } = harness(t);
    await login.start();
    assert.equal(dialog.querySelector('[data-auth-register]').hidden, true);
    dialog.querySelector('[data-auth-login]').fire('click');
    await Promise.resolve();
    assert.deepEqual(state.opened[0], { site: 'vids', login: true, destination: 'login' });
    assert.equal(dialog.open, true, 'Opening a website is not successful canvas authorization');
    state.onState({ accounts: { vids: { state: 'signed-in', authenticated: true, userId: '7', username: 'EnterpriseUser' } } });
    assert.equal(dialog.open, true);
    assert.equal(dialog.querySelector('[data-auth-login]').querySelector('span').textContent, '连接画布');
    assert.equal(dialog.querySelector('[data-auth-register]').hidden, true);
    dialog.querySelector('[data-auth-login]').fire('click');
    await Promise.resolve();
    assert.deepEqual(state.opened[1], { site: 'vids', login: true, destination: 'home' });
    state.providers = [{ id: 'connected', apiKey: 'fixture', endpoint: 'https://vids.ravenhash.org/v1' }];
    login.render();
    assert.equal(dialog.open, false);
});

test('first-use login failures remain visible and can be retried', async t => {
    const { login, dialog } = harness(t);
    await login.start();
    globalThis.window.flowCanvas.relay.open = async () => { throw new Error('offline'); };
    dialog.querySelector('[data-auth-login]').fire('click');
    await Promise.resolve();
    assert.equal(dialog.open, true);
    assert.match(dialog.querySelector('[role=status]').textContent, /未能打开/);
    assert.equal(dialog.querySelector('[data-auth-login]').disabled, false);
});

test('any restored API list suppresses startup setup and manual save closes an open prompt', async t => {
    const { login, state, dialog } = harness(t, [{ id: 'custom', apiKey: 'fixture' }]);
    await login.start();
    assert.equal(dialog.open, false);
    state.providers = [];
    await login.start();
    assert.equal(dialog.open, true);
    state.providers = [{ id: 'manual', apiKey: 'fixture' }];
    login.render();
    assert.equal(dialog.open, false);
});

test('manual setup stays available when station status cannot be read', async t => {
    const { login, state, dialog } = harness(t);
    globalThis.window.flowCanvas.relay.status = async () => { throw new Error('offline'); };
    await login.start();
    assert.equal(dialog.open, true);
    dialog.querySelector('[data-login-manual]').fire('click');
    assert.equal(state.manual, 1);
    assert.equal(dialog.open, false);
});

test('saved API credentials never impersonate a live website login or a different website user', () => {
    const provider = { apiKey: 'sk-private-fixture-1234', capability: 'video',
        relayAccount: { site: 'ai', userId: '1', tokenId: '7', username: 'Previous', group: 'Video' } };
    const saved = describeSiteAccount('ai', [provider]);
    assert.equal(saved.status, '登录待验证');
    assert.equal(saved.username, '');
    assert.equal(saved.verified, false);
    const switched = describeSiteAccount('ai', [provider, { ...provider, capability: 'image' }],
        { state: 'signed-in', userId: '2', username: 'Current' });
    assert.equal(switched.username, 'Current');
    assert.equal(switched.currentCount, 0);
    assert.equal(switched.activeCount, 1);
    assert.equal(switched.keys.length, 1);
    assert.deepEqual([...switched.keys[0].roles], ['视频', '生图']);
    assert.equal(switched.keys[0].masked, 'sk-...1234');
    assert.doesNotMatch(JSON.stringify(switched), /private-fixture/);
    assert.equal(describeSiteAccount('ai', [provider], { state: 'signed-out' }).status, '未登录');
    const syncFailed = describeSiteAccount('ai', [provider], { state: 'error', authenticated: true,
        userId: '1', username: 'Current', message: '权限核验失败' });
    assert.equal(syncFailed.status, '已登录 · 同步异常');
    assert.equal(syncFailed.username, 'Current');
    assert.equal(syncFailed.message, '权限核验失败');
});

test('a retired, personal-edition, pre-upgrade third-party, or explicitly unbound Key cannot suppress enterprise first-login setup', async t => {
    const { login, state, dialog } = harness(t, [
        { endpoint: 'https://cart.ravenhash.org/v1', apiKey: 'legacy' },
        { endpoint: 'https://art.ravenhash.org/v1', apiKey: 'legacy-art' },
        { endpoint: 'https://ai.ravenhash.org/v1', apiKey: 'personal-key', relayAccount: { site: 'ai', enabled: true } },
        { endpoint: 'https://api.openai.com/v1', apiKey: 'old-third-party-key' },
        { endpoint: 'https://vids.ravenhash.org/v1', apiKey: 'saved', relayAccount: { enabled: false } }
    ]);
    await login.start();
    assert.equal(dialog.open, true, 'Upgrading customer without an active vids binding must be prompted to sign in');
    // Explicitly authorizing a manual API inside Enterprise Edition or binding vids closes the prompt
    state.providers = [
        ...state.providers,
        { endpoint: 'https://api.openai.com/v1', apiKey: 'new-manual', enterpriseAuthorized: true }
    ];
    login.render();
    assert.equal(dialog.open, false);
});

test('pure enterprise edition login settings only offer Enterprise Sub2API', t => {
    const { root } = harness(t);
    assert.match(root.innerHTML, /data-station="vids"/);
    assert.doesNotMatch(root.innerHTML, /data-station="ai"|ai\.ravenhash\.org|data-station="art"|art\.ravenhash\.org/);
});
