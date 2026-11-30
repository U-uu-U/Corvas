const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ApplicationCenter } = require('./application-center.cjs');
const { ExternalHandoffService } = require('./external-handoff.cjs');

function harness(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'corvas-app-center-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const servers = [
        { id: 'blender-a', name: 'Blender', enabled: true, status: 'connected', tools: [] },
        { id: 'other', name: 'Other', enabled: true, status: 'disconnected', tools: [] }
    ];
    const mcpClient = { list: () => ({ servers }), secrets: () => [], test: async ({ id }) => { servers.find(server => server.id === id).status = 'connected'; } };
    const board = { readProject: id => {
        if (id !== 'p') throw new Error('Project missing');
        return { revision: 3, items: [{ id: 'source', kind: 'text', text: 'Reference' }] };
    } };
    const handoff = new ExternalHandoffService({ directory, board, mcpClient });
    const opened = [];
    const options = { directory, mcpClient, handoff, validExecutable: file => file === '/chosen/editor.exe',
        openLocal: file => opened.push(file), openWeb: app => opened.push(app.url) };
    const center = new ApplicationCenter(options);
    handoff.getApplicationCenter = () => center;
    return { center, handoff, directory, options, opened, servers };
}

test('custom applications persist, reject unsafe URLs and cannot launch unselected executables', async t => {
    const h = harness(t), c = h.center;
    for (const url of ['file:///private', 'javascript:alert(1)', 'https://user:pass@example.test']) {
        assert.throws(() => c.saveApplication({ revision: 0, application: { name: 'App', kind: 'web', url } }));
    }
    assert.throws(() => c.saveApplication({ revision: 0, application: { name: 'App', kind: 'local', executablePath: '/chosen/editor.exe' } }), /选择程序/);
    c.grantExecutable('/chosen/editor.exe');
    const data = c.saveApplication({ revision: 0, application: { name: 'Editor', kind: 'local', executablePath: '/chosen/editor.exe', pinned: false } });
    const app = data.applications.find(app => app.name === 'Editor');
    await c.open({ id: app.id }); assert.deepEqual(h.opened, ['/chosen/editor.exe']);
    const restored = new ApplicationCenter(h.options);
    assert.equal(restored.list().applications.find(entry => entry.id === app.id).name, 'Editor');
    restored.saveApplication({ revision: 1, application: { ...app, enabled: false } });
    await assert.rejects(restored.open({ id: app.id }), /停用/);
    assert.throws(() => restored.saveApplication({ revision: 1, application: app }), /已更新/);
});

test('workflows capture application connections and original project without executing a model', async t => {
    const h = harness(t), c = h.center;
    const request = { workflowId: 'scene-animation', projectId: 'p', referenceNodeIds: ['source'], instruction: 'Preview only', requestId: 'one', revision: 0 };
    const task = c.createTask(request);
    assert.equal(task.target, 'workflow');
    assert.equal(task.workflow.steps[0].serverId, 'blender-a');
    assert.equal(task.references[0].nodeId, 'source');
    c.saveApplication({ revision: 0, application: { ...c.list().applications.find(app => app.id === 'blender'), serverId: 'other' } });
    assert.equal(c.createTask(request).id, task.id, 'retry uses the saved snapshot');
    assert.equal((await h.handoff.tools({ projectId: 'p', taskId: task.id })).servers[0].id, 'blender-a');
    assert.throws(() => c.createTask({ ...request, requestId: 'two' }), /已更新/);
    assert.throws(() => c.createTask({ ...request, instruction: 'Changed' }), /内容已变更/);
    c.removeWorkflow({ id: request.workflowId, revision: 1 });
    assert.equal(c.createTask(request).id, task.id, 'deleting a template keeps existing task receipts');
    const restored = new ExternalHandoffService({ directory: h.directory, board: h.handoff.board, mcpClient: h.handoff.mcpClient });
    assert.equal(restored.get({ projectId: 'p', taskId: task.id }).workflow.steps[0].serverId, 'blender-a');
});

