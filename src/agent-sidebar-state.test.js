import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentSidebar } from './agent-sidebar.js';
import { modelConfigStore } from './model-config.js';

test('missing and unauthorized image bindings never borrow an unrelated default key', () => {
    const image = { id: 'image', capability: 'image', model: 'gpt-image-2', models: ['gpt-image-2'], apiKey: 'fixture' };
    const nano = { id: 'nano', capability: 'image', model: 'gemini-nano-banana-2.1', models: ['gemini-nano-banana-2.1'],
        apiKey: 'nano-fixture', modelAvailability: { models: ['gemini-nano-banana-2.1'] } };
    const sidebar = Object.assign(Object.create(AgentSidebar.prototype), {
        providers: [image, nano], globalConfig: { imageProviderId: nano.id }
    });
    assert.equal(sidebar.getImageProviderConfig({ providerId: 'deleted', model: image.model }), null);
    assert.equal(sidebar.getImageProviderConfig({ providerId: nano.id, model: image.model }), null);
    assert.equal(sidebar.getImageProviderConfig({ providerId: image.id, model: image.model }).apiKey, 'fixture');
    assert.equal(sidebar.getImageProviderConfig().apiKey, 'nano-fixture');
});

test('saved remote image and video selections survive an unexpanded fallback catalog', t => {
    const original = modelConfigStore.getConfig;
    t.after(() => { modelConfigStore.getConfig = original; });
    modelConfigStore.getConfig = () => ({ catalogMode: 'fallback', models: [] });
    for (const variants of [false, true]) {
        const providers = ['image', 'video'].map(kind => ({ id: `ai-${kind}`, capability: kind,
            model: kind === 'image' ? 'gemini-nano-banana-2.1' : 'b_seedance_v2.0',
            endpoint: 'https://ai.ravenhash.org/v1', apiKey: 'fixture', modelCatalog: 'remote' }));
        const globalConfig = Object.fromEntries(providers.map(p => [`${p.capability}ProviderId`,
            p.id + (variants ? `::model:${p.model}` : '')]));
        const sidebar = Object.assign(Object.create(AgentSidebar.prototype), { providers, globalConfig });
        const before = structuredClone(globalConfig);
        assert.deepEqual(sidebar._providerVariants(), []);
        sidebar._ensureProviderRoles();
        assert.equal(sidebar.globalConfig.videoProviderId, before.videoProviderId);
        assert.equal(sidebar.globalConfig.imageProviderId, before.imageProviderId);
    }
});

test('correct image configuration cannot leak through a stale text-node binding', () => {
    const image = { id: 'image-api', capability: 'image', endpoint: 'https://ai.ravenhash.org/v1', apiKey: 'fixture',
        model: 'gpt-image-2', models: ['gpt-image-2', 'gpt-image-2.5-sunburst'] };
    const text = { id: 'text-api', capability: 'text', model: 'gpt-5.5', apiKey: 'fixture' };
    const sidebar = Object.assign(Object.create(AgentSidebar.prototype), {
        providers: [image, text], globalConfig: { textProviderId: text.id, imageProviderId: image.id }
    });
    const before = structuredClone(sidebar.providers);
    for (const binding of [
        { providerId: image.id, model: image.model },
        { providerId: image.id + '::model:gpt-image-2.5-sunburst', sourceProviderId: image.id, model: 'gpt-image-2.5-sunburst' },
        { providerId: text.id, model: image.model }
    ]) assert.equal(sidebar.getTextProviderConfig(binding), null);
    assert.equal(sidebar.getTextProviderConfig().id, text.id);
    assert.equal(sidebar.getImageProviderConfig({ providerId: image.id }).model, image.model);
    sidebar.globalConfig.textProviderId = image.id;
    assert.equal(sidebar._getTextProvider(), null);
    sidebar._ensureProviderRoles();
    assert.equal(sidebar.globalConfig.textProviderId, text.id);
    assert.deepEqual(sidebar.providers, before);
    sidebar.providers = [image];
    sidebar._ensureProviderRoles();
    assert.equal(sidebar.globalConfig.textProviderId, null);
    assert.equal(sidebar.getImageProviderConfig().model, image.model);
});

