import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { transformSync } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { generationNodeSignature } from '../shared/generation-node-state.mjs';
import { appendGeneratorResult, rotateGeneratorResults, setGeneratorResultLayout } from './generator-result-stack.js';
import { generatorResultOutput } from './graph-model.js';
import { GraphView } from './graph-view.js';
import { PlanService } from './plan-service.js';
import planCore from '../shared/plan-service-core.cjs';
import { getGenerationRecord, getGenerationReuseConfig } from './generation-record.js';

const originalLoad = Module._load;
const originalDOMMatrix = Object.getOwnPropertyDescriptor(globalThis, 'DOMMatrix');
let CanvasManager;
try {
    // Only routing prototypes are exercised; Konva's optional native renderer is unused.
    Module._load = function (request, ...args) {
        return request === 'canvas' ? {} : originalLoad.call(this, request, ...args);
    };
    ({ CanvasManager } = await import('./canvas.js'));
} finally {
    Module._load = originalLoad;
    if (originalDOMMatrix) Object.defineProperty(globalThis, 'DOMMatrix', originalDOMMatrix);
    else delete globalThis.DOMMatrix;
}

const clone = value => structuredClone(value);
const firstArgs = mock => mock.mock.calls[0].arguments;

function historicalReferencesHarness(items) {
    return Object.assign(Object.create(CanvasManager.prototype), {
        items: new Map(items.map(data => [data.id, { data }])),
        graphView: { connections: [] },
        _getItemMediaType: data => data.mediaType || data.nodeType,
        _copyableFilePath: data => data.filePath,
        _mediaOutputPortName: () => 'out'
    });
}

test('minified video control layout resolves the stage scale without leaking default-parameter temporaries', () => {
    const method = CanvasManager.prototype._layoutVideoControlGroup.toString();
    const code = transformSync(`globalThis.Fixture = class { ${method} };`, { minify: true, target: 'es2019' }).code;
    const scales = [];
    const Fixture = runInNewContext(code, { getVideoControlLayout(scale) { scales.push(scale); return {}; } });
    const fixture = new Fixture();
    fixture.stage = { scaleX: () => 0.5 };
    const controls = { visible() {}, y() {}, findOne: () => null, find: () => [] };
    fixture._layoutVideoControlGroup(controls, 320, 180);
    fixture._layoutVideoControlGroup(controls, 320, 180, 2);
    assert.deepEqual(scales, [0.5, 2]);
    assert.doesNotThrow(() => fixture._layoutVideoControlGroup(null, 320, 180));
});

test('reopening legacy video results restores every bound medium even when references saved images only', () => {
    const sources = ['image', 'video', 'audio'].map((mediaType, index) => ({
        id: `source-${index}`, mediaType, filePath: `/source.${['png', 'mp4', 'wav'][index]}`,
        referenceAnnotation: ['人物', '动作', '旁白'][index]
    }));
    const record = {
        nodeType: 'video', references: [{ filePath: '/cache/compressed.jpg' }],
        referenceBindings: sources.map((source, index) => ({ position: index + 1, filePath: source.filePath,
            mediaType: source.mediaType, sourceNodeId: source.id, sourceNodeIds: [source.id] })),
        promptDraftConfig: { prompt: 'A B', referenceCitationOccurrences: sources.map((source, index) => ({
            id: `citation-${index}`, connectionId: `old-${index}`, sourceNodeId: source.id, offset: index,
            missing: index > 0
        })) }
    };
    const before = structuredClone(record);
    const result = { id: 'result', mediaType: 'video', filePath: '/result.mp4', generation: record };
    const manager = historicalReferencesHarness([...sources, result]);
    const links = manager._getHistoricalGenerationReferenceConnections(result.id, 'video', record);
    assert.deepEqual(links.map(link => link.nodeId), sources.map(source => source.id));
    const draft = { id: 'draft', nodeType: 'video', composerDraft: true, composerSourceItemId: result.id,
        composerUseSourceAsReference: false, composerReferenceConnections: links,
        composerReferenceItemIds: links.map(link => link.nodeId), config: getGenerationReuseConfig(result) };
    const state = manager._generationComposerCitationState(draft);
    assert.deepEqual(state.labels, ['图一', '视频一', '音频一']);
    assert.ok(state.occurrences.every(entry => !entry.missing));
    assert.deepEqual(state.occurrences.map(entry => entry.sourceNodeId), sources.map(source => source.id));
    assert.deepEqual(record, before, 'Reopening must not mutate the saved generation snapshot');
});

test('missing historical source IDs stay missing instead of rebinding to duplicate files or current connections', () => {
    const image = { id: 'image', mediaType: 'image', filePath: '/image.png' };
    const duplicate = { id: 'replacement', mediaType: 'video', filePath: '/video.mp4' };
    const manager = historicalReferencesHarness([image, duplicate]);
    manager.graphView.connections = [{ from: { nodeId: duplicate.id }, to: { nodeId: 'result', port: 'source' } }];
    const record = { references: [{ filePath: '/cache.jpg' }], referenceBindings: [
        { position: 1, sourceNodeId: image.id, filePath: image.filePath },
        { position: 2, sourceNodeId: 'removed', filePath: duplicate.filePath }
    ] };
    assert.deepEqual(manager._getHistoricalGenerationReferenceConnections('result', 'video', record), [{ nodeId: image.id, port: 'out' }]);
});