test('workflow references block application deletion and disabled apps cannot be dispatched', t => {
    const h = harness(t), c = h.center;
    c.saveApplication({ revision: 0, application: { name: 'Site', kind: 'web', url: 'https://example.test' } });
    const app = c.list().applications.find(app => app.name === 'Site');
    c.saveWorkflow({ revision: 1, workflow: { name: 'Custom', steps: [{ appId: app.id, instruction: 'Create a preview' }] } });
    assert.throws(() => c.removeApplication({ revision: 2, id: app.id }), /工作流引用/);
    c.saveApplication({ revision: 2, application: { ...app, enabled: false } });
    assert.throws(() => c.createTask({ appId: app.id, projectId: 'p', instruction: 'Preview', requestId: 'off', referenceNodeIds: [], revision: 3 }), /停用/);
    assert.throws(() => c.removeApplication({ revision: 3, id: 'blender' }), /内置应用/);
});

test('web tasks have no implicit Rhino or unrelated MCP permissions', async t => {
    const h = harness(t);
    const task = h.center.createTask({ appId: 'tripo', projectId: 'p', instruction: 'Review', referenceNodeIds: [], requestId: 'web', revision: 0 });
    const tools = await h.handoff.tools({ projectId: 'p', taskId: task.id });
    assert.deepEqual(tools.servers, []);
    assert.equal(task.workflow.steps[0].kind, 'web');
    assert.equal(task.workflow.steps[0].url, 'https://studio.tripo3d.ai/');
    const long = 'Detailed task. '.repeat(200);
    const extended = h.center.createTask({ appId: 'tripo', projectId: 'p', instruction: long, referenceNodeIds: [], requestId: 'long', revision: 0 });
    assert.equal(extended.instruction, long);
});

test('manual runs open their saved website instead of a later application URL', async t => {
    const h = harness(t), c = h.center;
    const { migrateSteps } = require('../shared/workflow-graph.cjs');
    c.saveApplication({ revision: 0, application: { name: 'Saved site', kind: 'web', url: 'https://original.example/' } });
    const application = c.list().applications.find(app => app.name === 'Saved site');
    const graph = migrateSteps([{ appId: application.id, instruction: 'Review the saved site' }]);
    graph.nodes[1].mode = 'manual';
    c.saveWorkflow({ revision: 1, workflow: { name: 'Saved site run', graph } });
    const workflow = c.list().workflows.find(flow => flow.name === 'Saved site run');
    const task = c.createTask({ workflowId: workflow.id, projectId: 'p', referenceNodeIds: ['source'],
        revision: 2, requestId: 'saved-website', instruction: 'Review' });
    const request = { projectId: 'p', taskId: task.id, nodeId: 'step-1' };
    c.saveApplication({ revision: 2, application: { ...application, url: 'https://changed.example/' } });
    await c.openTaskApplication(request);
    await c.open({ id: application.id });
    assert.deepEqual(h.opened, ['https://original.example/', 'https://changed.example/']);
    await assert.rejects(c.openTaskApplication({ ...request, nodeId: 'output' }), /当前等待人工/);
    h.handoff.cancel({ projectId: 'p', taskId: task.id });
    await assert.rejects(c.openTaskApplication(request), /当前等待人工/);
});

