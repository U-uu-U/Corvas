const { app, BrowserWindow, safeStorage, ipcMain, session } = require('electron');
const { ApiConfigStore } = require('../electron-main/api-config-store.js');
const origin = process.env.FLOW_ACCOUNT_SMOKE_ORIGIN;
const profile = process.env.FLOW_MCP_SMOKE_PROFILE;
if (!profile || !origin || new URL(origin).hostname !== '127.0.0.1') throw new Error('Isolated account fixture required');
app.setPath('userData', profile);
Object.defineProperty(app, 'isPackaged', { value: true });
for (const method of ['show', 'showInactive', 'focus']) BrowserWindow.prototype[method] = function () {};
const on = ipcMain.on.bind(ipcMain);
ipcMain.on = (channel, listener) => on(channel, channel === 'model-config:runtime' ? event => {
    const probe = {}; listener(probe);
    event.returnValue = { ...probe.returnValue, url: origin + '/config' };
} : listener);
app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
        callback({ cancel: new URL(details.url).origin !== origin });
    });
    const store = new ApiConfigStore(profile, { protect: text => safeStorage.encryptString(text), unprotect: bytes => safeStorage.decryptString(bytes) });
    const result = store.save({ revision: 1, providers: ['mj', 'gpt'].map(id => ({ id, name: id, capability: 'image', type: 'openai',
        endpoint: origin + '/v1', apiKey: `fixture-${id}`, model: id === 'mj' ? 'mj_imagine' : 'gpt-image-2', modelCatalog: 'remote' })),
    globalConfig: { imageProviderId: 'mj::model:gpt-image-2', defaultTemporaryImageCompression: true } });
    if (!result.success) throw new Error('Fixture save failed');
});
require('../electron-main/main.js');