for (const [code, label] of [['RH_REFERENCE_COPYRIGHT', '参考素材版权限制'], ['RH_CONTENT_REJECTED', '内容审核未通过']]) {
    test(`task history retains ${code} as a failure rather than a disconnect`, () => {
        const sidebar = Object.assign(Object.create(AgentSidebar.prototype), {
            generationTasks: [{ id: 'review', kind: 'video', status: 'running', taskId: 'remote', params: { nodeId: 'node' } }],
            options: {}, taskHistoryFilter: 'all', taskHistoryList: { innerHTML: '' }, _saveGenerationTasks() {}
        });
        sidebar.recordGenerationError('review', sidebar._generationFailureError({ code, error: label, confirmedFailure: true }));
        const failed = sidebar.generationTasks[0];
        assert.equal(failed.status, 'failed');
        assert.equal(failed.errorCode, code);
        assert.equal(failed.confirmedFailure, true);
        assert.equal(sidebar.getGenerationRecoveryTaskForNode('node'), null);
        assert.ok(sidebar.taskHistoryList.innerHTML.includes(label));
        assert.doesNotMatch(sidebar.taskHistoryList.innerHTML, /data-retry-task/);
    });
}

test('portrait task failures are not treated as disconnections or primary recovery actions', () => {
    const task = { id: 'portrait', kind: 'video', status: 'running', taskId: 'remote', prompt: 'portrait', params: { nodeId: 'node' } };
    const sidebar = Object.assign(Object.create(AgentSidebar.prototype), {
        generationTasks: [task], options: {}, taskHistoryFilter: 'all', taskHistoryList: { innerHTML: '' },
        _saveGenerationTasks() {}
    });
    const error = sidebar._generationFailureError({ error: '参考图触发肖像保护限制，非网络断连',
        code: 'RH_PORTRAIT_SELF_REQUIRED', confirmedFailure: true, retryable: false });
    sidebar.recordGenerationError(task.id, error);
    const failed = sidebar.generationTasks[0];
    assert.equal(failed.status, 'failed');
    assert.equal(failed.errorCode, 'RH_PORTRAIT_SELF_REQUIRED');
    assert.equal(failed.params.syncStage, 'portrait_rejected');
    assert.equal(sidebar.getGenerationRecoveryTaskForNode('node'), null);
    const html = sidebar.taskHistoryList.innerHTML;
    assert.match(html, /肖像保护限制/);
    assert.doesNotMatch(html, /data-retry-task=/);
    assert.ok(html.indexOf('data-recover-task=') < html.indexOf('</details>'), 'Manual recovery stays inside collapsed advanced controls');
    assert.match(html, /data-report-task="portrait"/);
});

test('reporting a failed task opens a draft with correlation and parameters but no prompts or media paths', t => {
    const events = [];
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { dispatchEvent: event => events.push(event) } });
    t.after(() => {
        if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
        else delete globalThis.document;
    });
    const task = { id: 'local-task', taskId: 'remote-task', requestId: 'rh_1234567890', status: 'failed',
        site: 'cart', model: 'sd2-fast', kind: 'video', prompt: 'private story', error: 'bad duration',
        errorDetail: { stage: 'submit', submissionState: 'rejected', parameterIssues: [{ field: 'duration', max: 12 }] },
        sourcePaths: ['/private/ref.png'], params: { duration: 15, resolution: '720p', nodeId: 'node-1',
            audioSourcePaths: ['/private/voice.wav'], apiKey: 'sk-private' } };
    const sidebar = Object.assign(Object.create(AgentSidebar.prototype), { generationTasks: [task] });
    const detail = sidebar._reportGenerationTask(task.id);
    assert.equal(events[0].type, 'diagnostics:report');
    assert.equal(detail.clientTaskId, 'local-task');
    assert.equal(detail.requestId, task.requestId);
    assert.equal(detail.site, 'cart');
    assert.equal(detail.params.duration, 15);
    assert.equal(detail.stage, 'submit');
    assert.deepEqual(detail.referenceCounts, { images: 1, videos: 0, audios: 1 });
    assert.doesNotMatch(JSON.stringify(detail), /private story|\/private\/|sk-private/);
});

test('node prompt presets remain independent by project and media kind without workspace DOM', t => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const values = new Map();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value)
    } });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
        else delete globalThis.localStorage;
    });
    const sidebar = Object.create(AgentSidebar.prototype);
    sidebar.activeProjectCacheKey = 'project-a';
    const image = sidebar.savePromptPreset('image', { name: 'Portrait', prompt: 'image prompt' });
    const video = sidebar.savePromptPreset('video', { name: 'Portrait', prompt: 'video prompt' });
    sidebar.activeProjectCacheKey = 'project-b';
    assert.deepEqual(sidebar.getPromptPresets('image'), []);
    assert.equal(sidebar.deletePromptPreset('image', image.id), false);
    sidebar.savePromptPreset('image', { name: 'Portrait', prompt: 'other project' });
    sidebar.activeProjectCacheKey = 'project-a';
    assert.equal(sidebar.getPromptPresets('image')[0].prompt, 'image prompt');
    assert.equal(sidebar.getPromptPresets('video')[0].id, video.id);
    const edited = sidebar.savePromptPreset('image', { id: image.id, name: 'Edited', prompt: 'new prompt' });
    assert.equal(edited.id, image.id);
    assert.equal(sidebar.getPromptPresets('image').length, 1);
    assert.equal(sidebar.deletePromptPreset('image', image.id), true);
    assert.deepEqual(sidebar.getPromptPresets('image'), []);
    assert.equal(sidebar.getPromptPresets('video')[0].prompt, 'video prompt');
    sidebar.activeProjectCacheKey = 'project-b';
    assert.equal(sidebar.getPromptPresets('image')[0].prompt, 'other project');
});

