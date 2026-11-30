const { app, BrowserWindow, ipcMain, session } = require('electron');
if (!process.env.FLOW_MCP_SMOKE_PROFILE) throw new Error('Isolated drop profile required');
for (const method of ['show', 'showInactive', 'focus']) BrowserWindow.prototype[method] = function () {};
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => handle(channel, channel === 'thumb:preview' ? async (...args) => {
    while (!global.dropPreviewReady) await new Promise(resolve => setTimeout(resolve, 30));
    return listener(...args);
} : listener);
app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => callback({ cancel: true }));
});
require('./mcp-client-smoke-entry.cjs');