test('historical reconstruction preserves legacy path-only references and image-only constraints', () => {
    const sources = [{ id: 'image', mediaType: 'image', filePath: '/image.png' },
        { id: 'video', mediaType: 'video', filePath: '/video.mp4' }];
    const manager = historicalReferencesHarness(sources);
    const record = { references: sources.map(source => ({ filePath: source.filePath })) };
    assert.equal(manager._getHistoricalGenerationReferenceConnections('result', 'video', record).length, 2);
    assert.deepEqual(manager._getHistoricalGenerationReferenceConnections('result', 'image', record), [{ nodeId: 'image', port: 'out' }]);
});

test('task progress only redraws nodes whose visual state changed, including in-place updates', () => {
    const refreshed = [];
    const manager = Object.assign(Object.create(CanvasManager.prototype), {
        items: new Map(['playing', 'pending'].map(id => [id, { data: { kind: 'op', nodeType: 'video' } }])),
        generationTaskStates: new Map(), refreshOpNode: id => refreshed.push(id)
    });
    const playing = { id: 'old', kind: 'video', status: 'success', params: { nodeId: 'playing' } };
    const pending = { id: 'new', kind: 'video', status: 'running', params: { nodeId: 'pending', syncStage: 'processing' } };
    manager.setGenerationTaskStates([pending, playing]);
    assert.deepEqual(refreshed, ['pending', 'playing']);
    refreshed.length = 0;
    pending.progress = 40;
    manager.setGenerationTaskStates([pending, playing]);
    assert.deepEqual(refreshed, []);
    pending.status = 'failed';
    manager.setGenerationTaskStates([pending, playing]);
    assert.deepEqual(refreshed, ['pending']);
    refreshed.length = 0;
    manager.setGenerationTaskStates([playing]);
    assert.deepEqual(refreshed, ['pending']);
});

test('video covers do not start a quality reload merely because the pointer enters them', () => {
    const manager = Object.assign(Object.create(CanvasManager.prototype), {
        resourceSaverMode: true, _getItemMediaType: () => 'video'
    });
    const item = { data: { mediaType: 'video' }, group: { getLayer: () => ({}) } };
    manager._scheduleResourceSaverPromote(item);
    assert.equal(item.hoverTimer, undefined);
});

test('image and video titles use readable filenames, respect manual names and follow the visible stack result', () => {
    const manager = Object.create(CanvasManager.prototype);
    for (const mediaType of ['image', 'video']) {
        const filePath = `C:/output/雨夜街道_${mediaType === 'image' ? '图片' : '视频'}_001.${mediaType === 'image' ? 'png' : 'mp4'}`;
        const item = { id: 'media', kind: 'media', mediaType, filePath };
        assert.equal(manager._mediaDisplayName(item), filePath.split('/').pop().replace(/\.[^.]+$/, ''));
        assert.equal(manager._canEditMediaTitle(item), true);
        assert.equal(manager._mediaDisplayName({ ...item, displayName: 'Manual title' }), 'Manual title');
        const generator = { id: 'generator', kind: 'op', nodeType: mediaType, filePath: '/stale.png' };
        appendGeneratorResult(generator, { filePath });
        appendGeneratorResult(generator, { filePath: '/second_result.webp' });
        assert.equal(manager._mediaDisplayName(generator), manager._mediaDisplayName(item));
        rotateGeneratorResults(generator);
        assert.equal(manager._mediaDisplayName(generator), 'second_result');
        assert.equal(manager._canEditMediaTitle(generator), true);
        assert.equal(manager._canEditMediaTitle({ kind: 'op', nodeType: mediaType }), false);
    }
});

test('new filenames preserve explicit source/output roles in renderer and main-process planning', () => {
    const manager = Object.create(CanvasManager.prototype);
    for (const filePath of ['/雨夜街道_图片_001.png', '/雨夜街道_视频_001.mp4']) {
        for (const kind of ['source', 'output']) {
            const reference = { filePath, kind };
            assert.equal(manager._getPlanReferenceKind(reference), kind);
            assert.equal(PlanService.prototype.normalizeReferenceKind(reference), kind);
            assert.equal(planCore.PlanService.prototype.normalizeReferenceKind(reference), kind);
        }
    }
});

test('legacy image-result migration preserves the primary custom name without copying it onto sibling results', () => {
    const manager = Object.assign(Object.create(CanvasManager.prototype), { graphView: null });
    const item = { id: 'legacy', kind: 'op', nodeType: 'image', displayName: 'User title', config: {} };
    appendGeneratorResult(item, { filePath: '/first.png' });
    appendGeneratorResult(item, { filePath: '/second.png' });
    const items = [item];
    manager._migrateCompletedImageGeneratorItems(items);
    assert.equal(items[0].displayName, 'User title');
    assert.equal(items[0].filePath, '/first.png');
    assert.equal(items[1].displayName, undefined);
    assert.equal(items[1].filePath, '/second.png');
});

function deletionHarness(t, items) {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    globalThis.window = { flowCanvas: { platform: 'win32' } };
    t.after(() => {
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
        else delete globalThis.window;
    });
    const manager = Object.assign(Object.create(CanvasManager.prototype), {
        items: new Map(), selectedItems: new Set(), storeData: { items },
        graphView: { removeNode: t.mock.fn() },
        _removePersistentTextEditor: t.mock.fn(), _removeItemFromPlanReferences: t.mock.fn(),
        _unloadContent: t.mock.fn(), _refreshCanvasBoundary: t.mock.fn(), refreshOpNode: t.mock.fn(),
        emit: t.mock.fn(), _showCanvasStatus: t.mock.fn(),
        clearSelection() { this.selectedItems.clear(); },
        selectItem(id) { this.selectedItems.add(id); },
        _createOpNode(data) { this.items.set(data.id, { data, group: {
            x: () => data.x || 0, y: () => data.y || 0, destroy: t.mock.fn()
        } }); }
    });
    items.forEach(data => manager._createOpNode(data));
    return manager;
}

