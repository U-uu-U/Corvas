import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';

const originalLoad = Module._load;
const originalDOMMatrix = Object.getOwnPropertyDescriptor(globalThis, 'DOMMatrix');
let CanvasManager;
try {
    Module._load = function (request, ...args) { return request === 'canvas' ? {} : originalLoad.call(this, request, ...args); };
    ({ CanvasManager } = await import('./canvas.js'));
} finally {
    Module._load = originalLoad;
    if (originalDOMMatrix) Object.defineProperty(globalThis, 'DOMMatrix', originalDOMMatrix);
    else delete globalThis.DOMMatrix;
}

function deferred() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
}

function fixture(t, image = {}) {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { flowCanvas: { image } } });
    t.after(() => {
        if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
        else delete globalThis.window;
    });
    const tasks = [];
    const layer = { batchDraw: t.mock.fn() };
    const manager = Object.assign(Object.create(CanvasManager.prototype), {
        items: new Map(), storeData: { activeGroupId: 'project-a' }, _renderGeneration: 1,
        selectedItems: new Set(), resourceSaverMode: false,
        _getDefaultSaveFolder: () => '/archive',
        _startFileImport: name => {
            const task = { name, update: t.mock.fn(), finish: t.mock.fn(), remove: t.mock.fn() };
            tasks.push(task);
            return task;
        },
        _archiveLocalDroppedFile: t.mock.fn(async filePath => ({ success: true, filePath })),
        _addCapturedFile: t.mock.fn(filePath => {
            const data = { id: `item-${manager.items.size}`, filePath };
            manager.items.set(data.id, { data, group: { getLayer: () => layer, destroy: t.mock.fn() },
                loading: false, loaded: false, loadToken: 1 });
            return data;
        }),
        _queueContentLoad: t.mock.fn(), _drainContentLoadQueue: t.mock.fn(),
        _completeContentLoad: t.mock.fn(), _showCanvasStatus: t.mock.fn(),
        _markFallbackLoadError: t.mock.fn((item, message) => { item.loadErrorMessage = message; })
    });
    return { manager, tasks };
}

const localFile = (path, name = path.split('/').pop()) => ({ path, name });
const dropPosition = { offsetX: 40, offsetY: 60 };

test('same-name drops create independent rows before waiting for drag strings and settle only after previews', async t => {
    const { manager, tasks } = fixture(t);
    const strings = deferred();
    const importing = manager._importDroppedAssets({ files: [localFile('/one/same.png'), localFile('/two/same.png')],
        stringItemPromises: [strings.promise], dropPosition });
    assert.equal(tasks.length, 2);
    assert.deepEqual(tasks.map(task => task.name), ['same.png', 'same.png']);
    assert.notEqual(tasks[0], tasks[1]);
    assert.equal(manager._archiveLocalDroppedFile.mock.callCount(), 0);
    strings.resolve({ type: 'text/plain', value: '' });
    await importing;
    assert.equal(manager.items.size, 2);
    assert.ok(tasks.every(task => task.finish.mock.callCount() === 0));
    const [first, second] = manager.items.values();
    first.loading = true;
    manager._finishLoad(first, 1);
    assert.equal(tasks[0].finish.mock.callCount(), 1);
    assert.equal(tasks[1].finish.mock.callCount(), 0);
    second.loading = true;
    manager._finishLoad(second, 1);
    assert.equal(tasks[1].finish.mock.callCount(), 1);
});

test('an unsupported file reports its own error without preventing later imports', async t => {
    const { manager, tasks } = fixture(t);
    await manager._importDroppedAssets({ files: [localFile('/notes.txt'), localFile('/image.png')], dropPosition });
    assert.match(tasks[0].finish.mock.calls[0].arguments[0], /图片、视频和音频/);
    assert.equal(tasks[1].finish.mock.callCount(), 0);
    assert.equal(manager.items.size, 1);
    assert.equal([...manager.items.values()][0].data.filePath, '/image.png');
    assert.match(manager._showCanvasStatus.mock.calls[0].arguments[0], /1 个素材已加入画板，1 个导入失败/);
});

test('remote candidate failures fall back to the dropped image bytes using the same row', async t => {
    const image = {
        downloadFromUrl: t.mock.fn(async () => ({ success: false, error: 'download unavailable' })),
        saveDroppedFile: t.mock.fn(async () => ({ success: true, filePath: '/saved.png' }))
    };
    const { manager, tasks } = fixture(t, image);
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    await manager._importDroppedAssets({ files: [{ name: 'browser.png', type: 'image/png', size: 3,
        arrayBuffer: async () => bytes }], imageUrls: ['https://example.com/a.png', 'https://example.com/b.png'], dropPosition });
    assert.equal(tasks.length, 1);
    assert.equal(image.downloadFromUrl.mock.callCount(), 2);
    assert.equal(image.saveDroppedFile.mock.callCount(), 1);
    assert.equal(image.saveDroppedFile.mock.calls[0].arguments[0].data, bytes);
    assert.equal(manager._addCapturedFile.mock.calls[0].arguments[0], '/saved.png');
    assert.equal(tasks[0].finish.mock.callCount(), 0);
});

