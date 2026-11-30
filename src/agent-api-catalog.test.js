import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentSidebar } from './agent-sidebar.js';
import { modelConfigStore } from './model-config.js';

function element(tag = 'input', value = '') {
    const node = { tag, value, hidden: false, disabled: false, textContent: '', children: [], style: {},
        classList: { add() {}, remove() {} }, appendChild(child) { this.children.push(child); },
        append(...children) { this.children.push(...children); }, setAttribute() {}, addEventListener() {}, focus() {},
        querySelectorAll: () => [] };
    Object.defineProperties(node, {
        innerHTML: { get: () => '', set: () => { node.children = []; } },
        options: { get: () => node.children }
    });
    return node;
}

const entry = (model, kind = 'video', overrides = {}) => ({ id: model, kind,
    catalog: { model, hosts: ['ai.ravenhash.org'] }, ...overrides });
const catalog = (...models) => ({ catalogMode: 'remote',
    catalogScope: { hosts: ['ai.ravenhash.org'], kinds: ['video'] }, models });

function harness(t, config = catalog(entry('first'), entry('second'))) {
    const previousGlobals = new Map(['document', 'window', 'alert'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    const previousMethods = { getConfig: modelConfigStore.getConfig, getStatus: modelConfigStore.getStatus };
    t.after(() => {
        for (const [key, descriptor] of previousGlobals) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else delete globalThis[key];
        }
        Object.assign(modelConfigStore, previousMethods);
    });
    globalThis.document = { createElement: element, querySelectorAll: () => [], querySelector: () => null };
    const state = { config, saved: 0, fetches: 0, alerts: [] };
    globalThis.window = { flowCanvas: { ai: { fetchModels: async () => {
        state.fetches++;
        return { success: true, models: ['upstream-only'] };
    } } } };
    globalThis.alert = message => state.alerts.push(message);
    modelConfigStore.getConfig = () => state.config;
    modelConfigStore.getStatus = () => ({ origin: 'remote' });
    const sidebar = Object.assign(Object.create(AgentSidebar.prototype), {
        providers: [], globalConfig: {}, editingProviderId: null, formCatalogBinding: null,
        apiForm: element('form'), apiFormTitle: element(), addApiBtn: element('button'),
        formName: element(), formCapability: element('select', 'image'), formType: element('select', 'openai'),
        formEndpoint: element('input', 'https://ai.ravenhash.org'), formKey: element('input', 'fixture-key'),
        formModel: element(), fetchedModelSelect: element('select'), fetchedModelOptions: element('datalist'),
        additionalModelsEl: element('div'), fetchModelsBtn: element('button'), addModelSlotBtn: element('button'),
        modelFetchStatus: element('span'), fetchedModels: [], modelFormRequestVersion: 0,
        _saveConfig() { state.saved++; }, _renderProviderList() {}, _renderAgentComposerModels() {}
    });
    return { sidebar, state };
}

test('relay connection is not acknowledged when encrypted API persistence fails', async t => {
    const { sidebar } = harness(t);
    const original = { id: 'existing', capability: 'video', endpoint: 'https://ai.ravenhash.org/v1', apiKey: 'keep' };
    sidebar.providers = [original];
    sidebar.globalConfig = { videoProviderId: 'existing' };
    sidebar.apiConfigReady = Promise.resolve();
    sidebar.apiConfigRevision = 4;
    sidebar.apiConfigUpdatedAt = '2026-10-09T00:00:00Z';
    globalThis.window.flowCanvas.apiConfig = { save: async () => ({ success: false }) };
    globalThis.window.flowCanvas.ai.fetchModels = async () => ({ success: true, models: ['first'] });
    await assert.rejects(sidebar._connectRelayAccount({ site: 'ai', userId: 'user1', username: 'Fixture',
        tokenId: '10', apiKey: 'sk-fixtureOnly123' }), { code: 'RELAY_CONFIG_SAVE_FAILED' });
    assert.deepEqual(sidebar.providers, [original]);
    assert.deepEqual(sidebar.globalConfig, { videoProviderId: 'existing' });
    assert.equal(sidebar.apiConfigRevision, 4);
});

test('MCP account commands reject pending local edits and roll back a refused durable commit', async t => {
    const { sidebar } = harness(t);
    sidebar.providers = [{ id: 'video', capability: 'video', endpoint: 'https://ai.ravenhash.org/v1', apiKey: 'fixture-key', model: 'first',
        modelAvailability: { models: ['first', 'second'], checkedAt: '2026-10-26T00:00:00Z' } }];
    sidebar.globalConfig = { videoProviderId: 'video::model:first', preserve: true };
    sidebar.apiConfigRevision = 4; sidebar.apiConfigUpdatedAt = '2026-10-26T00:00:00Z';
    sidebar.apiConfigReady = Promise.resolve();
    const before = sidebar._apiConfigSnapshot();
    let writes = 0;
    globalThis.window.flowCanvas.apiConfig = { commit: async () => { writes++; return { success: false, code: 'ACCOUNT_CONFIG_CONFLICT' }; } };
    const command = { action: 'select', accountId: 'video', kind: 'video', model: 'second', providerId: 'video::model:second', baseRevision: 3 };
    await assert.rejects(sidebar._applyAccountCommand(command), { code: 'ACCOUNT_CONFIG_CONFLICT' });
    assert.equal(writes, 0);
    await assert.rejects(sidebar._applyAccountCommand({ ...command, baseRevision: 4 }), { code: 'ACCOUNT_CONFIG_CONFLICT' });
    assert.equal(writes, 1);
    assert.deepEqual(sidebar._apiConfigSnapshot(), before);
});

test('AI video template selects the AI endpoint and only video catalog entries', t => {
    const aiEntry = (model, kind) => entry(model, kind, { catalog: { model, hosts: ['ai.ravenhash.org'] } });
    const { sidebar } = harness(t, { catalogMode: 'remote', models: [aiEntry('gpt-image-2', 'image'), aiEntry('b_seedance_v2.0', 'video')] });
    sidebar.formEndpoint.value = 'https://ai.ravenhash.org/v1';
    sidebar.formEndpointEdited = true;
    sidebar._applyTemplate('ravenhash-video-ai');
    assert.equal(sidebar.formEndpoint.value, 'https://ai.ravenhash.org/v1');
    assert.equal(sidebar.formCapability.value, 'video');
    assert.equal(sidebar.formModel.value, 'b_seedance_v2.0');
    assert.deepEqual(sidebar.fetchedModels, ['b_seedance_v2.0']);
});

test('relay import verifies each selected key and never saves unsupported catalog roles', async t => {
    const image = entry('nano', 'image', { catalog: { model: 'nano', hosts: ['ai.ravenhash.org'] } });
    const text = entry('chat', 'text', { catalog: { model: 'chat', hosts: ['ai.ravenhash.org'] } });
    const { sidebar } = harness(t, { catalogMode: 'remote', models: [image, text] });
    sidebar.apiConfigReady = Promise.resolve({ success: true });
    sidebar.apiConfigRevision = 1;
    sidebar._clearMigratedLocalApiConfig = () => {};
    sidebar._writeLocalApiConfig = () => {};
    let saved;
    globalThis.window.flowCanvas.apiConfig = { save: async config => { saved = config; return { success: true }; } };
    globalThis.window.flowCanvas.ai.fetchModels = async request => {
        assert.equal(request.endpoint, 'https://ai.ravenhash.org/v1');
        return { success: true, models: ['nano'] };
    };
    await sidebar._connectRelayAccount({ site: 'ai', userId: '1', tokenId: '2', apiKey: 'sk-fixtureNanoOnly' });
    assert.equal(saved.providers.length, 1);
    assert.equal(saved.providers[0].capability, 'image');
    assert.deepEqual(saved.providers[0].modelAvailability.models, ['nano']);
    assert.equal(saved.globalConfig.textProviderId, undefined);
    const before = structuredClone(sidebar.providers);
    globalThis.window.flowCanvas.ai.fetchModels = async () => ({ success: false });
    await assert.rejects(sidebar._connectRelayAccount({ site: 'ai', userId: '1', tokenId: '3', apiKey: 'sk-fixtureOtherKey' }), /核验失败/);
    assert.deepEqual(sidebar.providers, before);
});

test('a timed-out account verification cannot save later when its request finishes', async t => {
    const { sidebar } = harness(t);
    sidebar.apiConfigReady = Promise.resolve({ success: true });
    sidebar.apiConfigRevision = 1;
    let finish, saves = 0;
    globalThis.window.flowCanvas.apiConfig = { save: async () => { saves++; return { success: true }; } };
    globalThis.window.flowCanvas.ai.fetchModels = () => new Promise(resolve => { finish = resolve; });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const pending = sidebar._connectRelayAccount({ site: 'ai', userId: '1', tokenId: '2', apiKey: 'sk-fixtureOnly123' });
    await Promise.resolve();
    const rejected = assert.rejects(pending, /核验超时/);
    t.mock.timers.tick(50001);
    await rejected;
    finish({ success: true, models: ['first'] });
    await Promise.resolve();
    assert.equal(saves, 0);
    assert.deepEqual(sidebar.providers, []);
});

test('manual model verification persists per account and is discarded when credentials change', async t => {
    const { sidebar } = harness(t);
    sidebar.formCapability.value = 'video';
    sidebar.formName.value = 'Verified';
    sidebar._syncFormCatalog();
    globalThis.window.flowCanvas.ai.fetchModels = async () => ({ success: true, models: ['second'] });
    await sidebar._fetchModelsForForm();
    sidebar.formModel.value = 'second';
    sidebar._saveForm();
    const saved = sidebar.providers[0];
    assert.deepEqual(saved.modelAvailability.models, ['second']);
    assert.deepEqual(sidebar._providerVariants().map(provider => provider.model), ['second']);
    sidebar.editingProviderId = saved.id;
    sidebar.formModelAvailability = null;
    sidebar.formName.value = 'Renamed';
    sidebar._saveForm();
    assert.deepEqual(sidebar.providers[0].modelAvailability.models, ['second']);
    sidebar.editingProviderId = saved.id;
    sidebar.formKey.value = 'a-different-key';
    sidebar._saveForm();
    assert.equal(sidebar.providers[0].modelAvailability, undefined);
});

test('remote video default applies to new nodes while explicit node and personal selections stay fixed', t => {
    const { sidebar, state } = harness(t, { ...catalog(entry('first'), entry('second')), defaultModels: { video: 'second' } });
    sidebar.providers = [{ id: 'video', endpoint: 'https://ai.ravenhash.org/v1', capability: 'video',
        model: 'first', models: [], modelCatalog: 'remote', apiKey: 'fixture-only' }];
    sidebar.globalConfig.videoProviderId = 'video';
    const provider = sidebar.getVideoProviderConfig();
    const node = { config: { providerId: provider.id, sourceProviderId: provider.sourceProviderId, model: provider.model } };
    assert.equal(node.config.model, 'second');
    const bound = structuredClone(node.config);
    state.config.defaultModels.video = 'first';
    assert.equal(sidebar.getVideoProviderConfig().model, 'first');
    assert.equal(sidebar.getVideoProviderConfig(node.config).model, 'second');
    assert.deepEqual(node.config, bound, 'CONFIG refresh must not rewrite an existing node');
    state.config.models[1].catalog.enabled = false;
    assert.equal(sidebar.getVideoProviderConfig(node.config).model, 'second', 'A disabled bound model must not be silently rerouted');
    state.config.models[1].catalog.enabled = true;
    sidebar._setVideoProvider('video::model:second');
    assert.equal(sidebar.globalConfig.videoProviderSelection, 'manual');
    assert.equal(sidebar._getVideoProvider().model, 'second');
    state.config.models[1].catalog.enabled = false;
    assert.equal(sidebar._getVideoProvider().model, 'second', 'Explicit personal preference survives retirement until the user changes it');
    assert.equal(state.saved, 1, 'Only the explicit user selection is persisted');
});

for (const host of ['ai.ravenhash.org']) {
    test(`${host} selects video from CONFIG without fetching upstream models`, async t => {
        const config = catalog(entry('first'), entry('disabled', 'video', {
            catalog: { model: 'disabled', hosts: [host], enabled: false }
        }), entry('hidden', 'video', { presentation: { visible: false } }), entry('second'));
        const { sidebar, state } = harness(t, config);
        sidebar.formEndpoint.value = `https://${host}`;
        sidebar._syncFormCatalog({ autoCapability: true });
        assert.equal(sidebar.formCapability.value, 'video');
        assert.deepEqual(sidebar.fetchedModels, ['first', 'second']);
        assert.equal(sidebar.formModel.value, 'first');
        assert.equal(sidebar.fetchModelsBtn.hidden, false);
        assert.equal(sidebar.addModelSlotBtn.hidden, true);
        assert.equal(sidebar.formModel.hidden, true);
        assert.equal(sidebar.fetchedModelSelect.hidden, false);
        assert.equal(state.fetches, 0);

        sidebar._saveForm();
        assert.equal(state.saved, 1);
        assert.deepEqual(state.alerts, []);
        const saved = sidebar.providers[0];
        assert.deepEqual(saved.models, []);
        assert.equal(saved.modelCatalog, 'remote');
        assert.equal(saved.model, 'first');
        assert.equal(saved.name, host);
        assert.equal(saved.endpoint, `https://${host}/v1`);
        assert.equal(saved.apiKey, 'fixture-key');
        assert.equal(sidebar._getVideoProvider().model, 'first');
    });
}

test('manual fetch checks key availability without replacing CONFIG or silently changing the model', async t => {
    const { sidebar, state } = harness(t);
    sidebar._syncFormCatalog({ autoCapability: true });
    window.flowCanvas.ai.fetchModels = async request => {
        state.fetches++;
        assert.equal(request.endpoint, 'https://ai.ravenhash.org/v1');
        assert.equal(request.apiKey, 'fixture-key');
        return { success: true, models: ['second', 'upstream-only'] };
    };
    await sidebar._fetchModelsForForm();
    assert.equal(state.fetches, 1);
    assert.deepEqual(sidebar.fetchedModels, ['first', 'second']);
    assert.equal(sidebar.formModel.value, 'first');
    assert.equal(sidebar.fetchedModelSelect.options.find(option => option.value === 'first').disabled, true);
    assert.equal(sidebar.fetchedModelSelect.options.find(option => option.value === 'second').disabled, false);
    sidebar._saveForm();
    assert.equal(state.saved, 0);
    assert.match(sidebar.modelFetchStatus.textContent, /分组权限/);
    sidebar.formModel.value = 'second';
    sidebar._saveForm();
    assert.equal(state.saved, 1);
    assert.equal(sidebar.providers[0].modelCatalog, 'remote');
    assert.deepEqual(sidebar.providers[0].models, []);
    assert.equal(sidebar.providers[0].model, 'second');
});

test('an empty key model list disables catalog choices until the credentials change', async t => {
    const { sidebar, state } = harness(t);
    sidebar._syncFormCatalog({ autoCapability: true });
    window.flowCanvas.ai.fetchModels = async () => ({ success: true, models: [] });
    await sidebar._fetchModelsForForm();
    assert.equal(sidebar.fetchedModelSelect.options.filter(option => option.value && !option.disabled).length, 0);
    assert.deepEqual(sidebar.fetchedModels, ['first', 'second']);
    assert.match(sidebar.modelFetchStatus.textContent, /没有可用模型/);
    sidebar._saveForm();
    assert.equal(state.saved, 0);
    sidebar.formKey.value = 'new-fixture-key';
    sidebar.modelFormRequestVersion++;
    sidebar._syncFormCatalog();
    assert.equal(sidebar.fetchedModelSelect.options.filter(option => option.value && !option.disabled).length, 2);
});

test('failed and stale manual model fetches preserve the current form choices', async t => {
    const { sidebar } = harness(t);
    sidebar._syncFormCatalog({ autoCapability: true });
    sidebar.formModel.value = 'second';
    window.flowCanvas.ai.fetchModels = async () => ({ success: false, error: 'fixture timeout' });
    await sidebar._fetchModelsForForm();
    assert.deepEqual(sidebar.fetchedModels, ['first', 'second']);
    assert.equal(sidebar.formModel.value, 'second');
    assert.equal(sidebar.fetchModelsBtn.disabled, false);
    assert.match(sidebar.modelFetchStatus.textContent, /fixture timeout/);
    let complete;
    window.flowCanvas.ai.fetchModels = () => new Promise(resolve => { complete = resolve; });
    const pending = sidebar._fetchModelsForForm();
    sidebar.formKey.value = 'another-key';
    sidebar.modelFormRequestVersion++;
    sidebar._syncFormCatalog();
    complete({ success: true, models: [] });
    await pending;
    assert.deepEqual(sidebar.fetchedModels, ['first', 'second']);
    assert.equal(sidebar.formModel.value, 'second');
    assert.equal(sidebar.formModelAvailability, undefined);
});

test('new image accounts use exact remote entries outside the legacy video scope', t => {
    const config = catalog(entry('gpt-image-2', 'image', {
        catalog: { model: 'gpt-image-2', hosts: ['ai.ravenhash.org'] }
    }));
    const { sidebar, state } = harness(t, config);
    sidebar.formEndpoint.value = 'https://ai.ravenhash.org';
    sidebar._syncFormCatalog({ autoCapability: true });
    sidebar._saveForm();
    assert.equal(state.saved, 1);
    assert.equal(sidebar.providers[0].capability, 'image');
    assert.equal(sidebar.providers[0].modelCatalog, 'remote');
    assert.deepEqual(sidebar.providers[0].models, []);
    assert.equal(sidebar._getImageProvider().model, 'gpt-image-2');
});

test('editing a custom text API keeps manual models and the existing text role', t => {
    const { sidebar, state } = harness(t);
    const provider = { id: 'custom-text', name: 'Custom Text', endpoint: 'https://ai.ravenhash.org/v1',
        capability: 'text', type: 'openai', apiKey: 'old-key', model: 'custom-chat', models: ['custom-chat'] };
    sidebar.providers = [provider];
    sidebar.globalConfig.textProviderId = provider.id;
    sidebar._showForm(provider);
    assert.equal(sidebar._formCatalogState().managed, false);
    assert.equal(sidebar.formModel.hidden, false);
    assert.equal(sidebar.fetchModelsBtn.hidden, false);
    sidebar.formKey.value = 'replacement-key';
    sidebar._saveForm();
    assert.equal(state.saved, 1);
    assert.equal(sidebar.providers[0].modelCatalog, undefined);
    assert.deepEqual(sidebar.providers[0].models, ['custom-chat']);
    assert.equal(sidebar.providers[0].model, 'custom-chat');
    assert.equal(sidebar.globalConfig.textProviderId, provider.id);
});

test('editing a remote API key retains its selected default instead of the first catalog entry', t => {
    const { sidebar, state } = harness(t);
    const provider = { id: 'saved-video', name: 'Video', endpoint: 'https://ai.ravenhash.org/v1',
        capability: 'video', type: 'openai', apiKey: 'old-key', model: 'second', models: [], modelCatalog: 'remote' };
    sidebar.providers = [provider];
    sidebar.globalConfig.videoProviderId = provider.id;
    sidebar._showForm(provider);
    assert.equal(sidebar.formModel.value, 'second');
    assert.equal(sidebar.fetchedModelSelect.value, 'second');
    sidebar.formKey.value = 'replacement-key';
    sidebar._syncFormCatalog();
    sidebar._saveForm();
    assert.equal(state.saved, 1);
    assert.equal(sidebar.providers[0].apiKey, 'replacement-key');
    assert.equal(sidebar.providers[0].model, 'second');
    assert.equal(sidebar._getVideoProvider().model, 'second');
});

test('an unavailable saved default is never replaced silently with the first remote model', t => {
    const { sidebar, state } = harness(t, catalog(entry('first'), entry('retired', 'video', {
        catalog: { model: 'retired', hosts: ['ai.ravenhash.org'], enabled: false }
    })));
    const provider = { id: 'saved-video', name: 'Video', endpoint: 'https://ai.ravenhash.org/v1',
        capability: 'video', type: 'openai', apiKey: 'old-key', model: 'retired', models: [], modelCatalog: 'remote' };
    sidebar.providers = [provider];
    sidebar.globalConfig.videoProviderId = provider.id;
    sidebar._showForm(provider);
    assert.equal(sidebar.formModel.value, 'retired');
    assert.equal(sidebar.fetchedModelSelect.options.find(option => option.value === 'retired').disabled, true);
    sidebar.formKey.value = 'replacement-key';
    sidebar._saveForm();
    assert.equal(state.saved, 0);
    assert.equal(sidebar.providers[0].model, 'retired');
    assert.equal(sidebar.globalConfig.videoProviderId, provider.id);
    assert.ok(sidebar.modelFetchStatus.textContent);
});

test('CONFIG refresh updates an open form without changing its saved model binding', t => {
    const { sidebar, state } = harness(t);
    const provider = { id: 'saved-video', name: 'Video', endpoint: 'https://ai.ravenhash.org/v1',
        capability: 'video', type: 'openai', apiKey: 'fixture-key', model: 'second', models: [], modelCatalog: 'remote' };
    sidebar.providers = [provider];
    sidebar.globalConfig.videoProviderId = provider.id;
    sidebar._showForm(provider);
    state.config = catalog(entry('new-first'), entry('second'), entry('third'));
    sidebar._syncFormCatalog();
    assert.deepEqual(sidebar.fetchedModels, ['new-first', 'second', 'third']);
    assert.equal(sidebar.formModel.value, 'second');
    assert.equal(sidebar.fetchedModelSelect.value, 'second');
    assert.equal(sidebar._getVideoProvider().model, 'second');
    assert.equal(state.saved, 0);
    assert.equal(state.fetches, 0);

    state.config = catalog();
    sidebar._syncFormCatalog();
    assert.equal(sidebar._formCatalogState().managed, true);
    assert.deepEqual(sidebar.fetchedModels, []);
    assert.equal(sidebar.formModel.value, 'second');
    assert.equal(sidebar.fetchedModelSelect.disabled, true);
    assert.equal(sidebar.fetchModelsBtn.hidden, false);
    assert.equal(sidebar.providers[0].model, 'second');
});

test('saving a malformed URL in strict remote mode reports validation instead of throwing', t => {
    const { sidebar, state } = harness(t, { catalogMode: 'remote', models: [entry('first')] });
    for (const endpoint of ['', 'not-a-url', 'file:///tmp/models', 'https://user:pass@ai.ravenhash.org/v1']) {
        sidebar.formEndpoint.value = endpoint;
        assert.doesNotThrow(() => sidebar._saveForm(), endpoint);
        assert.equal(state.saved, 0);
        assert.deepEqual(sidebar.providers, []);
        assert.ok(sidebar.modelFetchStatus.textContent);
    }
});

test('an explicit text template is not changed to image when CONFIG refreshes', t => {
    const { sidebar } = harness(t, catalog(entry('remote-image', 'image', {
        catalog: { model: 'remote-image', hosts: ['ai.ravenhash.org'] }
    })));
    sidebar.formCapabilityAuto = true;
    sidebar._applyTemplate('ravenhash-text');
    sidebar._syncFormCatalog({ autoCapability: sidebar.formCapabilityAuto === true });
    assert.equal(sidebar.formCapability.value, 'text');
    assert.equal(sidebar.formCapabilityAuto, false);
    assert.equal(sidebar.formModel.hidden, false);
    assert.equal(sidebar.fetchModelsBtn.hidden, false);
});

test('RavenHash key links match exact hosts and never mistake cart for art', async t => {
    const { sidebar } = harness(t);
    const opened = [];
    globalThis.window.flowCanvas.shell = { openRavenHash: async site => opened.push(site) };
    for (const [endpoint, expected] of [
        ['https://vids.ravenhash.org/v1', 'vids'], ['vids.ravenhash.org', 'vids'],
        ['https://ai.ravenhash.org/v1', 'ai'], ['ai.ravenhash.org', 'ai'],
        ['https://AI.RAVENHASH.ORG/', 'ai'], ['https://art.ravenhash.org/v1', 'art'],
        ['https://ai.ravenhash.org.example/v1', 'vids'],
        ['https://example.test/art.ravenhash.org', 'vids'], ['https://ai.ravenhash.org@example.test', 'vids']
    ]) {
        sidebar.formEndpoint.value = endpoint;
        await sidebar._openProviderKeySite();
        assert.equal(opened.at(-1), expected, endpoint);
    }
});

test('New API video template selects its station and a bare host saves as the same API', t => {
    const { sidebar, state } = harness(t);
    sidebar.formEndpoint.value = 'ai.ravenhash.org/';
    sidebar.formEndpointEdited = true;
    sidebar._applyTemplate('ravenhash-video-ai');
    assert.equal(sidebar.formEndpoint.value, 'https://ai.ravenhash.org/v1');
    sidebar.formEndpoint.value = 'ai.ravenhash.org/';
    sidebar._saveForm();
    assert.equal(state.saved, 1);
    assert.equal(sidebar.providers[0].endpoint, 'https://ai.ravenhash.org/v1');
    assert.equal(sidebar._getVideoProvider().endpoint, 'https://ai.ravenhash.org/v1');
});

test('New API template selects its endpoint and explicit account edits retain their identity', t => {
    const { sidebar, state } = harness(t);
    const provider = { id: 'saved-video', name: 'Video', capability: 'video', type: 'openai',
        endpoint: 'https://art.ravenhash.org/v1', apiKey: 'old-key', model: 'second', models: [], modelCatalog: 'remote' };
    sidebar.providers = [provider];
    sidebar.globalConfig.videoProviderId = provider.id;
    sidebar._showForm(provider);
    sidebar._applyTemplate('ravenhash-video-ai');
    assert.equal(sidebar.formEndpoint.value, 'https://ai.ravenhash.org/v1');
    sidebar.formKey.value = 'new-site-key';
    sidebar._saveForm();
    assert.equal(state.saved, 1);
    assert.equal(sidebar.providers.length, 1);
    assert.equal(sidebar.providers[0].id, provider.id);
    assert.equal(sidebar.providers[0].endpoint, 'https://ai.ravenhash.org/v1');
    assert.equal(sidebar._getVideoProvider().apiKey, 'new-site-key');
    assert.equal(sidebar.getVideoProviderConfig({ providerId: provider.id, model: 'second' }).endpoint, 'https://ai.ravenhash.org/v1');
    sidebar._showForm(sidebar.providers[0]);
    assert.equal(sidebar.formEndpoint.value, 'https://ai.ravenhash.org/v1');
});

test('probeSite populates matching models and auto-configures form for unmanaged Sub2API sites', async t => {
    const { sidebar } = harness(t);
    sidebar.formCapability.value = 'video';
    sidebar.formEndpoint.value = 'https://vids.example.com';
    sidebar.formName.value = '';
    sidebar.formAutoName = '';
    sidebar.formKey.value = 'sk-user-key';
    globalThis.window.flowCanvas.ai.probeSite = async () => ({
        ok: true,
        adapterType: 'sub2api',
        siteTitle: '',
        origin: 'https://vids.example.com',
        host: 'vids.example.com',
        apiBasePath: '/v1',
        authMode: 'bearer',
        protocols: ['openai-video', 'openai-chat'],
        keyVerified: true,
        keyModelIds: ['seedance-2.5', 'claude-sonnet-4-6'],
        models: [
            { modelId: 'seedance-2.5', kind: 'video', inKeyScope: true },
            { modelId: 'claude-sonnet-4-6', kind: 'text', inKeyScope: true }
        ]
    });
    await sidebar._fetchModelsForForm();
    assert.equal(sidebar.formEndpoint.value, 'https://vids.example.com/v1');
    assert.equal(sidebar.formName.value, 'vids.example.com');
    assert.deepEqual(sidebar.fetchedModels, ['seedance-2.5']);
    assert.match(sidebar.modelFetchStatus.textContent, /\[sub2api\]/);
});