function duplicationHarness(t, items, connections) {
    const manager = deletionHarness(t, items);
    manager.plans = new Map();
    manager._createCard = data => manager._createOpNode(data);
    manager._syncGenerationReferenceBadge = t.mock.fn();
    manager.graphView = Object.assign(Object.create(GraphView.prototype), {
        canvas: manager, connections: clone(connections),
        renderPorts: t.mock.fn(), drawEdge: t.mock.fn()
    });
    return manager;
}

test('duplicating a node keeps ordered material inputs and citation bindings without rewiring downstream nodes', t => {
    const image = { id: 'image', mediaType: 'image', filePath: '/image.png' };
    const audio = { id: 'audio', mediaType: 'audio', filePath: '/audio.wav' };
    const target = { id: 'target', kind: 'op', nodeType: 'video', config: {
        prompt: 'Scene and voice', referenceCitationIds: ['image-edge', 'audio-edge'],
        referenceCitationLabels: ['image', 'audio'], referenceCitationOffsets: { 'image-edge': 0, 'audio-edge': 6 },
        referenceCitationAnnotations: { 'image-edge': 'scene' },
        referenceCitationOccurrences: [{ id: 'citation', connectionId: 'image-edge', sourceNodeId: 'image', offset: 0 }]
    } };
    const next = { id: 'next', kind: 'op', nodeType: 'video', config: {} };
    const connections = [
        { id: 'image-edge', from: { nodeId: image.id, port: 'out' }, to: { nodeId: target.id, port: 'source' } },
        { id: 'audio-edge', from: { nodeId: audio.id, port: 'out' }, to: { nodeId: target.id, port: 'source' } },
        { id: 'downstream', from: { nodeId: target.id, port: 'video' }, to: { nodeId: next.id, port: 'source' } }
    ];
    const before = clone(target);
    const manager = duplicationHarness(t, [image, audio, target, next], connections);
    const [copy] = manager.duplicateItems([target.id]);
    const edges = manager.graphView.connections.slice(connections.length);
    assert.deepEqual(manager.graphView.connections.slice(0, connections.length), connections);
    assert.deepEqual(edges.map(edge => [edge.from.nodeId, edge.to.nodeId, edge.to.port]),
        [[image.id, copy.id, 'source'], [audio.id, copy.id, 'source']]);
    assert.deepEqual(copy.config.referenceCitationIds, edges.map(edge => edge.id));
    assert.deepEqual(copy.config.referenceCitationOffsets, { [edges[0].id]: 0, [edges[1].id]: 6 });
    assert.deepEqual(copy.config.referenceCitationAnnotations, { [edges[0].id]: 'scene' });
    assert.equal(copy.config.referenceCitationOccurrences[0].connectionId, edges[0].id);
    assert.equal(manager._generationComposerCitationState(copy).occurrences[0].missing, false);
    assert.deepEqual(target, before);
    assert.equal(new Set(manager.graphView.connections.map(edge => edge.id)).size, connections.length + 2);
    assert.equal(manager.graphView.drawEdge.mock.callCount(), 2);
});

test('multi-selection duplication remaps internal inputs to cloned sources and keeps external inputs', t => {
    const image = { id: 'image', mediaType: 'image', filePath: '/image.png' };
    const audio = { id: 'audio', mediaType: 'audio', filePath: '/audio.wav' };
    const target = { id: 'target', kind: 'op', nodeType: 'video', config: {
        prompt: 'Scene', referenceCitationIds: ['internal'], referenceCitationLabels: ['image'],
        referenceCitationOffsets: { internal: 0 },
        referenceCitationOccurrences: [{ id: 'citation', connectionId: 'internal', sourceNodeId: image.id, offset: 0 }]
    } };
    const connections = [
        { id: 'internal', from: { nodeId: image.id, port: 'out' }, to: { nodeId: target.id, port: 'source' } },
        { id: 'external', from: { nodeId: audio.id, port: 'out' }, to: { nodeId: target.id, port: 'source' } }
    ];
    const manager = duplicationHarness(t, [image, audio, target], connections);
    const [targetCopy, imageCopy] = manager.duplicateItems([target.id, image.id, image.id]);
    assert.equal(manager.storeData.items.length, 5, 'Repeated selected IDs must create only one copy');
    const edges = manager.graphView.connections.slice(connections.length);
    assert.deepEqual(edges.map(edge => [edge.from.nodeId, edge.to.nodeId]),
        [[imageCopy.id, targetCopy.id], [audio.id, targetCopy.id]]);
    assert.equal(targetCopy.config.referenceCitationOccurrences[0].sourceNodeId, imageCopy.id);
    assert.equal(manager._generationComposerCitationState(targetCopy).occurrences[0].missing, false);
    assert.deepEqual(manager.graphView.serialize().slice(0, connections.length), connections);
});

