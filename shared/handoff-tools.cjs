const object = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const id = { type: 'string', minLength: 1, maxLength: 160 };
const projectId = { anyOf: [{ type: 'string', minLength: 1, maxLength: 160 }, { type: 'null' }] };
const target = { enum: ['blender', 'rhino', 'workflow'] };
const graphNode = object({ id, type: { enum: ['input', 'app', 'manual', 'output'] }, title: { type: 'string', maxLength: 60 },
    inputType: { enum: ['any', 'text', 'image', 'video', 'audio', 'model', 'file'] }, outputType: { enum: ['any', 'text', 'image', 'video', 'audio', 'model', 'file'] },
    instruction: { type: 'string', maxLength: 1000 }, acceptance: { type: 'string', maxLength: 1000 }, x: { type: 'number' }, y: { type: 'number' },
    appId: id, mode: { enum: ['agent', 'manual', 'harness'] }, source: { enum: ['selection', 'text'] }, text: { type: 'string', maxLength: 12000 }
}, ['id', 'type', 'title', 'inputType', 'outputType', 'instruction', 'x', 'y']);
const graph = object({ version: { const: 1 }, nodes: { type: 'array', minItems: 3, maxItems: 14, items: graphNode },
    edges: { type: 'array', minItems: 2, maxItems: 13, items: object({ from: id, to: id, instruction: { type: 'string', maxLength: 1000 } }, ['from', 'to']) } }, ['version', 'nodes', 'edges']);
