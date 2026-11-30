const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { APPLICATIONS, WORKFLOWS, webAddress, MAX_PINNED_APPLICATIONS, limitPinnedApplications } = require('../shared/application-catalog.cjs');
const { migrateSteps, normalizeGraph } = require('../shared/workflow-graph.cjs');
const { renderWorkflowSkill } = require('../shared/workflow-skill.cjs');
const clone = value => JSON.parse(JSON.stringify(value));
const text = (value, limit, label) => {
    if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error(`${label}不能为空且不能超过 ${limit} 字`);
    return value.trim();
};

class ApplicationCenter {
    constructor({ directory, mcpClient, handoff, openWeb, openLocal, validExecutable }) {
        Object.assign(this, { mcpClient, handoff, openWeb, openLocal, validExecutable });
        this.file = path.join(directory, 'application-center.json');
        this.grantedPaths = new Set();
        this.data = { version: 1, revision: 0, applications: clone(APPLICATIONS), workflows: clone(WORKFLOWS) };
        this.error = '';
        try {
            if (fs.statSync(this.file).size > 2 * 1024 * 1024) throw new Error('File too large');
            const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
            if (saved.version !== 1 || !Number.isSafeInteger(saved.revision) || saved.revision < 0
                || !Array.isArray(saved.applications) || saved.applications.length > 100
                || !Array.isArray(saved.workflows) || saved.workflows.length > 100
                || new Set(saved.applications.map(app => app.id)).size !== saved.applications.length
                || new Set(saved.workflows.map(flow => flow.id)).size !== saved.workflows.length) throw new Error('Invalid catalog');
            for (const app of saved.applications) {
                if (!app?.id || !['web', 'local'].includes(app.kind) || typeof app.name !== 'string'
                    || typeof app.enabled !== 'boolean' || typeof app.pinned !== 'boolean') throw new Error('Invalid application');
                if (!app.builtin && app.kind === 'web') webAddress(app.url);
                if (app.builtin && !APPLICATIONS.some(builtin => builtin.id === app.id)) throw new Error('Unknown builtin');
            }
            for (const builtin of APPLICATIONS) {
                const found = saved.applications.find(app => app.id === builtin.id);
                if (!found) saved.applications.push(clone(builtin));
                else Object.assign(found, { ...builtin, enabled: found.enabled, pinned: found.pinned, serverId: found.serverId || '' });
            }
            saved.applications = limitPinnedApplications(saved.applications);
            const normalizedWorkflows = [];
            for (const flow of saved.workflows) {
                const name = text(flow?.name, 80, '工作流名称');
                if (!flow.graph && (!Array.isArray(flow.steps) || !flow.steps.length || flow.steps.length > 12)) throw new Error('工作流需要 1 到 12 个步骤');
                const graph = normalizeGraph(flow.graph || migrateSteps(flow.steps));
                const steps = graph.nodes.filter(node => node.type === 'app').map(step => {
                    if (!saved.applications.some(app => app.id === step.appId)) throw new Error('步骤引用的应用已不存在');
                    return { nodeId: step.id, appId: step.appId, instruction: step.instruction };
                });
                const purpose = flow.purpose ? text(flow.purpose, 1500, '工作流目标') : '';
                normalizedWorkflows.push({ id: flow.id, name, purpose, steps, graph });
            }
            saved.workflows = normalizedWorkflows;
            this.data = saved;
        } catch (error) {
            if (error.code !== 'ENOENT') this.error = '应用目录无法读取，原文件已保留，请恢复备份后重试';
        }
    }
    assertReady() { if (this.error) throw new Error(this.error); }
    servers() { return this.mcpClient.list().servers || []; }
    serverFor(app) {
        const servers = this.servers();
        if (app.serverId) return servers.find(server => server.id === app.serverId) || null;
        if (['rhino', 'blender'].includes(app.id)) return servers.find(server => server.enabled &&
            (app.id === 'blender' ? /blender/i.test(server.name)
                : /rhino|cordyceps/i.test(server.name) || server.tools?.some(tool => /^rhino_scene(?:$|[._-])/i.test(tool.name)))) || null;
        return null;
    }
    list() {
        if (this.error) return { ...clone(this.data), applications: [], workflows: [], servers: [], error: this.error };
        return { ...clone(this.data), workflows: this.data.workflows.map(flow => this.normalizeWorkflow(flow)), applications: this.data.applications.map(app => {
            const server = this.serverFor(app);
            return { ...app, connection: server ? { id: server.id, enabled: server.enabled, status: server.status,
                toolCount: server.tools?.length || 0 } : null,
                connectionMissing: Boolean(app.serverId && !server) };
        }), servers: this.servers().map(({ id, name, status, enabled }) => ({ id, name, status, enabled })),
        error: '' };
    }
    mutate(revision, update) {
        this.assertReady();
        if (revision !== this.data.revision) throw new Error('应用目录已更新，请刷新后重试');
        const next = clone(this.data);
        update(next);
        next.revision++;
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const temporary = `${this.file}.${crypto.randomUUID()}.tmp`;
        try {
            fs.writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
            fs.renameSync(temporary, this.file);
        } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
        this.data = next;
        return this.list();
    }
    grantExecutable(file) {
        if (!this.validExecutable(file)) throw new Error('请选择有效的本机应用程序');
        this.grantedPaths.add(file);
        return { path: file, name: path.basename(file).replace(/\.(exe|app)$/i, '') };
    }
    saveApplication({ revision, application } = {}) {
        if (!application || typeof application !== 'object') throw new Error('应用数据无效');
        const old = this.data.applications.find(app => app.id === application?.id);
        if (application?.id && !old) throw new Error('应用已移除，请刷新后重试');
        const builtin = APPLICATIONS.find(app => app.id === old?.id);
        const kind = builtin?.kind || application?.kind;
        if (!['web', 'local'].includes(kind)) throw new Error('应用类型无效');
        const serverId = String(application.serverId || '');
        if (serverId && !this.servers().some(server => server.id === serverId)) throw new Error('MCP 连接不存在，请重新选择');
        const entry = { ...(builtin || {}), id: old?.id || `app-${crypto.randomUUID()}`, builtin: Boolean(builtin), kind,
            name: builtin?.name || text(application.name, 60, '应用名称'), category: builtin?.category || text(application.category || '其他', 40, '分类'),
            pinned: application.pinned === true, enabled: application.enabled !== false, serverId,
            url: builtin?.url || '', executablePath: '' };
        if (!builtin && kind === 'web') entry.url = webAddress(application.url);
        if (!builtin && kind === 'local') {
            entry.executablePath = String(application.executablePath || '');
            if (entry.executablePath && entry.executablePath !== old?.executablePath && !this.grantedPaths.has(entry.executablePath)) {
                throw new Error('请通过选择程序设置本机应用');
            }
            if (!entry.executablePath && !serverId) throw new Error('请选择程序或绑定 MCP 连接');
        }
        return this.mutate(revision, next => {
            if (!old && next.applications.length >= 100) throw new Error('应用数量已达到上限');
            if (entry.pinned && next.applications.filter(app => app.id !== entry.id && app.pinned).length >= MAX_PINNED_APPLICATIONS) {
                throw new Error(`常用最多保留 ${MAX_PINNED_APPLICATIONS} 个应用，请先取消一个常用项`);
            }
            const index = next.applications.findIndex(app => app.id === entry.id);
            if (index < 0) next.applications.push(entry); else next.applications[index] = entry;
        });
    }
    removeApplication({ revision, id }) {
        return this.mutate(revision, next => {
            if (!next.applications.some(app => app.id === id)) throw new Error('应用不存在');
            if (APPLICATIONS.some(app => app.id === id)) throw new Error('内置应用可停用或取消固定');
            if (next.workflows.some(flow => this.normalizeWorkflow(flow).steps.some(step => step.appId === id))) throw new Error('应用仍被工作流引用，请先修改对应工作流');
            next.applications = next.applications.filter(app => app.id !== id);
        });
    }
    normalizeWorkflow(flow) {
        const name = text(flow?.name, 80, '工作流名称');
        if (!flow.graph && (!Array.isArray(flow.steps) || !flow.steps.length || flow.steps.length > 12)) throw new Error('工作流需要 1 到 12 个步骤');
        const graph = normalizeGraph(flow.graph || migrateSteps(flow.steps));
        const steps = graph.nodes.filter(node => node.type === 'app').map(step => {
            if (!this.data.applications.some(app => app.id === step.appId)) throw new Error('步骤引用的应用已不存在');
            return { nodeId: step.id, appId: step.appId, instruction: step.instruction };
        });
        const purpose = flow.purpose ? text(flow.purpose, 1500, '工作流目标') : '';
        return { id: flow.id, name, purpose, steps, graph };
    }
    saveWorkflow({ revision, workflow } = {}) {
        if (!workflow || typeof workflow !== 'object') throw new Error('工作流数据无效');
        if (workflow.id && !this.data.workflows.some(flow => flow.id === workflow.id)) throw new Error('工作流已移除');
        const normalized = this.normalizeWorkflow(workflow);
        normalized.id ||= `workflow-${crypto.randomUUID()}`;
        return this.mutate(revision, next => {
            const index = next.workflows.findIndex(flow => flow.id === normalized.id);
            if (index < 0) {
                if (next.workflows.length >= 100) throw new Error('工作流数量已达到上限');
                next.workflows.push(normalized);
            } else next.workflows[index] = normalized;
        });
    }
    removeWorkflow({ revision, id }) {
        return this.mutate(revision, next => { next.workflows = next.workflows.filter(flow => flow.id !== id); });
    }
    skill({ workflowId, workflow } = {}) {
        this.assertReady();
        const value = workflow || this.data.workflows.find(flow => flow.id === workflowId);
        if (!value) throw new Error('工作流不存在');
        const normalized = this.normalizeWorkflow(value);
        const rendered = renderWorkflowSkill(normalized, { applications: this.data.applications });
        return { ...rendered, workflowId: normalized.id || null, revision: this.data.revision };
    }
    async open({ id }) {
        this.assertReady();
        const app = this.data.applications.find(app => app.id === id);
        if (!app?.enabled) throw new Error('应用不存在或已停用');
        if (app.builtin) return { builtin: app.id };
        if (app.kind === 'web') return this.openWeb(app);
        if (!app.executablePath) { await this.connect({ id }); return { connected: true }; }
        if (!this.validExecutable(app.executablePath)) throw new Error('程序路径不可用，请重新选择程序');
        await this.openLocal(app.executablePath);
        return { opened: true };
    }
    async connect({ id }) {
        this.assertReady();
        const app = this.data.applications.find(app => app.id === id);
        if (!app?.enabled) throw new Error('应用不存在或已停用');
        const server = this.serverFor(app);
        if (!server?.enabled) throw new Error('请先配置并启用该应用的 MCP 连接');
        await this.mcpClient.test({ id: server.id });
        return this.list();
    }
    async openTaskApplication({ projectId, taskId, nodeId }) {
        this.assertReady();
        const task = this.handoff.get({ projectId, taskId });
        const node = task.workflow?.graph?.nodes.find(node => node.id === nodeId);
        const step = task.workflow?.steps.find(step => step.nodeId === nodeId);
        if (!step || node?.type !== 'app' || node.mode !== 'manual' || task.currentNodeId !== nodeId
            || ['completed', 'failed', 'canceled'].includes(task.status)) throw new Error('请打开当前等待人工操作的应用步骤');
        const current = this.data.applications.find(app => app.id === step.appId);
        if (current?.enabled === false) throw new Error('应用已停用，请先在应用中心启用');
        if (APPLICATIONS.some(app => app.id === step.appId)) return { builtin: step.appId };
        if (step.kind === 'web') return this.openWeb({ id: step.appId, kind: step.kind, name: step.name, url: webAddress(step.url) });
        if (step.executablePath) {
            if (task.applicationSnapshot !== true || !this.validExecutable(step.executablePath)) throw new Error('任务保存的程序路径不可用，请核对原程序');
            await this.openLocal(step.executablePath);
            return { opened: true };
        }
        if (!step.serverId) throw new Error('此旧任务未保存程序路径，请从应用中心确认程序后继续');
        const server = this.servers().find(server => server.id === step.serverId);
        if (!server?.enabled) throw new Error('任务原 MCP 连接已移除或停用');
        await this.mcpClient.test({ id: server.id });
        return { connected: true };
    }
    createTask({ workflowId, appId, projectId, referenceNodeIds, referenceFiles = [], instruction, requestId, revision }) {
        this.assertReady();
        // Retried requests keep the original snapshot, even if its template was edited or removed.
        const previous = this.handoff.tasks.find(task => task.projectId === projectId && task.requestId === requestId);
        if (previous) {
            if (previous.workflow?.id !== (workflowId || appId) || previous.instruction !== instruction
                || JSON.stringify(previous.referenceNodeIds) !== JSON.stringify(referenceNodeIds)
                || JSON.stringify(previous.referenceFiles || []) !== JSON.stringify(referenceFiles)) throw new Error('同一请求编号的任务内容已变更');
            return this.handoff.get({ projectId, taskId: previous.id });
        }
        if (revision !== this.data.revision) throw new Error('工作流已更新，请刷新后重新确认');
        const original = workflowId ? this.data.workflows.find(flow => flow.id === workflowId)
            : { id: appId, name: this.data.applications.find(app => app.id === appId)?.name, steps: [{ appId, instruction: '按任务要求完成操作并返回产物。' }] };
        if (!original) throw new Error('工作流不存在');
        const flow = this.normalizeWorkflow(original);
        const steps = flow.steps.map(step => {
            const app = this.data.applications.find(app => app.id === step.appId);
            if (!app?.enabled) throw new Error('工作流包含已停用或不存在的应用');
            const server = this.serverFor(app);
            const node = flow.graph.nodes.find(node => node.id === step.nodeId);
            if (node.mode === 'agent' && !server?.enabled) throw new Error(`${app.name} 的画布 MCP 连接不可用，请修复连接或改为 Harness 自主执行`);
            if (app.executablePath && !this.validExecutable(app.executablePath)) throw new Error(`${app.name} 的程序路径不可用，请重新选择程序`);
            return { nodeId: step.nodeId, appId: app.id, name: app.name, kind: app.kind, instruction: step.instruction,
                url: app.url || '', serverId: server?.enabled ? server.id : '',
                ...(app.executablePath ? { executablePath: app.executablePath } : {}) };
        });
        return this.handoff.create({ projectId, target: 'workflow', referenceNodeIds, referenceFiles, requestId, instruction,
            workflow: { id: flow.id, name: flow.name, purpose: flow.purpose, revision: this.data.revision, steps, graph: flow.graph } }, { applicationSnapshot: true });
    }
}

module.exports = { ApplicationCenter };