test('duplicating generated media preserves history links and legacy draft citation offsets', t => {
    const image = { id: 'image', mediaType: 'image', filePath: '/image.png' };
    const result = { id: 'result', mediaType: 'video', filePath: '/output.mp4', generation: {
        referenceBindings: [{ sourceNodeId: image.id, sourceNodeIds: [image.id], filePath: image.filePath }]
    }, generationPromptDraft: { referenceCitationIds: ['history'], referenceCitationOffsets: { history: 4 } } };
    const connections = [{ id: 'history', kind: 'history',
        from: { nodeId: image.id, port: 'out' }, to: { nodeId: result.id, port: 'source' } }];
    const manager = duplicationHarness(t, [image, result], connections);
    const [copy] = manager.duplicateItems([result.id]);
    const edge = manager.graphView.connections[1];
    assert.equal(edge.kind, 'history');
    assert.equal(edge.to.nodeId, copy.id);
    assert.equal(edge.from.nodeId, image.id);
    assert.deepEqual(copy.generationPromptDraft.referenceCitationIds, [edge.id]);
    assert.deepEqual(copy.generationPromptDraft.referenceCitationOffsets, { [edge.id]: 4 });
    assert.deepEqual(copy.generation, result.generation);
    assert.deepEqual(manager.graphView.serialize()[1], edge);
});

test('duplicating a generated result with its material reopens using the copied material', t => {
    const image = { id: 'image', mediaType: 'image', filePath: '/image.png' };
    const draft = { prompt: 'Scene', referenceCitationIds: ['history'], referenceCitationLabels: ['image'],
        referenceCitationOccurrences: [{ id: 'citation', connectionId: 'history', sourceNodeId: image.id, offset: 0 }] };
    const record = { nodeType: 'video', config: clone(draft), promptDraftConfig: clone(draft),
        references: [{ itemId: image.id, filePath: image.filePath }],
        referenceBindings: [{ position: 1, connectionId: 'history', sourceNodeId: image.id,
            sourceNodeIds: [image.id], filePath: image.filePath }] };
    const result = { id: 'result', kind: 'op', nodeType: 'video', generation: clone(record), config: clone(draft) };
    appendGeneratorResult(result, { filePath: '/output.mp4', item: { generation: clone(record) } });
    const before = clone(result);
    const manager = duplicationHarness(t, [image, result], [{ id: 'history', kind: 'history',
        from: { nodeId: image.id, port: 'out' }, to: { nodeId: result.id, port: 'source' } }]);
    const [copy, material] = manager.duplicateItems([result.id, image.id]);
    const edge = manager.graphView.connections[1];
    const reopened = getGenerationRecord(copy);
    assert.deepEqual(manager._getHistoricalGenerationReferenceConnections(copy.id, 'video', reopened),
        [{ nodeId: material.id, port: 'out' }]);
    for (const copiedRecord of [copy.generation, copy.resultEntries[0].item.generation, copy.resultItems[0].generation]) {
        assert.equal(copiedRecord.references[0].itemId, material.id);
        assert.equal(copiedRecord.referenceBindings[0].sourceNodeId, material.id);
        assert.deepEqual(copiedRecord.referenceBindings[0].sourceNodeIds, [material.id]);
        assert.equal(copiedRecord.referenceBindings[0].connectionId, edge.id);
        for (const config of [copiedRecord.config, copiedRecord.promptDraftConfig]) {
            assert.equal(config.referenceCitationOccurrences[0].sourceNodeId, material.id);
            assert.equal(config.referenceCitationOccurrences[0].connectionId, edge.id);
        }
    }
    assert.deepEqual(result, before);
});

for (const kind of ['video', 'image']) {
    test(`deleting a duplicated ${kind} node preserves the original shared-file result and config`, t => {
        const source = { id: 'original', kind: 'op', nodeType: kind, config: { prompt: 'keep me' }, runStatus: 'done' };
        appendGeneratorResult(source, { filePath: `/shared.${kind === 'video' ? 'mp4' : 'png'}` });
        const before = clone(source);
        const manager = deletionHarness(t, [source]);
        const [copy] = manager.duplicateItems(['original']);
        assert.notEqual(copy.id, source.id);
        assert.notStrictEqual(copy.config, source.config);
        manager.removeItemById(copy.id);
        assert.deepEqual(source, before);
        assert.equal(manager.items.has(source.id), true);
        assert.equal(manager.items.has(copy.id), false);
        assert.equal(manager.refreshOpNode.mock.callCount(), 0);
    });
}

test('disk-file removal still invalidates all nodes using the removed file', t => {
    const items = ['original', 'copy'].map(id => {
        const data = { id, kind: 'op', nodeType: 'video', runStatus: 'done', filePath: '/shared.mp4' };
        appendGeneratorResult(data, { filePath: '/shared.mp4' });
        return data;
    });
    const manager = deletionHarness(t, items);
    manager.removeFile('/shared.mp4');
    assert.equal(manager.items.size, 0);
});

test('removing a duplicate preserves plan references to the original and legacy shared-file references', t => {
    const items = ['original', 'copy'].map(id => ({ id, filePath: '/shared.mp4' }));
    const manager = deletionHarness(t, items);
    const row = { references: [
        { itemId: 'original', filePath: '/shared.mp4' },
        { itemId: 'copy', filePath: '/shared.mp4' },
        { filePath: '/shared.mp4' }
    ] };
    manager.planService = { listPlans: () => [{ rows: [row] }] };
    manager._syncRowAssetCell = t.mock.fn();
    CanvasManager.prototype._removeItemFromPlanReferences.call(manager, 'copy', '/shared.mp4');
    assert.deepEqual(row.references, [{ itemId: 'original', filePath: '/shared.mp4' }, { filePath: '/shared.mp4' }]);
});

