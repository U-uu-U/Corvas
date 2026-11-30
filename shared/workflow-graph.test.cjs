const test = require('node:test');
const assert = require('node:assert/strict');
const { migrateSteps, normalizeGraph } = require('./workflow-graph.cjs');
const graph = () => migrateSteps([{ appId: 'rhino', instruction: 'Clean' }, { appId: 'blender', instruction: 'Render' }]);

test('legacy workflow steps migrate without losing application order or instructions', () => {
    const migrated = normalizeGraph(graph());
    assert.deepEqual(migrated.nodes.map(node => node.type), ['input', 'app', 'app', 'output']);
    assert.deepEqual(migrated.nodes.filter(node => node.type === 'app').map(node => [node.appId, node.instruction]), [['rhino', 'Clean'], ['blender', 'Render']]);
    assert.deepEqual(normalizeGraph(migrated), migrated);
});
test('sequential graph validation rejects branches, cycles, disconnected nodes and incompatible ports', () => {
    const cases = [
        draft => { draft.edges[1].from = 'input'; },
        draft => { draft.edges[2] = { from: 'step-2', to: 'step-1' }; },
        draft => { draft.edges[0].to = 'missing'; },
        draft => { draft.nodes[1].outputType = 'image'; draft.nodes[2].inputType = 'model'; },
        draft => { draft.nodes[1].id = draft.nodes[2].id; }
    ];
    for (const change of cases) { const draft = graph(); change(draft); assert.throws(() => normalizeGraph(draft)); }
});
