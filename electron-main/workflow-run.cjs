const fs = require('node:fs');
const path = require('node:path');
const { normalizeGraph, compatible, assetType } = require('../shared/workflow-graph.cjs');
const { isSensitiveSystemPath } = require('../shared/mcp-security-policy.cjs');

const finished = task => ['completed', 'failed', 'canceled'].includes(task.status);
class WorkflowRun {
    constructor(service) { this.service = service; }
    graph(task) { return task.workflow?.graph; }
    current(task) { return this.graph(task)?.nodes.find(node => task.nodeRuns.find(run => run.nodeId === node.id)?.status !== 'completed'); }
    run(task, nodeId) { return task.nodeRuns?.find(run => run.nodeId === nodeId); }
    binding(task, nodeId) { return task.workflow.steps.find(step => step.nodeId === nodeId); }
    manual(node) { return node.type === 'manual' || node.type === 'app' && node.mode === 'manual'; }
    error(message) { return Object.assign(new Error(message), { code: 'WORKFLOW_NODE_BLOCKED' }); }
    checkType(type, values) {
        if (type !== 'any' && !values.length) throw this.error('缺少当前节点需要的输入或产物');
        if (values.some(value => assetType(value) === 'any' && type !== 'any' || !compatible(assetType(value), type))) throw this.error('素材类型与节点端口不一致');
    }
    files(values = []) {
        const allowArbitrary = this.service?.allowArbitraryPaths?.() === true;
        const userDataDir = this.service?.userDataDir || '';
        return values.map(filePath => {
            if (!path.isAbsolute(filePath)) throw this.error('产物需要使用本机绝对文件路径');
            if (!allowArbitrary && isSensitiveSystemPath(filePath, userDataDir)) {
                throw this.error('标准保护模式下禁止访问系统敏感目录或应用配置目录，可在 HTTP MCP 权限设置中放开');
            }
            let stat;
            try { stat = fs.statSync(filePath); } catch { throw this.error('产物文件不存在'); }
            if (!stat.isFile()) throw this.error('产物必须是文件');
            return { filePath, name: path.basename(filePath), type: assetType(filePath), size: stat.size, mtimeMs: stat.mtimeMs };
        });
    }
    outputs(task, nodeIds = [], files = [], text = '') {
        const project = this.service.board.readProject(task.projectId);
        const nodes = nodeIds.map(id => {
            const item = project.items.find(item => item.id === id);
            if (!item) throw this.error('产物节点必须已存在于任务原项目');
            const snapshot = this.service.snapshot(item);
            if (snapshot.file?.missing) throw this.error('产物节点对应的文件不可用');
            return { ...snapshot, type: assetType(item) };
        });
        return { resultNodeIds: [...nodeIds], references: nodes, files: this.files(files), text };
    }
    inputs(task, nodeId) {
        const index = this.graph(task).nodes.findIndex(node => node.id === nodeId);
        return index > 0 ? this.run(task, this.graph(task).nodes[index - 1].id).outputs : null;
    }
    values(outputs) { return [...outputs.references.map(ref => ({ ...ref, mediaType: ref.type })), ...outputs.files.map(file => file.filePath), ...(outputs.text ? [{ kind: 'text', text: outputs.text }] : [])]; }
    checkInputs(task, node) {
        const inputs = this.inputs(task, node.id);
        if (!inputs) throw this.error('上一步尚未提供素材');
        const project = this.service.board.readProject(task.projectId);
        for (const reference of inputs.references) {
            const item = project.items.find(item => item.id === reference.nodeId);
            if (!item || this.service.snapshot(item).fingerprint !== reference.fingerprint) throw this.error('上一步素材已变更或删除，请核对后创建新任务');
        }
        for (const file of inputs.files) {
            const current = this.files([file.filePath])[0];
            if (current.size !== file.size || current.mtimeMs !== file.mtimeMs) throw this.error('上一步产物文件已变更，请核对后创建新任务');
        }
        this.checkType(node.inputType, this.values(inputs));
        return inputs;
    }
    initialize(task) {
        if (!this.graph(task)) return;
        task.workflow.graph = normalizeGraph(this.graph(task));
        const nodes = this.graph(task).nodes, input = nodes[0];
        const steps = task.workflow.steps;
        const applications = nodes.filter(node => node.type === 'app');
        if (steps.length !== applications.length || applications.some(node => steps.filter(step => step.nodeId === node.id && step.appId === node.appId).length !== 1)) {
            throw this.error('工作流应用绑定不完整');
        }
        if (applications.some(node => node.mode === 'agent' && !this.binding(task, node.id)?.serverId)) throw this.error('自动操作节点缺少 MCP 连接');
        const outputs = this.outputs(task, input.source === 'text' ? [] : task.referenceNodeIds, input.source === 'text' ? [] : task.referenceFiles || [], input.text || '');
        this.checkType(input.outputType, this.values(outputs));
        task.nodeRuns = nodes.map(node => ({ nodeId: node.id, status: node.type === 'input' ? 'completed' : 'pending',
            attempt: 0, summary: '', outputs: node.type === 'input' ? outputs : null,
            ...(node.type === 'input' ? { finishedAt: Date.now() } : {}) }));
        this.advance(task);
    }
    validateSaved(task) {
        if (!this.graph(task)) return;
        const graph = normalizeGraph(this.graph(task));
        if (!Array.isArray(task.nodeRuns) || task.nodeRuns.length !== graph.nodes.length || task.nodeRuns.some((run, i) =>
            run.nodeId !== graph.nodes[i].id || !['pending', 'ready', 'running', 'awaiting_user', 'completed', 'failed', 'canceled'].includes(run.status)
            || run.status === 'completed' && (!run.outputs || !Array.isArray(run.outputs.resultNodeIds) || !Array.isArray(run.outputs.files) || !Array.isArray(run.outputs.references)))) {
            throw this.error('工作流节点记录无效');
        }
    }
    advance(task) {
        const node = this.current(task);
        if (!node) {
            task.status = 'completed'; task.finishedAt = Date.now();
            task.resultNodeIds = [...task.nodeRuns.at(-1).outputs.resultNodeIds];
            return;
        }
        const run = this.run(task, node.id);
        if (run.status === 'pending') run.status = this.manual(node) ? 'awaiting_user' : 'ready';
        task.status = this.manual(node) || run.status === 'failed' || run.status === 'awaiting_user' ? 'awaiting_user' : task.owner ? 'running' : 'queued';
    }
    describe(task) {
        if (!this.graph(task)) return {};
        const current = this.current(task);
        const steps = this.graph(task).nodes.filter(node => !['input', 'output'].includes(node.type));
        const stepIndex = steps.findIndex(node => node.id === current?.id);
        const completedSteps = steps.filter(node => this.run(task, node.id).status === 'completed').length;
        return { currentNodeId: current?.id || null, currentInputs: current ? this.inputs(task, current.id) : null,
            currentTransition: current ? this.graph(task).edges.find(edge => edge.to === current.id) || null : null,
            progress: { totalSteps: steps.length, completedSteps, currentStep: stepIndex >= 0 ? stepIndex + 1 : null,
                phase: current?.type === 'output' ? 'output' : !current ? 'completed' : 'step',
                currentTitle: current?.title === '应用操作' ? this.binding(task, current.id)?.name || current.title : current?.title || '', state: current ? this.run(task, current.id).status : task.status,
                updatedAt: task.updatedAt, reportedBy: task.owner?.clientId || null },
            nodeRuns: task.nodeRuns.map(run => ({ ...run, displayStatus: task.calls.some(call => call.nodeId === run.nodeId && call.status === 'unknown') ? 'unknown' : run.status })) };
    }
    active(task, nodeId) {
        if (finished(task)) throw this.error('该任务已经结束');
        const node = this.current(task);
        if (!node || node.id !== nodeId) throw this.error('请按节点连线顺序执行当前步骤');
        this.checkInputs(task, node);
        return node;
    }
    unresolved(task, nodeId) { return task.calls.some(call => call.nodeId === nodeId && ['pending', 'dispatching', 'unknown'].includes(call.status)); }
    update(task, input, manual = false) {
        if (!this.graph(task)) throw this.error('此任务没有节点图');
        const previous = this.run(task, input.nodeId);
        const completionKey = JSON.stringify({ nodes: input.resultNodeIds || [], files: input.files || [], ...(input.text ? { text: input.text } : {}) });
        if (previous?.status === 'completed') {
            if (input.status === 'completed' && previous.completionKey === completionKey) return this.service.describe(task);
            throw this.error('已完成节点不能重复执行或替换产物');
        }
        const node = this.active(task, input.nodeId), run = this.run(task, node.id);
        if (manual !== this.manual(node)) throw this.error(this.manual(node) ? '这个节点需要用户在画布中确认' : '这个节点由外部 Agent 执行');
        if (run.status === 'failed') throw this.error('请先在画布中继续该失败步骤');
        if (this.unresolved(task, node.id)) throw this.error('当前节点存在未结束或结果不明的调用，请先核验');
        let outputs;
        if (input.status === 'completed') {
            const inherited = (node.type === 'manual' || node.type === 'output') && !input.resultNodeIds?.length && !input.files?.length && !input.text?.trim();
            outputs = inherited ? this.inputs(task, node.id) : this.outputs(task, input.resultNodeIds || [], input.files || [], input.text?.trim() || '');
            if (!this.values(outputs).length) throw this.error('请先提供实际产物，再完成节点');
            if (node.acceptance && !input.summary?.trim()) throw this.error('请说明如何满足当前步骤的完成标准');
            this.checkType(node.outputType, this.values(outputs));
            if (node.type === 'output') {
                const project = this.service.board.readProject(task.projectId);
                if (outputs.files.some(file => ['image', 'video', 'audio'].includes(file.type)
                    && !outputs.resultNodeIds.some(id => project.items.find(item => item.id === id)?.filePath === file.filePath))) {
                    throw this.error('请先将图片、视频和音频产物添加到原项目，再完成输出节点');
                }
            }
        }
        this.service.change(task, () => {
            if (run.status === 'ready' || run.status === 'awaiting_user' && !run.startedAt) { run.attempt++; run.startedAt = Date.now(); }
            run.status = input.status; run.summary = this.service.redactText(input.summary || '');
            if (outputs) { run.outputs = outputs; run.finishedAt = Date.now(); run.completionKey = completionKey; }
            if (input.status === 'failed') run.finishedAt = Date.now();
            this.advance(task);
        });
        return this.service.describe(task);
    }
    resume(task, nodeId) {
        const node = this.active(task, nodeId), run = this.run(task, nodeId);
        if (run.status !== 'failed' || this.unresolved(task, nodeId)) throw this.error('仅可继续已失败且调用结果已确认的步骤');
        this.service.change(task, () => {
            run.status = this.manual(node) ? 'awaiting_user' : 'ready'; delete run.startedAt; delete run.finishedAt;
            this.advance(task);
        });
        return this.service.describe(task);
    }
    assertCall(task, input, readOnly) {
        if (!this.graph(task)) return;
        const node = this.graph(task).nodes.find(node => node.id === input.nodeId);
        if (!node || this.binding(task, node.id)?.serverId !== input.serverId || this.manual(node)) throw this.error('调用必须归属到正确的应用节点与连接');
        if (readOnly && task.calls.some(call => call.nodeId === node.id && call.status === 'unknown')) return;
        this.active(task, node.id);
        if (this.run(task, node.id).status !== 'running') throw this.error('请先用 handoff.node 将当前节点设为 running');
    }
}
module.exports = { WorkflowRun };