test('Agent handoff materializes the composer before returning a context that can outlive the popup', t => {
    const draft = { id: 'media-composer-original', kind: 'op', nodeType: 'image', composerDraft: true,
        composerSourceItemId: 'original', config: { prompt: 'Preserve this prompt', count: 2 } };
    const manager = Object.assign(Object.create(CanvasManager.prototype), {
        items: new Map([[draft.id, { data: draft }]]),
        _cacheMediaGenerationPromptDraft: t.mock.fn(),
        _materializeMediaComposerDraft(id) {
            assert.equal(id, draft.id); delete draft.composerDraft; return draft;
        },
        getAgentGenerationContext(id) {
            assert.equal(draft.composerDraft, undefined);
            return { nodeId: id, parameters: structuredClone(draft.config) };
        }
    });
    const context = manager.prepareAgentGenerationContext(draft.id);
    assert.equal(manager._cacheMediaGenerationPromptDraft.mock.callCount(), 1);
    assert.equal(context.nodeId, draft.id);
    assert.equal(context.parameters.count, 2);
});

test('Agent reference wiring uses stable source IDs and never reuses a same-path duplicate', t => {
    const target = { id: 'target', kind: 'op', nodeType: 'image' };
    const originals = [{ id: 'original', filePath: '/same.png' }, { id: 'copy', filePath: '/same.png' }];
    const connections = [];
    const manager = Object.assign(Object.create(CanvasManager.prototype), {
        items: new Map([target, ...originals].map(data => [data.id, { data }])),
        _getItemMediaType: () => 'image', _mediaOutputPortName: () => 'out',
        _isGeneratorInputConnection: (_target, connection) => connection.to.nodeId === target.id,
        graphView: { connections, connect: (from, to) => { const edge = { from, to }; connections.push(edge); return edge; } }
    });
    manager.connectAgentReferences(target.id, [{ sourceNodeId: 'original' }]);
    manager.items.delete('copy');
    manager.connectAgentReferences(target.id, [{ sourceNodeId: 'original' }]);
    assert.equal(connections.length, 1);
    assert.equal(connections[0].from.nodeId, 'original');
    assert.throws(() => manager.connectAgentReferences(target.id, [{ sourceNodeId: 'copy', filePath: '/same.png' }]), /已删除/);
});

test('selecting a restrictive video model reports overflow without disconnecting references', t => {
    const manager = Object.assign(Object.create(CanvasManager.prototype), {
        options: {}, graphView: { disconnect: t.mock.fn() }, _showCanvasStatus: t.mock.fn(),
        _normalizeVideoConfigForProfile: () => ({ referenceLimits: { image: 1, video: 0, audio: 0 } }),
        _opReferenceEntries: () => [1, 2, 3].map(index => ({ connection: { id: `edge-${index}` }, source: { mediaType: 'image' } })),
        _getItemMediaType: source => source.mediaType
    });
    const node = { kind: 'op', nodeType: 'video', config: {} };
    manager._applyImageGenerationProviderSelection(node, { id: 'restricted', model: 'restricted' });
    assert.equal(manager.graphView.disconnect.mock.callCount(), 0);
    assert.deepEqual(manager._getVideoReferenceOverflow(node, { referenceLimits: { image: 1 } }), ['edge-2', 'edge-3']);
});

test('over-limit video references block both composer and direct execution before clearing results', async t => {
    const node = { id: 'video', kind: 'op', nodeType: 'video', config: { prompt: 'keep prompt', model: 'restricted' },
        resultFilePaths: ['/previous.mp4'] };
    const message = { textContent: '', dataset: {} };
    const manager = Object.assign(Object.create(CanvasManager.prototype), {
        items: new Map([[node.id, { data: node }]]),
        _generationComposer: { nodeId: node.id, element: { querySelector: () => message } },
        _generationComposerCitationState: () => ({ occurrences: [] }), _hasUpstreamPrompt: () => false,
        _getVideoReferenceOverflow: () => ['extra-edge'],
        _renderGenerationComposerReferences: t.mock.fn(), _ensureRunner: t.mock.fn(), _showCanvasStatus: t.mock.fn()
    });
    await manager._runGeneratorFromComposer(node.id);
    assert.equal(message.dataset.state, 'error');
    assert.equal((await manager.runFromNode(node.id)).ok, false);
    assert.equal(manager._ensureRunner.mock.callCount(), 0);
    assert.deepEqual(node.resultFilePaths, ['/previous.mp4']);
});

function deferred() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
}

test('loading a generated media card repairs a stale placeholder ratio and retains uniform user scaling', () => {
    const manager = Object.create(CanvasManager.prototype);
    const data = { width: 211, height: 264, generation: { nodeType: 'image', replacedGenerator: true } };
    assert.deepEqual(manager._resolveMediaDisplaySize(data, 3840, 2160), { width: 264, height: 148.5 });
    assert.deepEqual(manager._resolveMediaDisplaySize({ ...data, width: 960, height: 540 }, 3840, 2160), { width: 960, height: 540 });
    assert.deepEqual(manager._resolveMediaDisplaySize({ width: 211, height: 264 }, 3840, 2160), { width: 211, height: 264 });
});

