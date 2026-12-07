// ============================================================
// Flow Canvas — Preload Script (IPC Bridge)
// ============================================================

const { contextBridge, ipcRenderer } = require('electron');
// Native File paths are registered before the page starts loading dropped media.
// This channel is deliberately not exposed through the renderer API.
window.addEventListener('drop', event => {
    if (!event.isTrusted) return;
    const paths = Array.from(event.dataTransfer?.files || []).map(file => file.path).filter(Boolean);
    if (paths.length) ipcRenderer.sendSync('media:grant-drop', paths);
}, true);
window.addEventListener('error', event => ipcRenderer.send('diagnostics:renderer', {
    type: 'error', message: event.message, stack: event.error?.stack
}));
window.addEventListener('unhandledrejection', event => ipcRenderer.send('diagnostics:renderer', {
    type: 'unhandledrejection', message: event.reason?.message || String(event.reason), stack: event.reason?.stack
}));

let sourceRevisions = {};
let sourceActiveGroupId = null;
function rememberStore(data) {
    sourceRevisions = Object.fromEntries((data?.folderGroups || []).map(group => [group.id, Number(group.boardRevision) || 0]));
    sourceActiveGroupId = data?.activeGroupId ?? null;
    return data;
}
function storeEnvelope(data) {
    const revisions = { ...sourceRevisions };
    for (const group of data.folderGroups || []) if (!(group.id in revisions)) revisions[group.id] = null;
    return { data, sourceRevisions: revisions, sourceActiveGroupId };
}
function savedStore(result) {
    if (typeof result === 'boolean') return result;
    if (result?.sourceRevisions) sourceRevisions = result.sourceRevisions;
    if (result && Object.prototype.hasOwnProperty.call(result, 'activeGroupId')) sourceActiveGroupId = result.activeGroupId;
    if (result?.conflicts?.length) ipcRenderer.emit('agent:save-conflict', {}, result);
    return result?.ok === true;
}

