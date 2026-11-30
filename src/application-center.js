import { creativeAppIcon } from './creative-app-icons.js';
import { handoffStatusLabel } from './external-handoff.js';
import applicationCatalog from '../shared/application-catalog.cjs';
import graphContract from '../shared/workflow-graph.cjs';
import { createWorkflowEditor } from './workflow-editor.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const icon = name => `<svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-${name}"></use></svg>`;
const appIcon = app => creativeAppIcon(app.id) || icon(app.kind === 'web' ? 'window' : 'folder');
const tool = (action, label, symbol, extra = '') => `<button type="button" data-action="${action}" title="${label}" aria-label="${label}" ${extra}>${icon(symbol)}</button>`;
const categoryOptions = ['3D 创作', '建模与设计', '动画与渲染', '图像与视频', '生成服务', '其他'];
const formatHost = value => { try { return new URL(value).hostname; } catch { return String(value || ''); } };
const graphPreview = (flow, applications) => {
    const graph = flow.graph || graphContract.migrateSteps(flow.steps);
    return `<div class="workflow-preview">${graph.nodes.map(node => `<span title="${escape(node.title)}">${node.type === 'app' ? appIcon(applications.find(app => app.id === node.appId) || {}) : icon(node.type === 'input' ? 'folder' : 'check')}<small>${escape(node.type === 'app' ? applications.find(app => app.id === node.appId)?.name || node.title : node.title)}</small></span>`).join(`<i>${icon('arrow-up')}</i>`)}</div>`;
};
const progressLabel = task => !task.progress ? '' : task.status === 'completed' ? `已完成 ${task.progress.totalSteps}/${task.progress.totalSteps} 步`
    : task.progress.currentStep ? `第 ${task.progress.currentStep}/${task.progress.totalSteps} 步 · ${task.progress.currentTitle}` : '整理最终产物';