test('authorized executable snapshots reach the task and Skill and survive application edits and restart', async t => {
    const h = harness(t), c = h.center;
    const { migrateSteps } = require('../shared/workflow-graph.cjs');
    const original = '/chosen/editor.exe', replacement = '/chosen/another.exe';
    c.validExecutable = h.options.validExecutable = file => [original, replacement].includes(file);
    c.grantExecutable(original);
    c.saveApplication({ revision: 0, application: { name: 'Selected program', kind: 'local', executablePath: original } });
    const application = c.list().applications.find(app => app.name === 'Selected program');
    const graph = migrateSteps([{ appId: application.id, instruction: 'Use the selected application' }]);
    graph.nodes[1].mode = 'manual';
    c.saveWorkflow({ revision: 1, workflow: { name: 'Saved program run', graph } });
    const workflow = c.list().workflows.find(flow => flow.name === 'Saved program run');
    assert.ok(c.skill({ workflowId: workflow.id }).markdown.includes(JSON.stringify(original)));
    const task = c.createTask({ workflowId: workflow.id, projectId: 'p', referenceNodeIds: ['source'],
        revision: 2, requestId: 'saved-program', instruction: 'Use selected program' });
    assert.equal(task.workflow.steps[0].executablePath, original);
    assert.equal(task.applicationSnapshot, true);
    c.grantExecutable(replacement);
    c.saveApplication({ revision: 2, application: { ...application, executablePath: replacement } });
    const handoff = new ExternalHandoffService({ directory: h.directory, board: h.handoff.board, mcpClient: h.handoff.mcpClient });
    const restored = new ApplicationCenter({ ...h.options, handoff });
    const scope = { projectId: 'p', taskId: task.id };
    await restored.openTaskApplication({ ...scope, nodeId: 'step-1' });
    assert.deepEqual(h.opened, [original]);
    const skill = handoff.skill(scope).markdown;
    assert.ok(skill.includes(JSON.stringify(original)));
    assert.ok(!skill.includes(JSON.stringify(replacement)));
    assert.throws(() => handoff.create({ projectId: 'p', target: 'workflow', requestId: 'untrusted-path',
        referenceNodeIds: [], instruction: 'untrusted', workflow: task.workflow }), /已授权应用/);
    const legacy = h.handoff.create({ projectId: 'p', target: 'workflow', requestId: 'legacy-no-program', referenceNodeIds: [],
        instruction: 'legacy', workflow: { ...task.workflow, steps: task.workflow.steps.map(({ executablePath: _path, ...step }) => step) } });
    await assert.rejects(c.openTaskApplication({ projectId: 'p', taskId: legacy.id, nodeId: 'step-1' }), /旧任务未保存程序路径/);
});

test('MCP-only applications connect without launching a program and reject disabled bindings', async t => {
    const h = harness(t), c = h.center;
    const data = c.saveApplication({ revision: 0, application: { name: 'Remote editor', kind: 'local', serverId: 'other' } });
    const app = data.applications.find(app => app.name === 'Remote editor');
    assert.deepEqual(await c.open({ id: app.id }), { connected: true });
    assert.deepEqual(h.opened, []);
    assert.equal(h.servers.find(server => server.id === 'other').status, 'connected');
    h.servers.find(server => server.id === 'other').enabled = false;
    await assert.rejects(c.open({ id: app.id }), /配置并启用/);
});

test('unreadable application storage is preserved and cannot be overwritten', t => {
    const h = harness(t), file = path.join(h.directory, 'application-center.json');
    fs.writeFileSync(file, '{bad');
    const c = new ApplicationCenter(h.options);
    assert.ok(c.list().error);
    assert.throws(() => c.saveWorkflow({ revision: 0, workflow: { name: 'x', steps: [{ appId: 'blender', instruction: 'x' }] } }));
    assert.equal(fs.readFileSync(file, 'utf8'), '{bad');
});

test('favorites retain three slots across legacy catalogs, replacements and restart', t => {
    const h = harness(t);
    const legacy = h.center.data;
    legacy.applications.forEach(app => { app.pinned = true; });
    fs.writeFileSync(path.join(h.directory, 'application-center.json'), JSON.stringify(legacy));
    const center = new ApplicationCenter(h.options);
    const snapshot = center.list();
    assert.equal(snapshot.applications.length, 6);
    assert.deepEqual(snapshot.applications.filter(app => app.pinned).map(app => app.id), ['relay', 'tripo', 'hunyuan']);
    const next = snapshot.applications.find(app => app.id === 'blender');
    assert.throws(() => center.saveApplication({ revision: 0, application: { ...next, pinned: true } }), /最多保留 3/);
    assert.equal(center.list().revision, 0);
    center.saveApplication({ revision: 0, application: { ...snapshot.applications[0], pinned: false } });
    center.saveApplication({ revision: 1, application: { ...next, pinned: true } });
    const restarted = new ApplicationCenter(h.options).list();
    assert.deepEqual(restarted.applications.filter(app => app.pinned).map(app => app.id), ['tripo', 'hunyuan', 'blender']);
    assert.equal(restarted.applications.length, 6);
});