contextBridge.exposeInMainWorld('flowCanvas', {
    platform: process.platform,
    startup: { ready: () => ipcRenderer.send('startup:ready') },
    appUpdates: {
        snapshot: () => ipcRenderer.invoke('app-updates:snapshot'),
        check: () => ipcRenderer.invoke('app-updates:check'),
        download: () => ipcRenderer.invoke('app-updates:download'),
        cancel: () => ipcRenderer.invoke('app-updates:cancel'),
        install: () => ipcRenderer.invoke('app-updates:install'),
        onState: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('app-updates:state', listener);
            return () => ipcRenderer.removeListener('app-updates:state', listener); }
    },
    diagnostics: {
        errorAnalysis: token => ipcRenderer.invoke('diagnostics:error-analysis', token),
        summary: () => ipcRenderer.invoke('diagnostics:summary'),
        copy: () => ipcRenderer.invoke('diagnostics:copy'),
        export: () => ipcRenderer.invoke('diagnostics:export'),
        submit: input => ipcRenderer.invoke('diagnostics:submit', input),
    },

    // 数据存储
    store: {
        load: async () => rememberStore(await ipcRenderer.invoke('store:load')),
        loadSync: () => rememberStore(ipcRenderer.sendSync('store:loadSync')),
        save: async (data) => savedStore(ipcRenderer.sendSync('store:saveSync', storeEnvelope(data))),
        saveSync: (data) => savedStore(ipcRenderer.sendSync('store:saveSync', storeEnvelope(data))),
    },

    mcpClient: {
        list: () => ipcRenderer.invoke('mcp-client:list'),
        save: config => ipcRenderer.invoke('mcp-client:save', config),
        remove: request => ipcRenderer.invoke('mcp-client:remove', request),
        test: request => ipcRenderer.invoke('mcp-client:test', request),
    },

    mcpServer: {
        status: () => ipcRenderer.invoke('mcp-server:status'),
        start: () => ipcRenderer.invoke('mcp-server:start'),
        stop: () => ipcRenderer.invoke('mcp-server:stop'),
        copy: () => ipcRenderer.invoke('mcp-server:copy'),
        copyUrl: () => ipcRenderer.invoke('mcp-server:copy-url'),
        setSecurity: patch => ipcRenderer.invoke('mcp-server:set-security', patch),
        rotateToken: () => ipcRenderer.invoke('mcp-server:rotate-token'),
        onShown: callback => {
            const listener = () => callback();
            ipcRenderer.on('mcp-server:shown', listener);
            return () => ipcRenderer.removeListener('mcp-server:shown', listener);
        },
    },

    handoff: {
        create: request => ipcRenderer.invoke('handoff:create', request),
        list: request => ipcRenderer.invoke('handoff:list', request),
        get: request => ipcRenderer.invoke('handoff:get', request),
        skill: request => ipcRenderer.invoke('handoff:skill', request),
        copy: request => ipcRenderer.invoke('handoff:copy', request),
        open: request => ipcRenderer.invoke('handoff:open', request),
        cancel: request => ipcRenderer.invoke('handoff:cancel', request),
        confirmNode: request => ipcRenderer.invoke('handoff:confirmNode', request),
        resumeNode: request => ipcRenderer.invoke('handoff:resumeNode', request),
        materials: request => ipcRenderer.invoke('handoff:materials', request),
        chooseArtifacts: request => ipcRenderer.invoke('handoff:chooseArtifacts', request),
        openArtifact: request => ipcRenderer.invoke('handoff:openArtifact', request),
    },

    hunyuan: {
        list: () => ipcRenderer.invoke('hunyuan:list'),
        save: account => ipcRenderer.invoke('hunyuan:save', account),
        remove: request => ipcRenderer.invoke('hunyuan:remove', request),
        open: request => ipcRenderer.invoke('hunyuan:open', request),
        workflowState: () => ipcRenderer.invoke('hunyuan:workflowState'),
        configureWorkflow: request => ipcRenderer.invoke('hunyuan:configureWorkflow', request),
        workflowAction: request => ipcRenderer.invoke('hunyuan:workflowAction', request),
        onWorkflowChanged: callback => {
            const listener = (_, data) => callback(data);
            ipcRenderer.on('hunyuan:workflow-changed', listener);
            return () => ipcRenderer.removeListener('hunyuan:workflow-changed', listener);
        },
        onChanged: callback => {
            const listener = (_, data) => callback(data);
            ipcRenderer.on('hunyuan:changed', listener);
            return () => ipcRenderer.removeListener('hunyuan:changed', listener);
        }
    },

    creativeWeb: {
        open: platform => ipcRenderer.invoke('creative-web:open', platform)
    },
    applications: Object.fromEntries(['list', 'saveApplication', 'removeApplication', 'saveWorkflow', 'removeWorkflow', 'open', 'openTaskApplication', 'connect', 'createTask', 'chooseExecutable', 'chooseInputFiles', 'skill', 'copySkill', 'exportSkill']
        .map(action => [action, request => ipcRenderer.invoke(`application-center:${action}`, request)])),
    relay: {
        open: options => ipcRenderer.invoke('relay-browser:open', options),
        status: () => ipcRenderer.invoke('relay-browser:status'),
        refresh: site => ipcRenderer.invoke('relay-browser:refresh', site),
        modelPlaza: options => ipcRenderer.invoke('relay-browser:model-plaza', options),
        skipOnboarding: () => ipcRenderer.invoke('relay-browser:skip-onboarding'),
        onState: callback => {
            const listener = (_, state) => callback(state);
            ipcRenderer.on('relay-browser:accounts', listener);
            return () => ipcRenderer.removeListener('relay-browser:accounts', listener);
        }
    },

    rhino: {
        status: () => ipcRenderer.invoke('rhino:status'),
        save: settings => ipcRenderer.invoke('rhino:save', settings),
        open: request => ipcRenderer.invoke('rhino:open', request),
        choose: () => ipcRenderer.invoke('rhino:choose'),
        copyCommand: () => ipcRenderer.invoke('rhino:copyCommand'),
        onChanged: callback => {
            const listener = (_, data) => callback(data);
            ipcRenderer.on('rhino:changed', listener);
            return () => ipcRenderer.removeListener('rhino:changed', listener);
        }
    },

    blender: {
        status: () => ipcRenderer.invoke('blender:status'),
        save: settings => ipcRenderer.invoke('blender:save', settings),
        open: () => ipcRenderer.invoke('blender:open'),
        choose: () => ipcRenderer.invoke('blender:choose'),
        onChanged: callback => {
            const listener = (_, data) => callback(data);
            ipcRenderer.on('blender:changed', listener);
            return () => ipcRenderer.removeListener('blender:changed', listener);
        }
    },

    agent: {
        start: request => ipcRenderer.invoke('agent:start', request),
        get: request => ipcRenderer.invoke('agent:get', request),
        list: request => ipcRenderer.invoke('agent:list', request),
        confirm: request => ipcRenderer.invoke('agent:confirm', request),
        revise: request => ipcRenderer.invoke('agent:revise', request),
        cancel: request => ipcRenderer.invoke('agent:cancel', request),
        resume: request => ipcRenderer.invoke('agent:resume', request),
        retry: request => ipcRenderer.invoke('agent:retry', request),
        onEvent: callback => {
            const listener = (_, event) => callback(event);
            ipcRenderer.on('agent:event', listener);
            return () => ipcRenderer.removeListener('agent:event', listener);
        },
        onSaveConflict: callback => {
            const listener = (_, result) => callback(result);
            ipcRenderer.on('agent:save-conflict', listener);
            return () => ipcRenderer.removeListener('agent:save-conflict', listener);
        }
    },

    apiConfig: {
        load: () => ipcRenderer.invoke('api-config:load'),
        save: (config) => ipcRenderer.invoke('api-config:save', config),
        commit: (config, baseRevision) => ipcRenderer.invoke('api-config:commit', { config, baseRevision }),
        onCommand: callback => {
            const listener = (_, { id, command }) => {
                Promise.resolve().then(() => callback(command)).then(result => {
                    ipcRenderer.send('api-config:command-complete', id, { success: result?.success === true, code: result?.code });
                }).catch(error => ipcRenderer.send('api-config:command-complete', id, { success: false, code: error?.code }));
            };
            ipcRenderer.on('api-config:command', listener);
            return () => ipcRenderer.removeListener('api-config:command', listener);
        },
        onRelayAccountSelection: callback => {
            const listener = (_, { id, catalog }) => {
                Promise.resolve().then(() => callback(catalog)).then(selection => {
                    ipcRenderer.send('relay-account:complete', id, Array.isArray(selection) ? { tokenIds: selection }
                        : selection?.create === true ? { create: true } : { canceled: true });
                }).catch(() => ipcRenderer.send('relay-account:complete', id, { canceled: true }));
            };
            ipcRenderer.on('relay-account:select', listener);
            return () => ipcRenderer.removeListener('relay-account:select', listener);
        },
        onRelayAccount: callback => {
            const listener = (_, { id, account }) => {
                Promise.resolve().then(() => callback(account)).then(result => {
                    ipcRenderer.send('relay-account:complete', id, { success: result?.success === true, code: result?.code });
                }).catch(error => ipcRenderer.send('relay-account:complete', id, { success: false, code: error?.code }));
            };
            ipcRenderer.on('relay-account:connect', listener);
            return () => ipcRenderer.removeListener('relay-account:connect', listener);
        },
    },

    // 文件夹管理
    folder: {
        select: () => ipcRenderer.invoke('folder:select'),
        watch: (folderPath) => ipcRenderer.invoke('folder:watch', folderPath),
        syncWatches: (activeFolders, knownFolders) => ipcRenderer.invoke('folder:syncWatches', activeFolders, knownFolders),
        scan: (folderPath) => ipcRenderer.invoke('folder:scan', folderPath),
        unwatch: (folderPath) => ipcRenderer.invoke('folder:unwatch', folderPath),
        moveFiles: (filePaths, targetDir) => ipcRenderer.invoke('folder:moveFiles', filePaths, targetDir),
        copyFiles: (filePaths, targetDir) => ipcRenderer.invoke('folder:copyFiles', filePaths, targetDir),
        copyFilesToExplorer: (filePaths, options) => ipcRenderer.invoke('folder:copyFilesToExplorer', filePaths, options),
        showContextMenu: (folderPath) => ipcRenderer.invoke('folder:showContextMenu', folderPath),
    },

    // 缩略图
    thumb: {
        get: (filePath, maxDim) => ipcRenderer.invoke('thumb:get', filePath, maxDim),
        preview: (filePath, maxDim, preferOriginal = false) => ipcRenderer.invoke('thumb:preview', filePath, maxDim, preferOriginal),
    },

    // 剪贴板
    clipboard: {
        copy: (filePathOrPaths) => ipcRenderer.invoke('clipboard:copy', filePathOrPaths),
        writeText: (text) => ipcRenderer.invoke('clipboard:writeText', text),
    },

    // Shell 操作
    shell: {
        showInExplorer: (filePath) => ipcRenderer.invoke('shell:showInExplorer', filePath),
        openFile: (filePath) => ipcRenderer.invoke('shell:openFile', filePath),
        openRavenHash: (site) => ipcRenderer.invoke('shell:openRavenHash', site),
    },

    file: {
        selectMedia: () => ipcRenderer.invoke('file:selectMedia'),
        selectReplacement: (options) => ipcRenderer.invoke('file:selectReplacement', options),
        saveCopy: (filePath) => ipcRenderer.invoke('file:saveCopy', filePath),
        inspect: (filePath) => ipcRenderer.invoke('file:inspect', filePath),
    },

    mediaProcess: {
        choose: () => ipcRenderer.invoke('media-process:choose'),
        inspect: filePath => ipcRenderer.invoke('media-process:inspect', filePath),
        convert: request => ipcRenderer.invoke('media-process:convert', request),
        cancel: jobId => ipcRenderer.invoke('media-process:cancel', jobId),
        onProgress: callback => {
            const listener = (_, progress) => callback(progress);
            ipcRenderer.on('media-process:progress', listener);
            return () => ipcRenderer.removeListener('media-process:progress', listener);
        }
    },

    // 窗口控制
    win: {
        setAlwaysOnTop: (flag) => ipcRenderer.invoke('window:setAlwaysOnTop', flag),
        getAlwaysOnTop: () => ipcRenderer.invoke('window:getAlwaysOnTop'),
        setMediaPreviewFullscreen: (enabled) => ipcRenderer.invoke('window:setMediaPreviewFullscreen', enabled),
        collapseToOrb: () => ipcRenderer.invoke('window:collapseToOrb'),
    },

    metrics: {
        getBoardUsage: () => ipcRenderer.invoke('metrics:getBoardUsage'),
    },

    // 模型能力 CONFIG：渲染层不直接发请求，拉取与 schema 校验都在主进程完成。
    modelConfig: {
        runtime: ipcRenderer.sendSync('model-config:runtime'),
        fetch: (payload) => ipcRenderer.invoke('model-config:fetch', payload),
        onRefreshTick: (callback) => {
            const handler = () => callback();
            ipcRenderer.on('model-config:tick', handler);
            return () => ipcRenderer.removeListener('model-config:tick', handler);
        },
    },

    // 网页图片摘取
    ai: {
        fetchModels: (config) => ipcRenderer.invoke('ai:fetchModels', config),
        probeSite: (config) => ipcRenderer.invoke('ai:probeSite', config),
        generateText: (request) => ipcRenderer.invoke('ai:generateText', request),
        describeImages: (request) => ipcRenderer.invoke('ai:describeImages', request),
        planImageEdit: (request) => ipcRenderer.invoke('ai:planImageEdit', request),
        saveGenerationTrace: (trace) => ipcRenderer.invoke('ai:saveGenerationTrace', trace),
        classifyAsset: (filePath, provider) => ipcRenderer.invoke('ai:classifyAsset', filePath, provider),
    },

    asset: {
        getLibraryContext: () => ipcRenderer.invoke('asset:getLibraryContext'),
        archiveFile: (filePath) => ipcRenderer.invoke('asset:archiveFile', filePath),
        readMetadata: (filePaths) => ipcRenderer.invoke('asset:readMetadata', filePaths),
        updateMetadata: (filePath, patch) => ipcRenderer.invoke('asset:updateMetadata', filePath, patch),
    },

    image: {
        downloadFromUrl: (url, targetDir) => ipcRenderer.invoke('image:downloadFromUrl', url, targetDir),
        archiveLocalFile: (filePath, targetDir) => ipcRenderer.invoke('image:archiveLocalFile', filePath, targetDir),
        saveDroppedFile: (file, targetDir) => ipcRenderer.invoke('image:saveDroppedFile', file, targetDir),
        pasteFromClipboard: (targetDir) => ipcRenderer.invoke('image:pasteFromClipboard', targetDir),
        crop: (body) => ipcRenderer.invoke('image:crop', body),
    },

    // 原生文件拖出到外部应用（支持单文件或多文件数组）
    mcp: {
        generateImage: (body) => ipcRenderer.invoke('mcp:image:generate', body),
        cancelGeneration: (clientTaskId) => ipcRenderer.invoke('mcp:generation:cancel', clientTaskId),
        recoverGeneration: (body) => ipcRenderer.invoke('mcp:generation:recover', body),
        landGenerationResult: body => ipcRenderer.invoke('mcp:generation:land-result', body),
        updateGenerationNodeStatus: body => ipcRenderer.invoke('mcp:generation:node-status', body),
        listRecoverableGenerations: () => ipcRenderer.invoke('mcp:generation:recovery-list'),
        clearRecoverableGenerations: options => ipcRenderer.invoke('mcp:generation:recovery-clear', options || {}),
        compressImageReferences: (body) => ipcRenderer.invoke('mcp:image:compress-references', body),
        generateVideo: (body) => ipcRenderer.invoke('mcp:video:generate', body),
        onVideoProgress: (callback) => {
            ipcRenderer.on('generation:video-progress', (_, payload) => callback(payload));
        },
        onBoardToolRequest: (callback) => {
            const listener = (_, payload) => callback(payload);
            ipcRenderer.on('mcp:board-tool-request', listener);
            return () => ipcRenderer.removeListener('mcp:board-tool-request', listener);
        },
        respondBoardTool: (payload) => ipcRenderer.send('mcp:board-tool-response', payload),
        setBoardToolsReady: (ready) => ipcRenderer.send('mcp:board-tools-ready', ready === true),
    },

    browserSync: {
        getEvents: () => ipcRenderer.invoke('browser-sync:get-events'),
        onTaskSubmitted: (callback) => {
            ipcRenderer.on('generation:task-submitted', (_, payload) => callback(payload));
        },
        onTaskCompleted: (callback) => {
            ipcRenderer.on('generation:task-completed', (_, payload) => callback(payload));
        }
    },

    drag: {
        start: (filePathOrPaths) => ipcRenderer.send('drag:start', filePathOrPaths),
        startExportCopy: (filePathOrPaths) => ipcRenderer.send('drag:startExportCopy', filePathOrPaths),
    },

    // 文件变更事件监听
    onFileChange: (callback) => {
        ipcRenderer.on('file-change', (_, data) => callback(data));
    },

    // 外部拖拽图片事件（从浏览器拖图片进来时由主进程触发）
    onExternalImageDropped: (callback) => {
        ipcRenderer.on('external-image-dropped', (_, filePath) => callback(filePath));
    },

    onOrbFilesDropped: (callback) => {
        ipcRenderer.on('orb-files-dropped', (_, filePaths) => callback(filePaths));
    },

    onMcpStoreUpdated: (callback) => {
        ipcRenderer.on('mcp:store-updated', (_, payload) => callback(payload));
    },
});