export function createApplicationCenter({ getContext, flushBoard, onOpenBuiltin, onConnections, onChanged = () => {} }) {
    const api = window.flowCanvas?.applications;
    const handoff = window.flowCanvas?.handoff;
    const root = document.createElement('dialog');
    root.className = 'application-center'; root.id = 'applicationCenter'; root.setAttribute('aria-label', '应用中心');
    root.innerHTML = `<header class="application-center-head"><div><span class="application-center-mark">${icon('window')}</span><h2>应用中心</h2></div>
        <nav aria-label="应用中心视图"><button type="button" data-tab="apps" aria-selected="true">应用</button><button type="button" data-tab="workflows" aria-selected="false">常用工作流</button><button type="button" data-tab="tasks" aria-selected="false">任务记录</button></nav>
        ${tool('close', '关闭应用中心', 'close')}</header>
        <div class="application-center-toolbar"><input type="search" placeholder="搜索应用" aria-label="搜索应用或工作流" data-search>
        <select data-filter aria-label="应用类型"><option value="all">全部应用</option><option value="web">网页创作</option><option value="local">本地软件</option><option value="pinned">常用</option></select>
        <span data-selection></span>${tool('refresh', '刷新状态', 'replace')}<button type="button" data-action="connections">${icon('settings')}连接管理</button><button type="button" data-action="add">${icon('add')}<span data-add-label>添加应用</span></button></div>
        <div class="application-center-body"><main data-list></main><aside data-editor hidden></aside></div>
        <footer><span data-status role="status" aria-live="polite"></span><span data-count></span></footer>`;
    document.body.append(root);
    const list = root.querySelector('[data-list]'), editor = root.querySelector('[data-editor]');
    const status = root.querySelector('[data-status]'), search = root.querySelector('[data-search]'), filter = root.querySelector('[data-filter]');
    let data = { revision: 0, applications: [], workflows: [], servers: [] }, tasks = [], tab = 'apps', busy = false;
    let timer, sequence = 0, editorToken = 0, editing = null, pending = null, projectId = null, refreshing = false, lastSnapshotKey = '';
    const message = (value = '', error = false) => { status.textContent = value; status.classList.toggle('is-error', error); };
    const setBusy = value => { busy = value; root.querySelectorAll('button:not([data-action="close"]),input,select,textarea').forEach(el => { el.disabled = value || el.hasAttribute('data-disabled'); }); };
    const accept = (value, { silent = false } = {}) => {
        const nextApplications = applicationCatalog.limitPinnedApplications(value.applications);
        const snapshotKey = JSON.stringify({
            revision: value.revision,
            applications: nextApplications,
            workflows: value.workflows,
            servers: value.servers,
            tasks: tab === 'tasks' ? tasks : null
        });
        const changed = snapshotKey !== lastSnapshotKey;
        lastSnapshotKey = snapshotKey;
        data = { ...value, applications: nextApplications };
        if (!silent || changed) {
            onChanged(data.applications);
            if (value.error) throw new Error(value.error);
            render();
        } else if (value.error) {
            throw new Error(value.error);
        }
    };
    const ensurePinAvailable = app => {
        if (app.pinned && data.applications.filter(entry => entry.pinned && entry.id !== app.id).length >= applicationCatalog.MAX_PINNED_APPLICATIONS) {
            throw new Error(`常用最多保留 ${applicationCatalog.MAX_PINNED_APPLICATIONS} 个应用，请先取消一个常用项`);
        }
    };
    const perform = async work => {
        if (busy) return;
        setBusy(true); message();
        try { if (!api) throw new Error('请重启 Corvas 后使用应用中心'); await work(); }
        catch (error) { message(error.message || '操作未完成，请重试', true); }
        finally { setBusy(false); }
    };
    async function refresh({ silent = false } = {}) {
        if (silent && refreshing) return;
        refreshing = true;
        try {
            const token = ++sequence, context = getContext();
            if (context.projectId !== projectId) { projectId = context.projectId; tasks = []; closeEditor(); }
            if (!api) { message('请重启 Corvas 后使用应用中心', true); return; }
            const snapshot = await api.list();
            const result = tab === 'tasks' && handoff ? await handoff.list({ projectId: context.projectId }) : null;
            if (token !== sequence || getContext().projectId !== context.projectId) return;
            if (result) tasks = result.tasks;
            accept(snapshot, { silent });
            if (editing?.type === 'task-graph') {
                const task = tasks.find(task => task.id === editing.taskId);
                if (task) editing.graphEditor.updateTask(task);
            }
        } finally {
            refreshing = false;
        }
    }
    function badge(app) {
        if (!app.enabled) return '<span class="app-state off">已停用</span>';
        if (app.connectionMissing) return '<span class="app-state warning">连接已移除</span>';
        if (app.connection?.enabled && app.connection.status === 'connected') return `<span class="app-state connected">MCP 已连接 · ${app.connection.toolCount} 工具</span>`;
        if (app.connection) return `<span class="app-state">${app.connection.enabled ? 'MCP 待连接' : 'MCP 已停用'}</span>`;
        return '<span class="app-state">手动操作</span>';
    }
    function render() {
        const context = getContext();
        root.querySelector('[data-selection]').textContent = `${context.name || '当前项目'} · 已选 ${context.referenceNodeIds.length} 项`;
        root.querySelectorAll('[data-tab]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.tab === tab)));
        filter.hidden = tab !== 'apps';
        root.querySelector('[data-action="add"]').hidden = tab === 'tasks';
        root.querySelector('[data-add-label]').textContent = tab === 'apps' ? '添加应用' : '新建工作流';
        search.placeholder = tab === 'apps' ? '搜索应用' : tab === 'workflows' ? '搜索工作流' : '搜索任务';
        const query = search.value.trim().toLowerCase();
        list.className = tab === 'apps' ? 'application-grid' : 'application-rows';
        if (tab === 'apps') {
            const apps = data.applications.filter(app => `${app.name} ${app.category}`.toLowerCase().includes(query)
                && (filter.value === 'all' || filter.value === 'pinned' && app.pinned || app.kind === filter.value));
            list.innerHTML = apps.map(app => `<article class="application-card ${app.enabled ? '' : 'disabled'}" data-id="${escape(app.id)}">
                <div class="application-card-head">${appIcon(app)}<div><strong>${escape(app.name)}</strong><small>${escape(app.category)} · ${app.kind === 'web' ? '网页' : '本地'}</small></div>
                ${tool('pin', app.pinned ? '取消常用' : '设为常用', 'favorite', `aria-pressed="${app.pinned}"`)}</div>
                <p class="application-address" title="${escape(app.url || app.executablePath || '')}">${escape(app.url ? formatHost(app.url) : app.executablePath || (app.builtin ? '内置工作台' : 'MCP 连接'))}</p>
                ${badge(app)}<div class="application-card-actions"><button type="button" data-action="open" ${app.enabled ? '' : 'data-disabled disabled'}>${icon('window')}${!app.builtin && app.kind === 'local' && !app.executablePath ? '连接' : '打开'}</button>
                <button type="button" data-action="task" ${app.enabled ? '' : 'data-disabled disabled'}>${icon('sparkles')}交接任务</button>${tool('edit', '管理应用', 'settings')}</div></article>`).join('');
            root.querySelector('[data-count]').textContent = `${apps.length} 个应用`;
        } else if (tab === 'workflows') {
            const flows = data.workflows.filter(flow => flow.name.toLowerCase().includes(query));
            list.innerHTML = flows.map(flow => `<article class="application-workflow" data-id="${escape(flow.id)}"><header><strong>${escape(flow.name)}</strong><span>${flow.graph ? flow.graph.nodes.length - 2 : flow.steps.length} 个步骤</span></header>
                ${flow.purpose ? `<p>${escape(flow.purpose)}</p>` : ''}
                ${graphPreview(flow, data.applications)}
                <div class="application-card-actions"><button type="button" data-action="run">${icon('sparkles')}创建运行任务</button>${tool('edit-flow', '编辑工作流', 'settings')}${tool('copy-flow', '创建工作流副本', 'copy')}${tool('copy-skill', '复制 Skill', 'skill')}${tool('export-skill', '导出 Skill 文件夹', 'download')}${tool('remove-flow', '移除工作流', 'trash')}</div></article>`).join('');
            root.querySelector('[data-count]').textContent = `${flows.length} 个工作流`;
        } else {
            const entries = tasks.filter(task => `${task.instruction} ${task.summary} ${task.workflow?.name || task.target}`.toLowerCase().includes(query));
            list.innerHTML = entries.map(task => `<article class="application-task" data-id="${escape(task.id)}"><header><strong>${escape(task.workflow?.name || task.target)}</strong><span class="app-state ${task.status === 'completed' ? 'connected' : ''}">${handoffStatusLabel(task.status)}</span><time>${new Date(task.createdAt).toLocaleString('zh-CN')}</time></header>
                <p>${escape(task.instruction)}</p>${task.summary ? `<p class="application-task-summary">${escape(task.summary)}</p>` : ''}
                ${task.progress ? `<p class="application-task-progress">${escape(progressLabel(task))}</p>` : ''}
                <small>${task.referenceNodeIds.length + (task.referenceFiles?.length || 0)} 项素材 · ${task.resultNodeIds.length} 项回传${task.nodeRuns?.at(-1)?.outputs?.files?.length ? ` · ${task.nodeRuns.at(-1).outputs.files.length} 个产物文件` : ''}${task.referenceIssues?.length ? ` · ${task.referenceIssues.length} 项素材有变更` : ''}</small>
                <div class="application-card-actions">${task.workflow?.graph ? `<button type="button" data-action="view-task">${icon('connections')}查看节点</button>` : ''}<button type="button" data-action="copy-task">${icon('copy')}复制交接指令</button>${task.owner?.conversationUrl ? `<button type="button" data-action="conversation">${icon('window')}返回对话</button>` : ''}${!['completed', 'failed', 'canceled'].includes(task.status) ? tool('cancel-task', '停止后续操作', 'close') : ''}</div></article>`).join('');
            root.querySelector('[data-count]').textContent = `${entries.length} 条任务`;
        }
        if (!list.children.length) list.innerHTML = `<div class="application-empty">${icon('window')}<strong>${tab === 'tasks' ? '暂无交接任务' : '暂无匹配内容'}</strong></div>`;
    }
    function closeEditor() { editorToken++; editing?.graphEditor?.destroy(); root.classList.remove('is-workflow'); editing = null; pending = null; editor.hidden = true; editor.replaceChildren(); }
    function canLeave() { return !editing?.graphEditor?.isDirty() || confirm('放弃尚未保存的工作流修改？'); }
    function mountEditor(title, body, type) {
        editor.hidden = false; editing = type;
        editor.innerHTML = `<header><h3>${escape(title)}</h3>${tool('close-editor', '关闭编辑', 'close')}</header>${body}`;
        editor.querySelector('input,textarea,select')?.focus();
    }
    function appEditor(app = null) {
        const current = app || { kind: filter.value === 'local' ? 'local' : 'web', category: '其他', enabled: true, pinned: false };
        mountEditor(app ? '管理应用' : '添加应用', `<form data-form="app"><label>名称<input name="name" required maxlength="60" value="${escape(current.name)}" ${current.builtin ? 'readonly' : ''}></label>
            <label>应用类型<select name="kind" ${current.builtin ? 'data-disabled disabled' : ''}><option value="web" ${current.kind === 'web' ? 'selected' : ''}>网页创作</option><option value="local" ${current.kind === 'local' ? 'selected' : ''}>本地软件</option></select></label>
            <label>分类<select name="category" ${current.builtin ? 'data-disabled disabled' : ''}>${categoryOptions.map(category => `<option ${category === current.category ? 'selected' : ''}>${category}</option>`).join('')}</select></label>
            <label data-web-field ${current.kind === 'web' && !current.builtin ? '' : 'hidden'}>网址<input name="url" type="url" placeholder="https://" value="${escape(current.url)}"></label>
            <label data-local-field ${current.kind === 'local' && !current.builtin ? '' : 'hidden'}>程序路径<div class="application-path"><input name="executablePath" readonly value="${escape(current.executablePath)}">${tool('choose', '选择程序', 'folder')}</div></label>
            <label>MCP 连接<select name="serverId"><option value="">${['rhino', 'blender'].includes(current.id) ? '使用现有工作台连接' : '手动操作'}</option>${current.connectionMissing ? `<option value="${escape(current.serverId)}" selected>连接已移除</option>` : ''}${data.servers.map(server => `<option value="${escape(server.id)}" ${current.serverId === server.id ? 'selected' : ''}>${escape(server.name)}${server.enabled ? '' : '（停用）'}</option>`).join('')}</select></label>
            <div class="application-checks"><label><input name="pinned" type="checkbox" ${current.pinned ? 'checked' : ''}>设为常用</label><label><input name="enabled" type="checkbox" ${current.enabled ? 'checked' : ''}>启用</label></div>
            <div class="application-form-actions"><button type="submit">${icon('check')}保存</button>${app ? `<button type="button" data-action="test-connection">${icon('replace')}连接检测</button>` : ''}</div>
            ${app && !app.builtin ? '<button type="button" data-action="remove-app" class="danger">移除应用</button>' : ''}</form>`, { type: 'app', app: current });
    }
    function flowEditor(flow = null, duplicate = false) {
        closeEditor();
        const app = data.applications.find(app => app.enabled);
        const draft = flow ? structuredClone(flow) : { name: '新工作流', graph: graphContract.migrateSteps([{ appId: app?.id || '', instruction: '完成本步骤并返回产物。' }]) };
        if (duplicate) { delete draft.id; draft.name += ' 副本'; }
        const revision = data.revision;
        root.classList.add('is-workflow');
        editing = { type: 'graph', graphEditor: createWorkflowEditor({ container: root.querySelector('.application-center-body'), flow: draft,
            applications: data.applications, onClose: closeEditor, onError: value => message(value, true),
            onPreview: workflow => api.skill({ workflow }),
            onSave: async workflow => { accept(await api.saveWorkflow({ revision, workflow })); closeEditor(); message('工作流已保存'); } }) };
    }
    async function taskGraph(task) {
        const token = ++editorToken;
        const request = { projectId: task.projectId, taskId: task.id };
        const available = await handoff.materials(request);
        if (!root.open || token !== editorToken) return;
        closeEditor(); root.classList.add('is-workflow');
        const sync = value => { const index = tasks.findIndex(task => task.id === value.id); if (index >= 0) tasks[index] = value; editing?.graphEditor?.updateTask(value); };
        editing = { type: 'task-graph', taskId: task.id, graphEditor: createWorkflowEditor({
            container: root.querySelector('.application-center-body'), flow: task.workflow, applications: data.applications, task, materials: available.items,
            onClose: closeEditor, onError: value => message(value, true),
            onPreview: () => handoff.skill(request),
            onConfirm: async (nodeId, resultNodeIds, files, summary) => { if (await flushBoard?.() === false) throw new Error('画布尚未保存'); sync(await handoff.confirmNode({ ...request, nodeId, resultNodeIds, files, summary })); },
            onResume: async nodeId => sync(await handoff.resumeNode({ ...request, nodeId })),
            onChooseFiles: async () => (await handoff.chooseArtifacts(request)).files,
            onOpenArtifact: (nodeId, index) => handoff.openArtifact({ ...request, nodeId, index }),
            onOpenApp: async nodeId => { const result = await api.openTaskApplication({ ...request, nodeId }); if (result.builtin) { root.close(); await onOpenBuiltin(result.builtin); } }
        }) };
    }
    function taskEditor({ app, flow }) {
        const context = getContext();
        const name = flow?.name || app.name;
        pending = { requestId: crypto.randomUUID(), projectId: context.projectId, referenceNodeIds: [...context.referenceNodeIds], referenceFiles: [],
            revision: data.revision, ...(flow ? { workflowId: flow.id } : { appId: app.id }) };
        mountEditor('创建交接', `<form data-form="task"><strong>${escape(name)}</strong><p class="application-context">${escape(context.name || '当前项目')} · ${context.referenceNodeIds.length} 项素材</p>
            <div class="application-reference-list">${context.references.map(ref => `<span>${escape(ref.name || ref.id)}</span>`).join('')}</div>
            <button type="button" data-action="input-files">${icon('folder')}添加本地输入文件</button><div data-input-files></div>
            <label>任务要求<textarea name="instruction" rows="6" required maxlength="6000" placeholder="目标、约束与需要返回的文件"></textarea></label>
            <p class="application-executor">执行方：外部 Harness</p><button type="submit" class="application-primary">${icon('sparkles')}创建运行任务</button></form>`, { type: 'task' });
    }
    root.addEventListener('input', event => { if (event.target === search) render(); });
    root.addEventListener('change', event => {
        if (event.target === filter) render();
        if (event.target.name === 'kind' && editing?.type === 'app') {
            if (editing.app.builtin) event.target.value = editing.app.kind;
            editor.querySelector('[data-web-field]').hidden = event.target.value !== 'web' || editing.app.builtin;
            editor.querySelector('[data-local-field]').hidden = event.target.value !== 'local' || editing.app.builtin;
        }
    });
    root.addEventListener('submit', event => {
        event.preventDefault(); const form = event.target;
        const values = Object.fromEntries(new FormData(form));
        void perform(async () => {
            if (form.dataset.form === 'app') {
                ensurePinAvailable({ ...editing.app, pinned: form.elements.pinned.checked });
                accept(await api.saveApplication({ revision: data.revision, application: { ...editing.app, ...values,
                    pinned: form.elements.pinned.checked, enabled: form.elements.enabled.checked } }));
                closeEditor(); message('应用已保存');
            } else {
                const instruction = form.elements.instruction.value.trim();
                if (pending.instruction && pending.instruction !== instruction) pending.requestId = crypto.randomUUID();
                pending.instruction = instruction;
                const request = { ...pending, referenceNodeIds: [...pending.referenceNodeIds] };
                if (getContext().projectId !== request.projectId) throw new Error('当前项目已切换，请重新创建交接');
                if (await flushBoard?.() === false) throw new Error('画布尚未保存，未创建交接任务');
                await api.createTask(request);
                closeEditor(); tab = 'tasks'; search.value = ''; await refresh(); message('任务已创建，待外部 Agent 接手');
            }
        });
    });
    root.addEventListener('click', event => {
        const button = event.target.closest('button'); if (!button) return;
        const action = button.dataset.action, id = button.closest('[data-id]')?.dataset.id;
        if (action === 'close') { if (canLeave()) root.close(); return; }
        if (busy) return;
        if (button.dataset.tab) { if (!canLeave()) return; tab = button.dataset.tab; closeEditor(); search.value = ''; render(); void perform(refresh); return; }
        if (action === 'close-editor') { closeEditor(); return; }
        if (action === 'connections') { if (!canLeave()) return; root.close(); onConnections(); return; }
        if (action === 'add') return tab === 'apps' ? appEditor() : flowEditor();
        const app = data.applications.find(app => app.id === id), flow = data.workflows.find(flow => flow.id === id);
        if (action === 'edit') return appEditor(app);
        if (action === 'edit-flow' || action === 'copy-flow') return flowEditor(flow, action === 'copy-flow');
        if (action === 'task' || action === 'run') return taskEditor({ app, flow: action === 'run' ? flow : null });
        void perform(async () => {
            if (action === 'copy-skill') { await api.copySkill({ workflowId: id }); message('Skill 已复制'); }
            if (action === 'export-skill') { const result = await api.exportSkill({ workflowId: id }); if (!result.canceled) message(`Skill 已导出：${result.file}`); }
            if (action === 'view-task') await taskGraph(tasks.find(task => task.id === id));
            if (action === 'input-files') {
                const token = editorToken;
                const files = await api.chooseInputFiles();
                if (!root.open || token !== editorToken || !pending) return;
                if (Array.isArray(files?.files) && files.files.length) {
                    pending.referenceFiles = files.files; pending.requestId = crypto.randomUUID();
                    const box = editor.querySelector('[data-input-files]');
                    if (box) box.textContent = files.files.map(file => file.split(/[\\/]/).pop()).join('、');
                }
            }
            if (action === 'refresh') await refresh();
            if (action === 'pin') {
                const application = { ...app, pinned: !app.pinned };
                ensurePinAvailable(application);
                accept(await api.saveApplication({ revision: data.revision, application }));
            }
            if (action === 'open') {
                const result = await api.open({ id });
                if (result.builtin) { root.close(); await onOpenBuiltin(result.builtin); }
                else if (result.connected) { await refresh(); message('MCP 已连接'); }
            }
            if (action === 'choose') {
                const token = editorToken;
                const picked = await api.chooseExecutable();
                if (!root.open || token !== editorToken || editing?.type !== 'app') return;
                if (!picked.canceled) { editor.querySelector('[name=executablePath]').value = picked.path;
                    const name = editor.querySelector('[name=name]'); if (!name.value) name.value = picked.name; }
            }
            if (action === 'test-connection') {
                if (editor.querySelector('[name=serverId]').value !== (editing.app.serverId || '')
                    || editor.querySelector('[name=enabled]').checked !== editing.app.enabled) throw new Error('请先保存连接设置，再检测连接');
                accept(await api.connect({ id: editing.app.id })); message('连接状态已更新');
            }
            if (action === 'remove-app' && confirm('移除此应用入口？软件与素材文件会保留。')) {
                accept(await api.removeApplication({ revision: data.revision, id: editing.app.id })); closeEditor();
            }
            if (action === 'remove-flow' && confirm('移除此工作流模板？已有任务会保留。')) accept(await api.removeWorkflow({ revision: data.revision, id }));
            if (['copy-task', 'conversation', 'cancel-task'].includes(action)) {
                const task = tasks.find(task => task.id === id), request = { projectId: task.projectId, taskId: id };
                if (action === 'copy-task') { await handoff.copy(request); message('交接指令已复制'); }
                if (action === 'conversation') await handoff.open(request);
                if (action === 'cancel-task') { await handoff.cancel(request); await refresh(); }
            }
        });
    });
    root.addEventListener('close', () => { clearInterval(timer); sequence++; closeEditor(); });
    root.addEventListener('keydown', event => event.stopPropagation());
    root.addEventListener('cancel', event => { if (!canLeave()) event.preventDefault(); });
    window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
    return {
        async show(kind = 'all') {
            filter.value = ['web', 'local', 'pinned'].includes(kind) ? kind : 'all';
            tab = kind === 'workflows' ? 'workflows' : 'apps'; search.value = ''; projectId = getContext().projectId;
            closeEditor(); render(); if (!root.open) root.showModal();
            await perform(refresh); clearInterval(timer);
            timer = setInterval(() => { if (root.open && !busy && (!editing || editing.type === 'task-graph') && tab === 'tasks') void refresh({ silent: true }).catch(error => message(error.message, true)); }, 3000);
        },
        refresh: () => perform(refresh)
    };
}