const workflow = object({ id, name: { type: 'string', minLength: 1, maxLength: 80 }, revision: { type: 'integer', minimum: 0 },
    purpose: { type: 'string', maxLength: 1500 }, graph, steps: { type: 'array', minItems: 0, maxItems: 12, items: object({ nodeId: id, appId: id, name: { type: 'string', minLength: 1, maxLength: 80 },
        kind: { enum: ['web', 'local'] }, instruction: { type: 'string', minLength: 1, maxLength: 12000 },
        url: { type: 'string', maxLength: 2000 }, executablePath: { type: 'string', maxLength: 2000 }, serverId: { type: 'string', maxLength: 160 } },
    ['appId', 'name', 'kind', 'instruction', 'url', 'serverId']) }
}, ['id', 'name', 'revision', 'steps']);
const nodeIds = { type: 'array', items: id, maxItems: 20, uniqueItems: true };
const task = { projectId, taskId: id };
const owner = { ...task, clientId: id };
const conversationUrl = { type: 'string', pattern: '^codex://threads/[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$' };
const summary = { type: 'string', maxLength: 6000 };
const filePaths = { type: 'array', maxItems: 20, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 2000 } };
const nodeResult = { nodeId: id, resultNodeIds: nodeIds, files: filePaths, text: { type: 'string', maxLength: 12000 }, summary };
const HANDOFF_INPUT_SCHEMAS = {
    templates: object(),
    skill: object({ workflowId: id, ...task }),
    start: object({ projectId, workflowId: id, revision: { type: 'integer', minimum: 0 }, referenceNodeIds: nodeIds, referenceFiles: filePaths,
        instruction: { type: 'string', minLength: 1, maxLength: 12000 }, requestId: id }, ['projectId', 'workflowId', 'revision', 'referenceNodeIds', 'instruction', 'requestId']),
    create: object({ projectId, target, workflow, instruction: { type: 'string', minLength: 1, maxLength: 12000 }, referenceNodeIds: nodeIds, referenceFiles: filePaths, requestId: id }, ['projectId', 'target', 'instruction', 'referenceNodeIds', 'requestId']),
    list: object({ projectId, target }, ['projectId']),
    get: object(task, ['projectId', 'taskId']),
    cancel: object(task, ['projectId', 'taskId']),
    claim: object({ ...owner, conversationUrl }, ['projectId', 'taskId', 'clientId']),
    update: object({ ...owner, status: { enum: ['running', 'awaiting_user', 'completed', 'failed', 'canceled'] }, summary, resultNodeIds: nodeIds,
        resolvedCalls: { type: 'array', maxItems: 20, uniqueItems: true, items: object({ requestId: id, status: { enum: ['completed', 'failed'] }, summary: { type: 'string', minLength: 1, maxLength: 6000 } }, ['requestId', 'status', 'summary']) }
    }, ['projectId', 'taskId', 'clientId']),
    tools: object(task, ['projectId', 'taskId']),
    node: object({ ...owner, ...nodeResult, status: { enum: ['running', 'awaiting_user', 'completed', 'failed'] } }, ['projectId', 'taskId', 'clientId', 'nodeId', 'status']),
    confirmNode: object({ ...task, ...nodeResult }, ['projectId', 'taskId', 'nodeId']),
    resumeNode: object({ ...task, nodeId: id }, ['projectId', 'taskId', 'nodeId']),
    materials: object(task, ['projectId', 'taskId']),
    openArtifact: object({ ...task, nodeId: id, index: { type: 'integer', minimum: 0, maximum: 19 } }, ['projectId', 'taskId', 'nodeId', 'index']),
    call: object({ ...owner, nodeId: id, serverId: id, toolName: { type: 'string', minLength: 1, maxLength: 256 }, binding: { type: 'string', minLength: 1, maxLength: 128 }, requestId: id, arguments: { type: 'object' } }, ['projectId', 'taskId', 'clientId', 'serverId', 'toolName', 'binding', 'requestId', 'arguments'])
};
const descriptions = {
    templates: 'List reusable visual Skills available in Corvas, including template IDs, purposes and revision. Read only, does not execute applications.',
    skill: 'Read a visual Skill as Markdown. Supply workflowId for a template OR projectId and taskId for the immutable running task definition. Includes step instructions, link handoff descriptions, completion criteria and progress reporting protocol.',
    start: 'Create a persisted visual Skill run only when the user asks to execute it. Supply the template workflowId and revision from templates, original projectId, selected referenceNodeIds, task instruction and a stable requestId. Creation does not execute software; claim it and report each node while using your own authorized tools.',
    list: 'List persisted external-assistant tasks for an explicit project (null is the root canvas). Tasks do not run the built-in model.',
    get: 'Read the task, original material snapshots, current referenceIssues, owner and call receipts before acting. Graph tasks include nodeRuns, currentNodeId and currentInputs: follow graph order, reuse completed outputs, and check changed sources with the user.',
    claim: 'Claim a queued task using a stable external assistant clientId, optionally linking a Codex conversation. Only that owner may update or execute this task; claiming does not run software.',
    update: 'Update a claimed task. Results must already exist as nodes in the original project before resultNodeIds can be attached. Resolve unknown calls only after inspecting actual external software state; provide the observed evidence in resolvedCalls.summary. Never mark a dispatching call resolved. Finished tasks accept only summary and resolvedCalls, without status or resultNodeIds; this never reopens a task.',
    tools: 'Discover the enabled MCP connections matching this task target and their real input schemas and bindings. Does not expose server configuration or credentials. Re-read after connection changes.',
    node: 'Report the current visual Skill step. Mark it running before using tools. Harness-mode steps may use your own browser, CLI or MCP; canvas-MCP mode uses handoff.call with nodeId. Read currentTransition instructions and node acceptance criteria, then report real output files, original-project resultNodeIds or text with a verification summary. Manual nodes require confirmation in the canvas UI. Failed steps wait for explicit resume; never replay uncertain writes. Completed steps are immutable. Complete the output node after importing displayable media into the original project; model files can stay attached.',
    call: 'Call a discovered external software tool as the task owner without built-in model inference. Graph tasks require the current running nodeId and its bound server. Use the returned serverId, remote tool name and binding. Reuse requestId and identical inputs after lost responses. Unknown writes block this connection across all tasks and projects, including canceled tasks. Inspect with read-only tools, then resolve with handoff.update before further writes. Finished tasks with unknown writes still permit read-only inspection.'
};
const HANDOFF_TOOL_DEFINITIONS = Object.entries(descriptions).map(([action, description]) => ({
    name: `flow_canvas.handoff.${action}`, description, inputSchema: HANDOFF_INPUT_SCHEMAS[action],
    ...(['list', 'get', 'tools', 'templates', 'skill'].includes(action) ? { annotations: { readOnlyHint: true } } : {})
}));
module.exports = { HANDOFF_TOOL_DEFINITIONS, HANDOFF_INPUT_SCHEMAS };