for (const failure of ['create-card', 'convert-edges', null]) {
    test(`image replacement retains its generator until landing succeeds: ${failure || 'success'}`, async t => {
        const source = { id: 'image', kind: 'op', nodeType: 'image', config: { prompt: 'retained prompt' },
            x: 20, y: 30, width: 400, height: 300 };
        const original = clone(source);
        const edges = [{ id: 'input', from: { nodeId: 'reference', port: 'out' }, to: { nodeId: source.id, port: 'source' } }];
        const oldGroup = { x: () => 20, y: () => 30, getAttr: () => null, destroy: t.mock.fn() };
        const newGroup = { destroy: t.mock.fn() };
        const oldEntry = { data: source, group: oldGroup };
        const error = new ReferenceError('fixture is not defined');
        const manager = Object.assign(Object.create(CanvasManager.prototype), {
            items: new Map([[source.id, oldEntry]]), selectedItems: new Set([source.id]),
            _opReferenceEntries: () => [], _unloadContent: t.mock.fn(),
            graphView: { serialize: () => clone(edges), load: t.mock.fn(), convertGeneratorOutputNode() {
                assert.equal(oldGroup.destroy.mock.callCount(), 0);
                if (failure === 'convert-edges') throw error;
            } },
            async _createCard(data) {
                assert.equal(oldGroup.destroy.mock.callCount(), 0);
                if (failure === 'create-card') throw error;
                this.items.set(data.id, { data, group: newGroup });
            },
            _disposeGeneratorPreviewMedia: t.mock.fn(), _scheduleCullCheck: t.mock.fn(),
            selectItem: t.mock.fn(), _scheduleSelectionToolbarSync: t.mock.fn(), emit: t.mock.fn()
        });
        const pending = manager._convertImageGeneratorToMedia(source, { image: '/result.png',
            _resultItem: { pixelWidth: 3840, pixelHeight: 2160 } }, '/result.png');
        if (failure) {
            await assert.rejects(pending, candidate => candidate === error);
            assert.deepEqual(source, original);
            assert.strictEqual(manager.items.get(source.id), oldEntry);
            assert.equal(oldGroup.destroy.mock.callCount(), 0);
            assert.deepEqual(firstArgs(manager.graphView.load)[0], edges);
            assert.equal(newGroup.destroy.mock.callCount(), failure === 'convert-edges' ? 1 : 0);
        } else {
            assert.strictEqual(await pending, source);
            assert.equal(source.kind, 'media');
            assert.equal(source.filePath, '/result.png');
            assert.equal(source.width, 400);
            assert.equal(source.height, 225);
            assert.strictEqual(manager.items.get(source.id).group, newGroup);
            assert.equal(oldGroup.destroy.mock.callCount(), 1);
            assert.equal(newGroup.destroy.mock.callCount(), 0);
            assert.equal(manager.selectedItems.has(source.id), true);
        }
    });
}

function harness(t, { activeProjectId = 'original', staleSource = false } = {}) {
    const source = {
        id: 'source', kind: 'op', nodeType: 'image', config: { prompt: 'original prompt', model: 'image-model' },
        x: 10, y: 20, width: 400, height: 300, runStatus: 'running', runError: '', runStartedAt: 1234
    };
    const context = {
        projectId: 'original', expectedNode: clone(source), runState: { canceled: false }, operationId: 'run:source:settled'
    };
    const output = { image: 'local-res://%2Fone.png', _resultFilePath: '/one.png' };
    const landedSource = {
        id: source.id, kind: 'media', mediaType: 'image', filePath: '/one.png',
        x: 10, y: 20, width: 400, height: 300, generation: { nodeType: 'image', config: clone(source.config) }
    };
    const reply = {
        success: true, projectId: 'original', nodeId: source.id,
        sourceNode: clone(landedSource), resultNodeId: source.id, duplicate: false
    };
    const order = [];
    const flush = t.mock.fn(async () => { order.push('flush'); return true; });
    const landLocal = t.mock.fn(async () => { order.push('local'); return landedSource; });
    const landRemote = t.mock.fn(async () => { order.push('land-ipc'); return reply; });
    const statusRemote = t.mock.fn(async () => { order.push('status-ipc'); return { success: true }; });
    const visible = activeProjectId === 'original' && !staleSource
        ? source : { ...clone(source), config: { prompt: 'visible node with the same ID' } };
    const manager = Object.assign(Object.create(CanvasManager.prototype), {
        storeData: { activeGroupId: activeProjectId }, items: new Map([[source.id, { data: visible }]]),
        options: { flushBoard: flush }, _landResult: landLocal,
        emit: t.mock.fn(), _scheduleSelectionToolbarSync: t.mock.fn()
    });
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    globalThis.window = { flowCanvas: { mcp: { landGenerationResult: landRemote, updateGenerationNodeStatus: statusRemote } } };
    t.after(() => {
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
        else delete globalThis.window;
    });
    return { manager, source, context, output, landedSource, reply, visible, order, flush, landLocal, landRemote, statusRemote };
}

test('the current project and live source object land locally and await card creation', async t => {
    const h = harness(t);
    const gate = deferred();
    h.landLocal.mock.mockImplementation(() => gate.promise);
    const pending = h.manager._landRunResult(h.source, h.output, h.context);
    assert.equal(h.landLocal.mock.callCount(), 1);
    assert.strictEqual(firstArgs(h.landLocal)[0], h.source);
    assert.strictEqual(firstArgs(h.landLocal)[1], h.output);
    assert.equal(h.flush.mock.callCount(), 0);
    assert.equal(h.landRemote.mock.callCount(), 0);
    gate.resolve(h.landedSource);
    assert.strictEqual(await pending, h.landedSource);
});