test('task submission, recovery and progress remain tied to their task without generation workspace DOM', () => {
    const sidebar = Object.create(AgentSidebar.prototype);
    const task = { id: 'task-a', status: 'running', projectId: 'project-a', params: { duration: 30 } };
    const other = { id: 'task-b', status: 'running', projectId: 'project-b', params: { duration: 30 } };
    sidebar.generationTasks = [task, other];
    sidebar._updateGenerationTask = (id, patch) => Object.assign(sidebar.generationTasks.find(item => item.id === id), patch);
    sidebar._handleTaskSubmitted({ clientTaskId: task.id, remoteTaskId: 'remote-a', recovering: true });
    assert.equal(task.taskId, 'remote-a');
    assert.equal(task.params.syncStage, 'recovering');
    sidebar._handleVideoProgress({ clientTaskId: task.id, stage: 'processing', progress: 70 });
    assert.equal(task.params.progress, 70);
    assert.equal(task.params.duration, 30);
    sidebar._handleTaskSubmitted({ remoteTaskId: 'remote-a', recovered: true });
    assert.equal(task.params.syncStage, null);
    sidebar._handleTaskCompleted({ remoteTaskId: 'remote-a', recovered: true, filePath: '/output.mp4' });
    assert.equal(task.status, 'success');
    assert.equal(task.filePath, '/output.mp4');
    assert.equal(task.projectId, 'project-a');
    assert.deepEqual(other, { id: 'task-b', status: 'running', projectId: 'project-b', params: { duration: 30 } });
});