test('alternative remote URLs share one row and stop after the first successful download', async t => {
    const image = { downloadFromUrl: t.mock.fn(async url => url.endsWith('a.png')
        ? { success: false, error: 'not available' } : { success: true, filePath: '/download.png' }) };
    const { manager, tasks } = fixture(t, image);
    await manager._importDroppedAssets({ imageUrls: ['https://example.com/a.png', 'https://example.com/b.png',
        'https://example.com/c.png'], dropPosition });
    assert.equal(tasks.length, 1);
    assert.equal(image.downloadFromUrl.mock.callCount(), 2);
    assert.equal(manager._addCapturedFile.mock.callCount(), 1);
    assert.equal(tasks[0].finish.mock.callCount(), 0);
});

test('switching projects while copying drops old imports and removes all their rows', async t => {
    const { manager, tasks } = fixture(t);
    const copy = deferred();
    manager._archiveLocalDroppedFile = t.mock.fn(() => copy.promise);
    const importing = manager._importDroppedAssets({ files: [localFile('/first.png'), localFile('/second.png')], dropPosition });
    manager.storeData.activeGroupId = 'project-b';
    manager._renderGeneration += 1;
    copy.resolve({ success: true, filePath: '/archive/first.png' });
    await importing;
    assert.equal(manager._addCapturedFile.mock.callCount(), 0);
    assert.equal(manager._archiveLocalDroppedFile.mock.callCount(), 1);
    assert.ok(tasks.every(task => task.remove.mock.callCount() === 1));
    assert.ok(tasks.every(task => task.finish.mock.callCount() === 0));
});

test('watcher-created duplicates bind progress to the existing loading item without creating another node', t => {
    const { manager } = fixture(t);
    const data = { id: 'watcher-item', filePath: '/archive/image.png' };
    const item = { data, loading: true, loaded: false, loadToken: 4, group: { getLayer: () => ({}) } };
    manager.items.set(data.id, item);
    manager._hasFilePath = () => true;
    manager.emit = t.mock.fn();
    manager._createCard = t.mock.fn();
    const task = manager._startFileImport('image.png');
    const result = CanvasManager.prototype._addCapturedFile.call(manager, '/archive/image.png', dropPosition);
    assert.equal(result, data);
    manager._trackFileImport(result, task);
    assert.equal(manager._createCard.mock.callCount(), 0);
    assert.ok(item.importTasks.has(task));
    assert.equal(task.finish.mock.callCount(), 0);
    manager._finishLoad(item, 4);
    assert.equal(task.finish.mock.callCount(), 1);
});

test('stale preview tokens never settle imports and a current decode failure retains its error', async t => {
    const { manager, tasks } = fixture(t);
    await manager._importDroppedAssets({ files: [localFile('/broken.png')], dropPosition });
    const [item] = manager.items.values();
    item.loading = true;
    item.loadToken = 2;
    assert.equal(manager._finishLoad(item, 1), false);
    assert.equal(manager._failLoad(item, 1, 'old error'), false);
    assert.equal(tasks[0].finish.mock.callCount(), 0);
    assert.equal(manager._failLoad(item, 2, '无法解码'), true);
    assert.equal(tasks[0].finish.mock.calls[0].arguments[0], '无法解码');
    assert.equal(item.loadError, true);
    assert.equal(item.importTasks, undefined);
});

test('removing a loading node settles its import and detaches its progress task', async t => {
    const { manager, tasks } = fixture(t);
    await manager._importDroppedAssets({ files: [localFile('/delete.png')], dropPosition });
    const [item] = manager.items.values();
    manager._removePersistentTextEditor = t.mock.fn();
    manager._removeItemFromPlanReferences = t.mock.fn();
    manager._unloadContent = t.mock.fn();
    manager._refreshCanvasBoundary = t.mock.fn();
    manager.removeItemById(item.data.id);
    assert.deepEqual(tasks[0].finish.mock.calls[0].arguments, ['', '已移除']);
    assert.equal(item.importTasks, undefined);
    assert.equal(manager.items.size, 0);
    assert.equal(item.group.destroy.mock.callCount(), 1);
});