test('offscreen results flush first, target the captured project, and update the stale runner object', async t => {
    const h = harness(t, { activeProjectId: 'other' });
    const expectedBefore = clone(h.context.expectedNode);
    const visibleBefore = clone(h.visible);
    const gate = deferred();
    h.flush.mock.mockImplementation(() => { h.order.push('flush'); return gate.promise; });
    const pending = h.manager._landRunResult(h.source, h.output, h.context);
    assert.equal(h.landRemote.mock.callCount(), 0);
    gate.resolve(true);
    const result = await pending;
    assert.strictEqual(result, h.reply);
    assert.deepEqual(h.order, ['flush', 'land-ipc']);
    assert.equal(h.landLocal.mock.callCount(), 0);
    assert.deepEqual(firstArgs(h.landRemote)[0], {
        projectId: 'original', nodeId: 'source', expectedNode: expectedBefore, output: h.output,
        operationId: JSON.stringify(['original', 'source', '/one.png'])
    });
    assert.deepEqual(h.source, h.reply.sourceNode);
    assert.equal(Object.hasOwn(h.source, 'nodeType'), false);
    assert.equal(Object.hasOwn(h.source, 'config'), false);
    assert.deepEqual(h.context.expectedNode, expectedBefore);
    assert.deepEqual(h.visible, visibleBefore);
    assert.equal(h.manager.storeData.activeGroupId, 'other');
});

test('switching back to the same project still uses IPC when the runner owns a stale source object', async t => {
    const h = harness(t, { staleSource: true });
    const visibleBefore = clone(h.visible);
    await h.manager._landRunResult(h.source, h.output, h.context);
    assert.equal(h.landLocal.mock.callCount(), 0);
    assert.equal(h.landRemote.mock.callCount(), 1);
    assert.deepEqual(h.visible, visibleBefore);
});

test('an in-project config edit blocks landing without flush, IPC, or overwriting the edit', async t => {
    const h = harness(t);
    h.source.config.prompt = 'manual edit';
    const before = clone(h.source);
    await assert.rejects(h.manager._landRunResult(h.source, h.output, h.context), /\u8282\u70b9\u5df2\u4fee\u6539/);
    assert.deepEqual(h.source, before);
    assert.equal(h.landLocal.mock.callCount(), 0);
    assert.equal(h.flush.mock.callCount(), 0);
    assert.equal(h.landRemote.mock.callCount(), 0);
});

test('geometry, status, thumbnail bookkeeping and preview dimensions do not block current-project landing', async t => {
    const h = harness(t);
    h.source.x = -500;
    h.source.y = 880;
    h.source.runStatus = 'queued';
    h.source.runError = 'transient error';
    h.source.runStartedAt = 9876;
    h.source._previewToken = 3;
    h.source._previewImage = { loaded: true };
    h.source.generatorUiVersion = 1;
    h.manager._storeResolvedMediaSize(h.manager.items.get(h.source.id), 512, 256);
    setGeneratorResultLayout(h.source, 'branched');
    assert.equal(generationNodeSignature(h.source), generationNodeSignature(h.context.expectedNode));
    assert.strictEqual(await h.manager._landRunResult(h.source, h.output, h.context), h.landedSource);
    assert.equal(h.landLocal.mock.callCount(), 1);
    assert.equal(h.landRemote.mock.callCount(), 0);
});

test('cancellation while flush is pending prevents generation landing IPC', async t => {
    const h = harness(t, { activeProjectId: 'other' });
    const before = clone(h.source);
    const gate = deferred();
    h.flush.mock.mockImplementation(() => gate.promise);
    const pending = h.manager._landRunResult(h.source, h.output, h.context);
    assert.equal(h.flush.mock.callCount(), 1);
    h.context.runState.canceled = true;
    gate.resolve(true);
    await assert.rejects(pending, { code: 'GENERATION_CANCELED' });
    assert.equal(h.landRemote.mock.callCount(), 0);
    assert.equal(h.landLocal.mock.callCount(), 0);
    assert.deepEqual(h.source, before);
});

for (const activeProjectId of ['original', 'other']) {
    test(`already-canceled runs do not land or flush in ${activeProjectId}`, async t => {
        const h = harness(t, { activeProjectId });
        h.context.runState.canceled = true;
        await assert.rejects(h.manager._landRunResult(h.source, h.output, h.context), { code: 'GENERATION_CANCELED' });
        assert.equal(h.landLocal.mock.callCount(), 0);
        assert.equal(h.landRemote.mock.callCount(), 0);
        assert.equal(h.flush.mock.callCount(), 0);
    });
}

for (const failure of ['conflict', 'rejection']) {
    test(`a flush ${failure} prevents landing and status IPC`, async t => {
        const h = harness(t, { activeProjectId: 'other' });
        h.flush.mock.mockImplementation(async () => {
            if (failure === 'rejection') throw new Error('flush failed');
            return false;
        });
        await assert.rejects(h.manager._landRunResult(h.source, h.output, h.context));
        await assert.rejects(h.manager._persistRunStatus(h.source, h.context));
        assert.equal(h.landRemote.mock.callCount(), 0);
        assert.equal(h.statusRemote.mock.callCount(), 0);
        assert.equal(h.landLocal.mock.callCount(), 0);
    });
}

for (const failure of ['empty result', 'rejection']) {
    test(`local landing ${failure} is not reported as success`, async t => {
        const h = harness(t);
        h.landLocal.mock.mockImplementation(async () => {
            if (failure === 'rejection') throw new Error('card creation failed');
            return null;
        });
        await assert.rejects(h.manager._landRunResult(h.source, h.output, h.context));
        assert.equal(h.landRemote.mock.callCount(), 0);
    });
}