function retrySidebar(t, task, generate) {
    const oldWindow = globalThis.window;
    t.after(() => { if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
    globalThis.window = { flowCanvas: { mcp: { generateImage: generate, generateVideo: generate } } };
    const sidebar = Object.create(AgentSidebar.prototype);
    sidebar.options = { getActiveProjectId: () => 'other', flushBoard: async () => true,
        beginImageGeneration: () => assert.fail('must not create a placeholder in another project'),
        beginVideoGeneration: () => assert.fail('must not create a placeholder in another project') };
    sidebar.generationTasks = [task];
    sidebar.providers = [{ id: 'api', apiKey: 'test-only', endpoint: 'https://example.test/v1', model: task.model }];
    sidebar._updateGenerationTask = (_id, patch) => {
        const params = { ...task.params, ...patch.params };
        Object.assign(task, patch, { params });
    };
    sidebar._recordGenerationError = (_id, error) => { task.status = 'failed'; task.error = error.message; };
    return sidebar;
}

test('image retry retains the complete MJ snapshot and targets the original project', async t => {
    const task = { id: 'retry-image', kind: 'image', status: 'failed', providerId: 'api', model: 'mj_imagine',
        projectId: 'original', prompt: 'original prompt', sourcePaths: ['/reference.png'],
        params: { size: '1024x1024', quality: 'high', webSearch: false, targetDir: '/original-output', nodeId: 'node',
            midjourney: { version: '7', stylize: 200, chaos: 10, raw: true, definition: 'sd', negativePrompt: 'letters' } } };
    let sent;
    const sidebar = retrySidebar(t, task, async body => { sent = body; return { filePath: '/one.png', filePaths: ['/one.png', '/two.png'], nodeId: 'node' }; });
    sidebar._prepareImageReferencesForGeneration = async references => ({ references });
    await sidebar._retryGenerationTask(task.id);
    assert.equal(task.status, 'success', task.error);
    assert.equal(sent.projectId, 'original');
    assert.equal(sent.targetDir, '/original-output');
    assert.deepEqual(sent.midjourney, task.params.midjourney);
    assert.equal(sent.addToCanvas, false);
    assert.equal(sent.restoreToProject, true);
    assert.equal(task.filePaths.length, 2);
});

test('image retry preserves web search and blocks duplicate clicks during reference preparation', async t => {
    const task = { id: 'retry', kind: 'image', status: 'failed', providerId: 'api', model: 'gpt-image-2',
        projectId: 'original', prompt: 'prompt', sourcePaths: ['/reference.png'], params: { size: '1024x1024', webSearch: true } };
    let release, submitted = 0;
    const sidebar = retrySidebar(t, task, async body => { submitted++; assert.equal(body.webSearch, true); return { filePath: '/one.png' }; });
    sidebar._prepareImageReferencesForGeneration = references => new Promise(resolve => { release = () => resolve({ references }); });
    const first = sidebar._retryGenerationTask(task.id);
    await new Promise(resolve => setImmediate(resolve));
    await sidebar._retryGenerationTask(task.id);
    release();
    await first;
    assert.equal(submitted, 1, task.error);
    assert.equal(sidebar.retryingGenerationTasks.size, 0);
});

test('video retry normalizes legacy H3 resolution and validates before submission', async t => {
    const task = { id: 'retry-video', kind: 'video', status: 'failed', providerId: 'api', model: 'minimax-h3',
        projectId: 'original', prompt: 'prompt', sourcePaths: [], params: { resolution: '720p', ratio: '16:9', duration: 6 } };
    let sent;
    const sidebar = retrySidebar(t, task, async body => { sent = body; return { filePath: '/one.mp4' }; });
    await sidebar._retryGenerationTask(task.id);
    assert.equal(task.status, 'success', task.error);
    assert.equal(sent.resolution, '768p');
    task.status = 'failed'; task.filePath = null; task.params.duration = 999;
    sent = null;
    await sidebar._retryGenerationTask(task.id);
    assert.equal(sent, null);
    assert.equal(task.status, 'failed');
});

test('existing remote IDs use recovery instead of a new generation', async t => {
    const task = { id: 'known', kind: 'image', status: 'disconnected', taskId: 'remote' };
    const sidebar = retrySidebar(t, task, () => assert.fail('must not resubmit'));
    let recovered;
    sidebar._recoverGenerationTask = id => { recovered = id; };
    await sidebar._retryGenerationTask(task.id);
    assert.equal(recovered, task.id);
});

test('completed task outputs reuse canvas and shell actions without recovery or resubmission', async t => {
    const previousWindow = globalThis.window;
    const previousDocument = globalThis.document;
    t.after(() => {
        if (previousWindow === undefined) delete globalThis.window;
        else globalThis.window = previousWindow;
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    });
    const opened = [], located = [];
    globalThis.document = new EventTarget();
    document.addEventListener('library-asset-drop', () => assert.fail('locating must never add an asset'));
    document.addEventListener('generation-task-locate', event => located.push(event.detail));
    globalThis.window = { flowCanvas: { shell: { openFile: async path => opened.push(path) } } };
    const task = { id: 'complete', projectId: 'original', status: 'success', taskId: 'remote',
        params: { nodeId: 'generator' }, filePath: '/first.png', filePaths: ['/first.png', '/second.png'] };
    const sidebar = Object.assign(Object.create(AgentSidebar.prototype), {
        options: { getActiveProjectId: () => 'original' }, generationTasks: [task],
        _recoverGenerationTask: () => assert.fail('output actions must not recover'),
        _retryGenerationTask: () => assert.fail('output actions must not retry')
    });
    const before = structuredClone(task);
    assert.equal(await sidebar._activateGenerationTaskOutput(task.id, 'locate', 1), true);
    assert.equal(await sidebar._activateGenerationTaskOutput(task.id, 'open', 0), true);
    assert.deepEqual(located, [{ projectId: 'original', nodeId: 'generator', filePath: '/second.png' }]);
    assert.deepEqual(opened, ['/first.png']);
    assert.deepEqual(task, before);
    sidebar.options.getActiveProjectId = () => 'other';
    assert.equal(await sidebar._activateGenerationTaskOutput(task.id, 'locate', 0), false);
    assert.equal(await sidebar._activateGenerationTaskOutput(task.id, 'open', 1), true);
    assert.deepEqual(located, [{ projectId: 'original', nodeId: 'generator', filePath: '/second.png' }]);
    assert.deepEqual(opened, ['/first.png', '/second.png']);
    for (const [id, action, index] of [[task.id, 'open', 8], ['missing', 'open', 0], [task.id, 'retry', 0]]) {
        assert.equal(await sidebar._activateGenerationTaskOutput(id, action, index), false);
    }
    task.status = 'running';
    assert.equal(await sidebar._activateGenerationTaskOutput(task.id, 'open', 0), false);
});