test('visual Skills preserve handoff descriptions and run with Harness-owned tools without a canvas MCP binding', async t => {
    const h = harness(t), c = h.center;
    const { migrateSteps } = require('../shared/workflow-graph.cjs');
    const graph = migrateSteps([{ appId: 'tripo', instruction: 'Inspect the product and return a written result' }]);
    graph.nodes[1].acceptance = 'Explain the checked dimensions';
    graph.nodes[1].outputType = 'text';
    graph.edges[0].instruction = 'Use the supplied references; preserve their original names';
    c.saveWorkflow({ revision: 0, workflow: { name: 'Harness inspection', purpose: 'Produce a checked description', graph } });
    const templates = h.handoff.templates();
    const workflow = templates.templates.find(flow => flow.name === 'Harness inspection');
    const document = h.handoff.skill({ workflowId: workflow.workflowId });
    assert.match(document.markdown, /Use the supplied references/);
    assert.match(document.markdown, /Explain the checked dimensions/);
    assert.match(document.markdown, /Produce a checked description/);
    assert.doesNotMatch(document.markdown, /apiKey|headers|studio\.tripo3d\.ai/);
    const request = { workflowId: workflow.workflowId, revision: templates.revision, projectId: 'p', referenceNodeIds: ['source'], instruction: 'Inspect', requestId: 'skill-run' };
    const task = h.handoff.start(request), scope = { projectId: 'p', taskId: task.id }, owner = { ...scope, clientId: 'external-harness' };
    assert.equal(task.workflow.graph.nodes[1].mode, 'harness');
    assert.equal(task.status, 'queued');
    assert.equal(task.progress.currentStep, 1); assert.equal(task.progress.totalSteps, 1);
    assert.equal(task.currentTransition.instruction, graph.edges[0].instruction);
    assert.deepEqual((await h.handoff.tools(scope)).tools, []);
    h.handoff.claim(owner);
    h.handoff.node({ ...owner, nodeId: 'step-1', status: 'running', summary: 'Using browser inspection' });
    assert.throws(() => h.handoff.node({ ...owner, nodeId: 'step-1', status: 'completed', text: 'Checked description' }), /完成标准/);
    let result = h.handoff.node({ ...owner, nodeId: 'step-1', status: 'completed', text: 'Checked description', summary: 'Verified dimensions' });
    assert.equal(result.currentInputs.text, 'Checked description');
    assert.equal(result.progress.phase, 'output'); assert.equal(result.progress.completedSteps, 1);
    result = h.handoff.node({ ...owner, nodeId: 'output', status: 'completed' });
    assert.equal(result.status, 'completed');
    const before = h.handoff.skill(scope).markdown;
    const saved = c.list().workflows.find(flow => flow.id === workflow.workflowId);
    saved.graph.edges[0].instruction = 'New transition for future runs';
    c.saveWorkflow({ revision: 1, workflow: saved });
    assert.equal(h.handoff.skill(scope).markdown, before, 'Existing tasks use their immutable Skill snapshot');
    assert.equal(h.handoff.start(request).id, task.id, 'Starting with the same request ID resumes its saved run');
    assert.throws(() => h.handoff.skill({ workflowId: workflow.workflowId, ...scope }), /workflowId/);
    const restored = new ExternalHandoffService({ directory: h.directory, board: h.handoff.board, mcpClient: h.handoff.mcpClient });
    assert.equal(restored.get(scope).nodeRuns[1].outputs.text, 'Checked description');
});