for (const [name, reply] of [
    ['explicit failure', { success: false, error: 'SOURCE_CHANGED', sourceNode: { id: 'must-not-replace' } }],
    ['missing reply', undefined],
    ['empty reply', {}],
    ['missing success flag', { sourceNode: { id: 'must-not-replace' } }]
]) {
    test(`landing IPC ${name} rejects and preserves the stale runner source`, async t => {
        const h = harness(t, { activeProjectId: 'other' });
        const before = clone(h.source);
        h.landRemote.mock.mockImplementation(async () => reply);
        await assert.rejects(h.manager._landRunResult(h.source, h.output, h.context),
            reply?.error ? { message: reply.error } : Error);
        assert.deepEqual(h.source, before);
        assert.equal(h.landLocal.mock.callCount(), 0);
    });
}

test('landing IPC rejection propagates without replacing the source', async t => {
    const h = harness(t, { activeProjectId: 'other' });
    const before = clone(h.source);
    const error = new Error('IPC disconnected');
    h.landRemote.mock.mockImplementation(async () => { throw error; });
    await assert.rejects(h.manager._landRunResult(h.source, h.output, h.context), candidate => candidate === error);
    assert.deepEqual(h.source, before);
});

test('an unavailable landing bridge or missing original project is not a successful no-op', async t => {
    const h = harness(t, { activeProjectId: 'other' });
    await assert.rejects(h.manager._landRunResult(h.source, h.output, { ...h.context, projectId: null }));
    delete window.flowCanvas.mcp.landGenerationResult;
    await assert.rejects(h.manager._landRunResult(h.source, h.output, h.context));
    assert.equal(h.flush.mock.callCount(), 0);
    assert.equal(h.landLocal.mock.callCount(), 0);
});

test('a text-only output does not enter generation landing', async t => {
    const h = harness(t, { activeProjectId: 'other' });
    assert.equal(await h.manager._landRunResult(h.source, { text: 'generated text' }, h.context), null);
    assert.equal(h.landRemote.mock.callCount(), 0);
    assert.equal(h.landLocal.mock.callCount(), 0);
    assert.equal(h.flush.mock.callCount(), 0);
});

for (const status of ['error', 'canceled']) {
    test(`offscreen ${status} status flushes and targets the original project with its expected snapshot`, async t => {
        const h = harness(t, { activeProjectId: 'other' });
        h.source.runStatus = status;
        h.source.runError = 'terminal reason';
        const before = clone(h.source);
        const visibleBefore = clone(h.visible);
        const gate = deferred();
        h.flush.mock.mockImplementation(() => { h.order.push('flush'); return gate.promise; });
        const pending = h.manager._persistRunStatus(h.source, h.context);
        assert.equal(h.statusRemote.mock.callCount(), 0);
        gate.resolve(true);
        await pending;
        assert.deepEqual(h.order, ['flush', 'status-ipc']);
        assert.deepEqual(firstArgs(h.statusRemote)[0], {
            projectId: 'original', nodeId: 'source', expectedNode: h.context.expectedNode,
            status, error: 'terminal reason', operationId: h.context.operationId
        });
        assert.equal(h.manager.emit.mock.callCount(), 0);
        assert.deepEqual(h.source, before);
        assert.deepEqual(h.visible, visibleBefore);
    });
}

test('current-project status emits a change without a flush or IPC', async t => {
    const h = harness(t);
    await h.manager._persistRunStatus(h.source, h.context);
    assert.deepEqual(firstArgs(h.manager.emit), ['change']);
    assert.equal(h.flush.mock.callCount(), 0);
    assert.equal(h.statusRemote.mock.callCount(), 0);
});

test('status from a stale source in the current project still uses the authoritative IPC writer', async t => {
    const h = harness(t, { staleSource: true });
    await h.manager._persistRunStatus(h.source, h.context);
    assert.equal(h.statusRemote.mock.callCount(), 1);
    assert.equal(h.manager.emit.mock.callCount(), 0);
});

for (const failure of ['explicit failure', 'rejection']) {
    test(`status IPC ${failure} is surfaced to the caller`, async t => {
        const h = harness(t, { activeProjectId: 'other' });
        h.statusRemote.mock.mockImplementation(async () => {
            if (failure === 'rejection') throw new Error('status write failed');
            return { success: false, error: 'status write failed' };
        });
        await assert.rejects(h.manager._persistRunStatus(h.source, h.context), { message: 'status write failed' });
        assert.equal(h.manager.emit.mock.callCount(), 0);
    });
}

test('empty status acknowledgements cannot silently pass persistence', async t => {
    const h = harness(t, { activeProjectId: 'other' });
    for (const result of [undefined, {}]) {
        h.statusRemote.mock.mockImplementation(async () => result);
        await assert.rejects(h.manager._persistRunStatus(h.source, h.context), /状态保存失败/);
    }
});

test('cycling a stack candidate changes the signature and active upstream output, blocking an in-flight landing', async t => {
    const h = harness(t);
    appendGeneratorResult(h.source, { filePath: '/old-one.png' });
    appendGeneratorResult(h.source, { filePath: '/old-two.png' });
    h.context.expectedNode = clone(h.source);
    const beforeOutput = generatorResultOutput(h.source);
    const beforePaths = [...h.source.resultFilePaths].sort();
    rotateGeneratorResults(h.source);
    assert.deepEqual([...h.source.resultFilePaths].sort(), beforePaths);
    assert.notEqual(generationNodeSignature(h.source), generationNodeSignature(h.context.expectedNode));
    assert.notDeepEqual(generatorResultOutput(h.source), beforeOutput);
    await assert.rejects(h.manager._landRunResult(h.source, h.output, h.context), /\u8282\u70b9\u5df2\u4fee\u6539/);
    assert.equal(h.landLocal.mock.callCount(), 0);
});
