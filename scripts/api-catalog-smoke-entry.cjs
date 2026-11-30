const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const { RelayAccountDelivery } = require('../electron-main/relay-account-link.cjs');

const configUrl = process.env.FLOW_API_CATALOG_SMOKE_URL;
if (!configUrl || new URL(configUrl).hostname !== '127.0.0.1') throw new Error('Local CONFIG fixture required');
globalThis.apiCatalogSmoke = { fetchModelsCalls: 0, blockedRequests: [], openedSites: [], openedUrls: [], openedRelayPages: [], rendererErrors: [] };
const accountDelivery = new RelayAccountDelivery({ timeout: 15000 });
globalThis.apiCatalogSmoke.deliverAccount = account => accountDelivery.send(BrowserWindow.getAllWindows()
    .find(window => /index\.html|127\.0\.0\.1:15321/.test(window.webContents.getURL()))?.webContents, account);
ipcMain.on('relay-account:complete', (event, id, result) => accountDelivery.complete(event.sender, id, result));
app.on('web-contents-created', (_event, web) => web.on('console-message', (_event, level, message) => {
    if (level >= 2) globalThis.apiCatalogSmoke.rendererErrors.push(message);
}));
shell.openExternal = async url => { globalThis.apiCatalogSmoke.openedUrls.push(url); };

const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => handle(channel, channel === 'ai:fetchModels' ? () => {
    globalThis.apiCatalogSmoke.fetchModelsCalls++;
    if (globalThis.apiCatalogSmoke.modelFetchResult) return globalThis.apiCatalogSmoke.modelFetchResult;
    throw new Error('API catalog smoke must never fetch provider models');
} : channel === 'relay-browser:open' ? (_event, options) => {
    globalThis.apiCatalogSmoke.openedRelayPages.push(options);
    return { opened: true };
} : channel === 'shell:openRavenHash' ? (event, site) => {
    globalThis.apiCatalogSmoke.openedSites.push(site);
    return listener(event, site);
} : listener);
const on = ipcMain.on.bind(ipcMain);
ipcMain.on = (channel, listener) => on(channel, channel === 'model-config:runtime' ? event => {
    const runtimeEvent = {};
    listener(runtimeEvent);
    event.returnValue = { ...runtimeEvent.returnValue, url: configUrl };
} : listener);

app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
        const origin = new URL(details.url).origin;
        const allowed = origin === new URL(configUrl).origin
            || (process.env.FLOW_SOURCE_SMOKE === '1' && origin === 'http://127.0.0.1:15321');
        if (!allowed) globalThis.apiCatalogSmoke.blockedRequests.push(details.url);
        callback({ cancel: !allowed });
    });
});
require('./mcp-client-smoke-entry.cjs');
