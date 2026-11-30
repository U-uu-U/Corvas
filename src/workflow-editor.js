import Konva from 'konva/lib/index.js';
import graphContract from '../shared/workflow-graph.cjs';
import { creativeAppIcon } from './creative-app-icons.js';
import { iconSvg } from './node-icons.js';

const { migrateSteps, normalizeGraph, compatible, TYPE_LABELS, NODE_LABELS } = graphContract;
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const clone = value => structuredClone(value);
const icon = name => ['undo', 'redo', 'minus'].includes(name) ? iconSvg(name === 'minus' ? name : `${name}-2`, 16)
    : `<svg class="flow-icon ${name === 'arrow-down' ? 'wf-turn-down' : ''}" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-${name === 'fullscreen' ? 'fit' : name === 'arrow-down' ? 'arrow-up' : name}"></use></svg>`;
const button = (action, label, symbol) => `<button type="button" data-wf="${action}" title="${label}" aria-label="${label}">${icon(symbol)}</button>`;
const states = { pending: '待执行', ready: '等待 Agent', running: '执行中', awaiting_user: '等待确认', completed: '完成', failed: '失败', canceled: '已取消', unknown: '结果待核验' };
const WIDTH = 220, HEIGHT = 126, PORT_Y = 82;

export function createWorkflowEditor({ container, flow, applications, task = null, onSave, onClose, onError, onPreview, onConfirm, onResume, onChooseFiles, onOpenArtifact, onOpenApp, materials = [] }) {
    const draft = clone(flow), undo = [];
    let graph = clone(flow.graph || migrateSteps(flow.steps)), selected = graph.nodes[1]?.id, edgeSelected = null;
    let redo = [], dirty = false, busy = false, pending = null, destroyed = false, viewingSkill = false, focusHistoryPending = false;
    const confirmationDrafts = new Map();
    const confirmationFor = nodeId => {
        if (!confirmationDrafts.has(nodeId)) confirmationDrafts.set(nodeId, { resultNodeIds: [], files: [], summary: '' });
        return confirmationDrafts.get(nodeId);
    };
    const readonly = Boolean(task);
    const root = document.createElement('section'); root.className = 'workflow-workspace';
    root.setAttribute('aria-label', readonly ? '工作流运行图' : '工作流节点编辑器');
    root.innerHTML = `<div class="wf-toolbar"><input data-flow-name aria-label="工作流名称" maxlength="80" value="${escape(flow.name)}" ${readonly ? 'readonly' : ''}>
        <span class="wf-mode">${readonly ? '运行记录' : '可视化 Skill'}</span><div class="wf-tools"><button type="button" data-wf="skill">${icon('skill')}查看 Skill</button>${readonly ? '' : button('purpose', '工作流目标', 'settings') + button('undo', '撤销', 'undo') + button('redo', '重做', 'redo') + button('layout', '自动排列', 'connections')}
        ${button('zoom-out', '缩小', 'minus')}<span data-zoom>100%</span>${button('zoom-in', '放大', 'add')}${button('fit', '适应视图', 'fullscreen')}
        ${readonly ? '' : `<button type="button" data-wf="save" class="application-primary">${icon('check')}保存模板</button>`}${button('back', '返回列表', 'close')}</div></div>
        <div class="wf-progress" data-progress ${readonly ? '' : 'hidden'} aria-live="polite"></div>
        <div class="wf-content"><nav class="wf-library" aria-label="工作流节点库" ${readonly ? 'hidden' : ''}><strong>应用与步骤</strong>
        <button type="button" data-add-node="manual">${icon('check')}<span>人工步骤</span></button><small>应用操作</small>
        ${applications.filter(app => app.enabled).map(app => `<button type="button" data-add-node="app" data-app-id="${escape(app.id)}">${creativeAppIcon(app.id) || icon('window')}<span>${escape(app.name)}</span></button>`).join('')}</nav>
        <div class="wf-viewport" tabindex="0" aria-label="节点图"><div data-stage></div><div class="wf-overview" data-overview></div></div>
        <aside class="wf-inspector" aria-label="节点属性"></aside></div>
        <footer class="wf-footer"><span data-graph-status role="status"></span><span data-step-count></span></footer>`;
    container.append(root);
    const viewport = root.querySelector('.wf-viewport'), host = root.querySelector('[data-stage]'), inspector = root.querySelector('.wf-inspector');
    const stage = new Konva.Stage({ container: host, width: 600, height: 400, draggable: true });
    const layer = new Konva.Layer(); stage.add(layer);
    let edgeShapes = [], pendingShape;
    const history = () => { undo.push({ graph: clone(graph), name: draft.name, purpose: draft.purpose }); if (undo.length > 50) undo.shift(); redo = []; dirty = true; };
    const appFor = node => applications.find(app => app.id === node.appId);
    const titleFor = node => !node ? '' : node.title === '应用操作' && appFor(node) ? `${appFor(node).name} 操作` : node.title;
    const runFor = node => task?.nodeRuns?.find(run => run.nodeId === node.id);
    const colors = () => {
        const styles = getComputedStyle(root);
        return { text: styles.getPropertyValue('--text-primary').trim() || '#e2e2e2', muted: styles.getPropertyValue('--text-secondary').trim() || '#939393',
            card: styles.getPropertyValue('--canvas-node-bg').trim() || '#262729', border: styles.getPropertyValue('--border-color').trim() || '#424347', accent: '#69b798' };
    };
    const report = error => { root.querySelector('[data-graph-status]').textContent = error; onError?.(error); };
    function draw() {
        if (destroyed) return;
        layer.destroyChildren(); edgeShapes = []; pendingShape = null; const theme = colors();
        for (const edge of graph.edges) {
            const from = graph.nodes.find(node => node.id === edge.from), to = graph.nodes.find(node => node.id === edge.to);
            if (!from || !to) continue;
            const x = from.x + WIDTH, y = from.y + PORT_Y, endX = to.x, endY = to.y + PORT_Y;
            const line = new Konva.Path({ data: `M ${x} ${y} C ${x + 55} ${y}, ${endX - 55} ${endY}, ${endX} ${endY}`,
                stroke: edgeSelected === edge ? theme.accent : theme.muted, strokeWidth: edgeSelected === edge ? 2.5 : 1.5, hitStrokeWidth: 16 });
            line.on('click tap', event => { event.cancelBubble = true; viewingSkill = false; edgeSelected = edge; selected = null; draw(); renderInspector(); });
            layer.add(line);
            const edgeShape = { edge, line, label: null };
            edgeShapes.push(edgeShape);
            if (edge.instruction) {
                const label = new Konva.Text({ x: (x + endX) / 2 - 65, y: Math.min(from.y, to.y) - 28, width: 130, height: 18,
                    text: edge.instruction.replace(/\s+/g, ' '), fontSize: 11, fill: theme.muted, wrap: 'none', ellipsis: true, align: 'center' });
                label.on('click tap', event => { event.cancelBubble = true; viewingSkill = false; edgeSelected = edge; selected = null; draw(); renderInspector(); });
                layer.add(label);
                edgeShape.label = label;
            }
        }
        for (const [index, node] of graph.nodes.entries()) {
            const run = runFor(node), status = run?.displayStatus || run?.status;
            const accent = status === 'completed' ? '#69b798' : ['failed', 'canceled'].includes(status) ? '#cf8d85'
                : ['awaiting_user', 'unknown'].includes(status) ? '#c4a668' : theme.muted;
            const group = new Konva.Group({ x: node.x, y: node.y, draggable: !readonly, id: node.id });
            const current = readonly && task.currentNodeId === node.id;
            group.add(new Konva.Rect({ width: WIDTH, height: HEIGHT, fill: theme.card, stroke: selected === node.id || current ? theme.accent : theme.border,
                strokeWidth: current ? 3 : selected === node.id ? 2 : 1, cornerRadius: 7 }));
            group.add(new Konva.Text({ x: 14, y: 12, width: WIDTH - 28, text: `${['input', 'output'].includes(node.type) ? '' : `第 ${index} 步 · `}${NODE_LABELS[node.type]}`, fontSize: 11, fill: theme.muted }));
            group.add(new Konva.Text({ x: 14, y: 36, width: WIDTH - 28, text: titleFor(node), fontSize: 14, fontStyle: 'bold', fill: theme.text, wrap: 'none', ellipsis: true }));
            group.add(new Konva.Text({ x: 14, y: 59, width: WIDTH - 28, text: node.type === 'app' ? (node.mode === 'manual' ? '手动操作' : node.mode === 'agent' ? 'Harness · 画布 MCP' : '外部 Harness') : node.type === 'input' ? (node.source === 'text' ? '文本输入' : '画布素材 / 本地文件') : node.type === 'output' ? '原项目与任务附件' : '用户确认后继续', fontSize: 11, fill: theme.muted, wrap: 'none', ellipsis: true }));
            group.add(new Konva.Text({ x: 14, y: 98, width: WIDTH - 28, text: readonly ? states[status] || '待执行' : `${TYPE_LABELS[node.inputType]} → ${TYPE_LABELS[node.outputType]}`, fontSize: 11, fill: readonly ? accent : theme.muted }));
            for (const side of ['in', 'out']) {
                if (node.type === 'input' && side === 'in' || node.type === 'output' && side === 'out') continue;
                const port = new Konva.Circle({ x: side === 'out' ? WIDTH : 0, y: PORT_Y, radius: 6, fill: theme.card, stroke: theme.accent, strokeWidth: 2, hitStrokeWidth: 12 });
                port.on('mousedown touchstart', event => {
                    event.cancelBubble = true;
                    if (!readonly && side === 'out') { pending = node.id; stage.draggable(false); }
                });
                port.on('mouseup touchend', event => {
                    event.cancelBubble = true;
                    if (side === 'in' && pending) connect(pending, node.id);
                    endConnection();
                });
                group.add(port);
            }
            group.on('click tap', event => { event.cancelBubble = true; if (busy) return; viewingSkill = false; selected = node.id; edgeSelected = null; draw(); renderInspector(); });
            group.on('dragstart', event => { event.cancelBubble = true; history(); });
            group.on('dragmove', () => {
                node.x = group.x(); node.y = group.y();
                for (const { edge, line, label } of edgeShapes) {
                    const from = graph.nodes.find(node => node.id === edge.from), to = graph.nodes.find(node => node.id === edge.to);
                    const x = from.x + WIDTH, y = from.y + PORT_Y, endX = to.x, endY = to.y + PORT_Y;
                    line.data(`M ${x} ${y} C ${x + 55} ${y}, ${endX - 55} ${endY}, ${endX} ${endY}`);
                    label?.position({ x: (x + endX) / 2 - 65, y: Math.min(from.y, to.y) - 28 });
                }
            });
            group.on('dragend', event => { event.cancelBubble = true; node.x = Math.round(group.x()); node.y = Math.round(group.y()); draw(); });
            layer.add(group);
        }
        const input = graph.nodes.find(node => node.type === 'input');
        root.querySelector('[data-step-count]').textContent = `${graph.nodes.length - 2} 个步骤`;
        const steps = graph.nodes.filter(node => !['input', 'output'].includes(node.type));
        const completed = steps.filter(node => runFor(node)?.status === 'completed').length;
        root.querySelector('[data-overview]').textContent = readonly ? `${completed}/${steps.length} 步已完成` : input?.source === 'text' ? '文本输入' : '素材在创建任务时选择';
        if (readonly) {
            const current = graph.nodes.find(node => node.id === task.currentNodeId), index = steps.findIndex(node => node.id === task.currentNodeId);
            const label = task.status === 'completed' ? `已完成 ${steps.length} / ${steps.length} 步` : index >= 0 ? `第 ${index + 1} / ${steps.length} 步：${titleFor(current)}` : '正在整理最终产物';
            root.querySelector('[data-progress]').innerHTML = `<strong>${escape(label)}</strong><span>${escape(states[task.status] || task.status)}${task.owner ? ` · ${escape(task.owner.clientId)}` : ' · 待 Harness 接手'}</span><time>最后回报 ${new Date(task.updatedAt).toLocaleTimeString('zh-CN')}</time><progress max="${steps.length}" value="${completed}" aria-label="已完成步骤"></progress>`;
        }
        root.querySelector('[data-graph-status]').textContent = readonly ? `原项目：${task.projectId || '默认画布'}` : dirty ? '未保存' : '已保存';
        root.querySelector('[data-zoom]').textContent = `${Math.round(stage.scaleX() * 100)}%`;
        if (!readonly) { root.querySelector('[data-wf=undo]').disabled = !undo.length; root.querySelector('[data-wf=redo]').disabled = !redo.length; }
    }
    function connect(fromId, toId) {
        const from = graph.nodes.find(node => node.id === fromId), to = graph.nodes.find(node => node.id === toId);
        if (!from || !to || from === to || !compatible(from.outputType, to.inputType)) return report('这两个端口的素材类型不兼容');
        if (graph.edges.some(edge => edge.from === fromId || edge.to === toId)) return report('端口已有连线，请先移除原连线');
        let cursor = toId; const seen = new Set();
        while (cursor && !seen.has(cursor)) { if (cursor === fromId) return report('不能创建环形连线'); seen.add(cursor); cursor = graph.edges.find(edge => edge.from === cursor)?.to; }
        history(); graph.edges.push({ from: fromId, to: toId }); draw();
    }
    function renderInspector() {
        const node = graph.nodes.find(node => node.id === selected);
        if (!node) {
            inspector.innerHTML = edgeSelected ? `<h3>连线交接</h3><p>${escape(titleFor(graph.nodes.find(node => node.id === edgeSelected.from)))} → ${escape(titleFor(graph.nodes.find(node => node.id === edgeSelected.to)))}</p>
                ${readonly ? `<p>${escape(edgeSelected.instruction || '使用上一步产物')}</p>` : `<label>如何交接<textarea data-edge-field="instruction" rows="7" maxlength="1000" placeholder="例如：导出 GLB，保留材质；下一步用米为单位导入 Blender。">${escape(edgeSelected.instruction)}</textarea></label><button type="button" data-wf="delete">移除连线</button>`}`
                : `<h3>工作流目标</h3>${readonly ? `<p>${escape(draft.purpose || task.instruction)}</p>` : `<label>最终要完成什么<textarea data-purpose rows="7" maxlength="1500" placeholder="例如：把参考图转成可渲染的模型，并输出三张产品预览图。">${escape(draft.purpose)}</textarea></label>`}`;
            return;
        }
        if (readonly) {
            const run = runFor(node), active = task.currentNodeId === node.id;
            const manual = node.type === 'manual' || node.type === 'app' && node.mode === 'manual';
            const confirmation = confirmationFor(node.id);
            inspector.innerHTML = `<h3>${escape(titleFor(node))}</h3><span class="wf-run-state">${states[run?.displayStatus || run?.status] || '待执行'}</span><p>${escape(node.instruction)}</p>
                ${node.acceptance ? `<h4>完成标准</h4><p>${escape(node.acceptance)}</p>` : ''}
                ${graph.edges.find(edge => edge.to === node.id)?.instruction ? `<h4>上一步交接</h4><p>${escape(graph.edges.find(edge => edge.to === node.id).instruction)}</p>` : ''}
                ${run?.summary ? `<p class="wf-run-summary">${escape(run.summary)}</p>` : ''}
                ${run?.outputs ? `<h4>产物</h4>${(run.outputs.references || []).map(ref => `<p>${escape(ref.title || ref.nodeId)}</p>`).join('')}${(run.outputs.files || []).map((file, index) => `<button type="button" data-artifact="${index}">${icon('folder')}<span>${escape(file.name)}</span></button>`).join('')}${run.outputs.text ? `<p>${escape(run.outputs.text)}</p>` : ''}` : ''}
                ${active && manual && !['completed', 'canceled', 'failed'].includes(task.status) ? `<h4>确认产物</h4><select multiple data-results aria-label="原项目产物">${materials.map(item => `<option value="${escape(item.id)}" ${confirmation.resultNodeIds.includes(item.id) ? 'selected' : ''}>${escape(item.name)}</option>`).join('')}</select>
                <button type="button" data-wf="choose-files">${icon('folder')}选择本地文件</button><div class="wf-picked-files">${confirmation.files.map(file => `<span>${escape(file.split(/[\\/]/).pop())}</span>`).join('')}</div>
                <label>完成说明<textarea data-confirm-summary maxlength="6000" rows="3">${escape(confirmation.summary)}</textarea></label>
                ${node.type === 'app' ? `<button type="button" data-wf="open-app">${icon('window')}打开应用</button>` : ''}
                ${run?.status === 'failed' ? '' : '<button type="button" data-wf="confirm" class="application-primary">确认并继续</button>'}` : ''}
                ${active && run?.status === 'failed' && !['completed', 'canceled', 'failed'].includes(task.status) ? '<button type="button" data-wf="resume">继续此步骤</button>' : ''}
                <h4>调用记录</h4>${(task.calls || []).filter(call => call.nodeId === node.id).map(call => `<details><summary>${escape(call.toolName)} · ${escape(call.status)}</summary><p>${escape(call.error || call.resolution || call.requestId)}</p></details>`).join('') || '<p class="wf-muted">尚无工具调用</p>'}`;
            return;
        }
        const options = selectedType => Object.entries(TYPE_LABELS).map(([value, label]) => `<option value="${value}" ${selectedType === value ? 'selected' : ''}>${label}</option>`).join('');
        inspector.innerHTML = `<h3>${NODE_LABELS[node.type]}</h3><label>节点名称<input data-field="title" value="${escape(node.title)}" maxlength="60"></label>
            ${node.type === 'app' ? `<label>应用<select data-field="appId">${applications.map(app => `<option value="${escape(app.id)}" ${node.appId === app.id ? 'selected' : ''}>${escape(app.name)}${app.enabled ? '' : '（停用）'}</option>`).join('')}</select></label>
            <label>执行方式<select data-field="mode"><option value="harness" ${node.mode === 'harness' ? 'selected' : ''}>Harness 自主执行</option><option value="agent" ${node.mode === 'agent' ? 'selected' : ''}>Harness 使用画布 MCP</option><option value="manual" ${node.mode === 'manual' ? 'selected' : ''}>手动操作</option></select></label>` : ''}
            ${node.type === 'input' ? `<label>素材来源<select data-field="source"><option value="selection" ${node.source !== 'text' ? 'selected' : ''}>画布素材 / 本地文件</option><option value="text" ${node.source === 'text' ? 'selected' : ''}>文本</option></select></label>${node.source === 'text' ? `<label>输入文本<textarea data-field="text" maxlength="12000" rows="5">${escape(node.text)}</textarea></label>` : ''}` : ''}
            <details class="wf-advanced"><summary>素材类型</summary>${node.type !== 'input' ? `<label>输入类型<select data-field="inputType">${options(node.inputType)}</select></label>` : ''}
            ${node.type !== 'output' && !(node.type === 'input' && node.source === 'text') ? `<label>输出类型<select data-field="outputType">${options(node.outputType)}</select></label>` : ''}
            </details>
            ${['app', 'manual'].includes(node.type) ? `<label>步骤要求<textarea data-field="instruction" rows="5" maxlength="1000">${escape(node.instruction)}</textarea></label>
            <label>完成标准<textarea data-field="acceptance" rows="3" maxlength="1000" placeholder="例如：模型可打开、材质完整，返回 GLB 文件。">${escape(node.acceptance)}</textarea></label>
            <div class="wf-node-tools">${button('up', '前移一步', 'arrow-up')}${button('down', '后移一步', 'arrow-down')}${button('delete', '删除节点', 'trash')}</div>` : ''}`;
    }
    function arrange() { graph.nodes.forEach((node, index) => { node.x = 60 + index * 270; node.y = 130; }); }
    function fit() {
        const left = Math.min(...graph.nodes.map(node => node.x)), top = Math.min(...graph.nodes.map(node => node.y));
        const width = Math.max(...graph.nodes.map(node => node.x + WIDTH)) - left, height = Math.max(...graph.nodes.map(node => node.y + HEIGHT)) - top;
        const scale = Math.max(.35, Math.min(1, (stage.width() - 60) / width, (stage.height() - 60) / height));
        stage.scale({ x: scale, y: scale }); stage.position({ x: (stage.width() - width * scale) / 2 - left * scale, y: (stage.height() - height * scale) / 2 - top * scale }); draw();
    }
    function zoom(factor, point = { x: stage.width() / 2, y: stage.height() / 2 }) {
        const old = stage.scaleX(), scale = Math.max(.35, Math.min(1.8, old * factor));
        stage.position({ x: point.x - (point.x - stage.x()) / old * scale, y: point.y - (point.y - stage.y()) / old * scale }); stage.scale({ x: scale, y: scale }); draw();
    }
    function remove() {
        if (readonly) return;
        if (edgeSelected) { history(); graph.edges = graph.edges.filter(edge => edge !== edgeSelected); edgeSelected = null; }
        else {
            const node = graph.nodes.find(node => node.id === selected);
            if (!node || ['input', 'output'].includes(node.type)) return;
            history(); const before = graph.edges.find(edge => edge.to === node.id), after = graph.edges.find(edge => edge.from === node.id);
            graph.nodes = graph.nodes.filter(entry => entry !== node); graph.edges = graph.edges.filter(edge => edge.from !== node.id && edge.to !== node.id);
            if (before && after && compatible(graph.nodes.find(node => node.id === before.from).outputType, graph.nodes.find(node => node.id === after.to).inputType)) graph.edges.push({ from: before.from, to: after.to });
            selected = graph.nodes[1]?.id;
        }
        draw(); renderInspector();
    }
    async function perform(work) {
        if (busy) return;
        busy = true; root.querySelectorAll('button,input,select,textarea').forEach(el => { el.disabled = true; });
        try { await work(); } catch (error) { if (!destroyed) report(error.message || '操作未完成'); }
        finally { busy = false; if (!destroyed) { root.querySelectorAll('button,input,select,textarea').forEach(el => { el.disabled = false; }); draw(); } }
    }
    root.addEventListener('click', event => {
        event.stopPropagation(); const target = event.target.closest('button'); if (!target || busy) return;
        if (target.dataset.addNode) {
            if (graph.nodes.length >= 14) return report('最多保留 12 个操作步骤');
            history(); const app = applications.find(app => app.id === target.dataset.appId), type = target.dataset.addNode;
            const before = graph.nodes.find(node => node.id === selected && node.type !== 'output') || graph.nodes.at(-2);
            const next = graph.edges.find(edge => edge.from === before.id);
            const node = { id: `node-${crypto.randomUUID()}`, type, title: app ? `${app.name} 操作` : '确认产物',
                instruction: app ? '完成本步骤并返回产物。' : '检查上一步产物，确认后继续。', inputType: 'any', outputType: 'any', x: before.x + 270, y: before.y + 30,
                ...(app ? { appId: app.id, mode: 'harness' } : {}) };
            graph.nodes.splice(graph.nodes.indexOf(before) + 1, 0, node);
            if (next) { graph.edges = graph.edges.filter(edge => edge !== next); graph.edges.push({ ...next, from: node.id }); }
            graph.edges.push({ from: before.id, to: node.id }); selected = node.id; edgeSelected = null; arrange(); draw(); renderInspector(); fit(); return;
        }
        const action = target.dataset.wf;
        if (action === 'purpose') { viewingSkill = false; selected = null; edgeSelected = null; draw(); renderInspector(); return; }
        if (action === 'back') { if (!dirty || confirm('放弃尚未保存的工作流修改？')) onClose(); return; }
        if (action === 'fit') return fit();
        if (action === 'zoom-in' || action === 'zoom-out') return zoom(action === 'zoom-in' ? 1.15 : 1 / 1.15);
        if (action === 'delete') return remove();
        if (action === 'undo' || action === 'redo') {
            const from = action === 'undo' ? undo : redo, to = action === 'undo' ? redo : undo;
            if (!from.length) return;
            to.push({ graph: clone(graph), name: draft.name, purpose: draft.purpose }); const previous = from.pop(); graph = previous.graph; draft.name = previous.name; draft.purpose = previous.purpose;
            root.querySelector('[data-flow-name]').value = draft.name; dirty = true; edgeSelected = null; draw(); renderInspector(); return;
        }
        if (action === 'layout') { history(); try { graph = normalizeGraph(graph); } catch { /* Incomplete drafts can still be arranged. */ } arrange(); draw(); fit(); return; }
        if (action === 'up' || action === 'down') {
            try {
                const normalized = normalizeGraph(graph), index = normalized.nodes.findIndex(node => node.id === selected), other = index + (action === 'up' ? -1 : 1);
                if (other <= 0 || other >= normalized.nodes.length - 1) return;
                [normalized.nodes[index], normalized.nodes[other]] = [normalized.nodes[other], normalized.nodes[index]];
                normalized.edges = normalized.nodes.slice(1).map((node, i) => {
                    const fromId = normalized.nodes[i].id;
                    const existing = normalized.edges.find(edge => edge.from === fromId && edge.to === node.id);
                    return existing ? { ...existing } : { from: fromId, to: node.id };
                });
                normalizeGraph(normalized); history(); graph = normalized; arrange(); draw(); renderInspector(); fit();
            } catch (error) { report(error.message); }
            return;
        }
        void perform(async () => {
            if (action === 'save') { const normalized = normalizeGraph(graph); if (!draft.name.trim()) throw new Error('请输入工作流名称'); await onSave({ ...draft, graph: normalized }); dirty = false; }
            if (action === 'skill') {
                const value = await onPreview({ ...draft, graph: normalizeGraph(graph) }); viewingSkill = true; selected = null; edgeSelected = null;
                inspector.innerHTML = '<h3>Skill 规范</h3><pre class="wf-skill-document"></pre>';
                inspector.querySelector('pre').textContent = value.markdown;
            }
            if (action === 'choose-files') {
                const nodeId = selected, files = await onChooseFiles();
                if (files.length) confirmationFor(nodeId).files = files;
                renderInspector();
            }
            if (action === 'confirm') {
                const confirmation = confirmationFor(selected);
                await onConfirm(selected, confirmation.resultNodeIds, confirmation.files, confirmation.summary);
            }
            if (action === 'resume') await onResume(selected);
            if (action === 'open-app') await onOpenApp(selected);
            if (target.dataset.artifact !== undefined) await onOpenArtifact(selected, Number(target.dataset.artifact));
        });
    });
    root.addEventListener('focusin', event => { if (!readonly && (event.target.dataset.field || event.target.dataset.edgeField || event.target.hasAttribute('data-flow-name') || event.target.hasAttribute('data-purpose'))) focusHistoryPending = true; });
    root.addEventListener('input', event => {
        if (readonly) {
            if (event.target.hasAttribute('data-confirm-summary')) confirmationFor(selected).summary = event.target.value;
            return;
        }
        if (focusHistoryPending) { history(); focusHistoryPending = false; }
        if (event.target.hasAttribute('data-flow-name')) { draft.name = event.target.value; dirty = true; return; }
        if (event.target.hasAttribute('data-purpose')) { draft.purpose = event.target.value; dirty = true; return; }
        if (event.target.dataset.edgeField && edgeSelected) { edgeSelected.instruction = event.target.value; dirty = true; draw(); return; }
        const node = graph.nodes.find(node => node.id === selected), field = event.target.dataset.field;
        if (node && field) { node[field] = event.target.value; if (node.source === 'text') node.outputType = 'text'; dirty = true; draw(); }
    });
    root.addEventListener('change', event => {
        if (!readonly && focusHistoryPending) { history(); focusHistoryPending = false; }
        if (event.target.hasAttribute('data-results')) confirmationFor(selected).resultNodeIds = [...event.target.selectedOptions].map(option => option.value);
        if (event.target.dataset.field === 'source') renderInspector();
    });
    viewport.addEventListener('keydown', event => { if (['Delete', 'Backspace'].includes(event.key)) { event.preventDefault(); remove(); } });
    stage.on('wheel', event => { event.evt.preventDefault(); zoom(event.evt.deltaY < 0 ? 1.08 : 1 / 1.08, stage.getPointerPosition()); });
    stage.on('mousemove touchmove', () => {
        if (!pending) return;
        const node = graph.nodes.find(node => node.id === pending), point = stage.getRelativePointerPosition();
        if (!node || !point) return;
        if (!pendingShape) { pendingShape = new Konva.Line({ stroke: colors().accent, strokeWidth: 2, listening: false }); layer.add(pendingShape); }
        pendingShape.points([node.x + WIDTH, node.y + PORT_Y, point.x, point.y]);
    });
    const endConnection = () => { pending = null; stage.draggable(true); pendingShape?.destroy(); pendingShape = null; };
    stage.on('mouseup touchend', endConnection);
    window.addEventListener('mouseup', endConnection);
    window.addEventListener('touchend', endConnection);
    let fitted = false;
    const observer = new ResizeObserver(() => {
        stage.size({ width: host.clientWidth || 600, height: host.clientHeight || 400 });
        if (!fitted && host.clientWidth && host.clientHeight) { fitted = true; fit(); } else draw();
    });
    observer.observe(host);
    const themes = new MutationObserver(draw); themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (task) selected = task.currentNodeId || graph.nodes.at(-1).id;
    draw(); renderInspector();
    return { destroy() { destroyed = true; window.removeEventListener('mouseup', endConnection); window.removeEventListener('touchend', endConnection); observer.disconnect(); themes.disconnect(); stage.destroy(); root.remove(); },
        updateTask(value) {
            const prevRun = task.nodeRuns?.find(run => run.nodeId === selected);
            const nextRun = value.nodeRuns?.find(run => run.nodeId === selected);
            const prevCalls = (task.calls || []).filter(call => call.nodeId === selected).map(call => `${call.requestId}:${call.status}`).join(',');
            const nextCalls = (value.calls || []).filter(call => call.nodeId === selected).map(call => `${call.requestId}:${call.status}`).join(',');
            const changed = value.currentNodeId !== task.currentNodeId || value.status !== task.status
                || nextRun?.status !== prevRun?.status || nextRun?.summary !== prevRun?.summary
                || prevCalls !== nextCalls;
            if (selected === task.currentNodeId && value.currentNodeId && value.currentNodeId !== task.currentNodeId) selected = value.currentNodeId;
            task = value; if (!graph.nodes.some(node => node.id === selected)) selected = task.currentNodeId;
            draw();
            const hasOpenDetails = Boolean(inspector.querySelector('details[open]'));
            if (!viewingSkill && (changed || (!hasOpenDetails && !inspector.contains(document.activeElement)))) renderInspector();
        },
        isDirty: () => dirty };
}
