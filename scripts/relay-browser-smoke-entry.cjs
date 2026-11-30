const { app, BrowserWindow, BrowserView, session, shell, ipcMain, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const profile = process.env.RELAY_SMOKE_PROFILE;
if (!profile || !process.env.RELAY_SMOKE_ART) throw new Error('Isolated relay smoke profile required');
app.setPath('userData', profile);
app.whenReady().then(async () => {
    const { RelayBrowser } = require('../electron-main/relay-browser.cjs');
    const { createRelayImporter } = require('../electron-main/relay-browser-import.cjs');
    const FlowCanvasBridge = require('../electron-main/mcp-bridge.js');
    const { AgentBoardService } = await import('../electron-main/agent-board-service.mjs');
    const { installGenerationRecoveryBoard } = await import('../electron-main/generation-recovery-board.mjs');
    const { synchronizeRelayAccounts } = await import('../src/relay-account-config.js');
    const { ApiConfigStore } = require('../electron-main/api-config-store.js');
    const accounts = new ApiConfigStore(profile, { protect: text => safeStorage.encryptString(text),
        unprotect: bytes => safeStorage.decryptString(bytes) });
    const catalog = { catalogMode: 'remote', models: [{ id: 'fixture', kind: 'video',
        catalog: { model: 'fixture', hosts: ['art.ravenhash.org'] } },
    { id: 'image-fixture', kind: 'image', catalog: { model: 'image-fixture', hosts: ['ai.ravenhash.org'] } }] };
    const boardFile = path.join(profile, 'board.json');
    const store = { load: () => JSON.parse(fs.readFileSync(boardFile)), save: value => { fs.writeFileSync(boardFile, JSON.stringify(value)); return true; } };
    const board = new AgentBoardService({ store });
    const bridge = new FlowCanvasBridge({ store, recoveryDirectory: path.join(profile, 'recovery') });
    const recoveryStore = bridge.recoveryStore;
    recoveryStore.update('original-task', { kind: 'video', taskId: 'task1', endpoint: 'https://art.ravenhash.org',
        projectId: 'original', nodeId: 'node1', prompt: 'original', model: 'fixture' });
    installGenerationRecoveryBoard(bridge, board);
    global.relayRevealed = [];
    global.relaySelections = [];
    global.relayStates = [];
    global.relaySmoke = new RelayBrowser({ BrowserWindow, BrowserView, session, safeStorage,
        onState: state => global.relayStates.push(state),
        shell: { ...shell, showItemInFolder: file => global.relayRevealed.push(file) }, directory: profile,
        getLinkedAccounts: (site, userId) => (accounts.load().config?.providers || []).filter(provider =>
            provider.relayAccount?.site === site && provider.relayAccount?.userId === userId
            && (provider.relayAccount.selected === true || provider.relayAccount.selected !== false
                && provider.relayAccount.enabled !== false)).map(provider => provider.relayAccount),
        onSelectAccounts: async catalog => {
            global.relaySelections.push(catalog);
            if (global.relayNextSelection !== undefined) {
                const selection = global.relayNextSelection;
                delete global.relayNextSelection;
                return selection;
            }
            return catalog.tokens.filter(token => token.enabled && ['1', '2'].includes(token.id)).map(token => token.id);
        },
        onAccount: async selected => {
            const config = synchronizeRelayAccounts(accounts.load().config || {}, catalog, selected);
            const saved = accounts.save(config);
            if (!saved.success) throw new Error('Fixture account save failed');
        },
        importer: createRelayImporter({ bridge, store, board, getSaveDir: () => path.join(profile, 'videos') }),
        sites: { ai: { name: 'New API', origin: process.env.RELAY_SMOKE_AI, loginPath: '/sign-in', registerPath: '/sign-up', keysPath: '/keys', homePath: '/dashboard', logsPath: '/usage-logs/task' },
            art: { name: '视频站', origin: process.env.RELAY_SMOKE_ART, homePath: '/dashboard', logsPath: '/task-logs' } } });
    global.relayAccountStore = accounts;
    ipcMain.handle('relay-browser:command', (event, action, value) => global.relaySmoke.command(event, action, value));
    await global.relaySmoke.open();
});
app.on('window-all-closed', () => {});
let closed = false;
app.on('before-quit', event => {
    if (closed || !global.relaySmoke) return;
    event.preventDefault();
    void global.relaySmoke.close().finally(() => { closed = true; app.quit(); });
});
