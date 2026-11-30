const TYPES = ['any', 'text', 'image', 'video', 'audio', 'model', 'file'];
const TYPE_LABELS = { any: '任意素材', text: '文本', image: '图片', video: '视频', audio: '音频', model: '模型', file: '文件' };
const NODE_LABELS = { input: '素材输入', app: '应用操作', manual: '人工步骤', output: '结果输出' };
const cleanText = (value, max, label) => {
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${label}不能为空且不能超过 ${max} 字`);
    return value.trim();
};
const compatible = (from, to) => from === 'any' || to === 'any' || from === to || to === 'file' && from !== 'text';
function assetType(item) {
    const file = typeof item === 'string' ? item : item.filePath || item.runResult?.filePaths?.[0] || '';
    const ext = file.split('.').pop().toLowerCase();
    if (/^(glb|gltf|obj|fbx|stl|3dm|blend|step|stp|iges|igs|usd|usdz|ply)$/.test(ext)) return 'model';
    if (/^(png|jpg|jpeg|webp|gif|bmp|tiff|svg)$/.test(ext)) return 'image';
    if (/^(mp4|mov|webm|mkv|avi|m4v)$/.test(ext)) return 'video';
    if (/^(mp3|wav|flac|m4a|ogg|aac)$/.test(ext)) return 'audio';
    if (typeof item !== 'string' && (item.nodeType === 'text' || item.kind === 'text' || item.text)) return 'text';
    return file ? 'file' : 'any';
}
function migrateSteps(steps) {
    const nodes = [{ id: 'input', type: 'input', title: '画布素材', source: 'selection', inputType: 'any', outputType: 'any', instruction: '', text: '' }];
    for (const [index, step] of (steps || []).entries()) nodes.push({ id: `step-${index + 1}`, type: 'app', title: step.title || '应用操作',
        appId: step.appId, mode: 'harness', instruction: step.instruction, inputType: 'any', outputType: 'any' });
    nodes.push({ id: 'output', type: 'output', title: '回到原项目', instruction: '', inputType: 'any', outputType: 'any' });
    return { version: 1, nodes: nodes.map((node, index) => ({ ...node, x: 60 + index * 270, y: 130 })),
        edges: nodes.slice(1).map((node, index) => ({ from: nodes[index].id, to: node.id })) };
}
function normalizeGraph(value) {
    if (!value || value.version !== 1 || !Array.isArray(value.nodes) || value.nodes.length < 3 || value.nodes.length > 14
        || !Array.isArray(value.edges) || value.edges.length !== value.nodes.length - 1) throw new Error('工作流需要输入、输出和 1 到 12 个连续步骤');
    const nodes = value.nodes.map(node => {
        if (!Object.hasOwn(NODE_LABELS, node?.type)) throw new Error('节点类型无效');
        const id = cleanText(node.id, 100, '节点编号');
        const inputType = node.inputType || 'any', outputType = node.outputType || 'any';
        if (!TYPES.includes(inputType) || !TYPES.includes(outputType)) throw new Error('素材类型无效');
        const normalized = { id, type: node.type, title: cleanText(node.title || NODE_LABELS[node.type], 60, '节点名称'), inputType, outputType,
            instruction: ['app', 'manual'].includes(node.type) ? cleanText(node.instruction, 1000, '步骤要求') : '',
            acceptance: node.acceptance ? cleanText(node.acceptance, 1000, '完成标准') : '',
            x: Number.isFinite(node.x) ? Math.max(-10000, Math.min(10000, node.x)) : 60,
            y: Number.isFinite(node.y) ? Math.max(-10000, Math.min(10000, node.y)) : 130 };
        if (node.type === 'input') {
            normalized.source = node.source === 'text' ? 'text' : 'selection';
            normalized.text = normalized.source === 'text' ? cleanText(node.text, 12000, '输入文本') : '';
            if (normalized.source === 'text') normalized.outputType = 'text';
        }
        if (node.type === 'app') {
            normalized.appId = cleanText(node.appId, 160, '应用');
            normalized.mode = ['agent', 'manual', 'harness'].includes(node.mode) ? node.mode : 'harness';
        }
        return normalized;
    });
    const byId = new Map(nodes.map(node => [node.id, node]));
    if (byId.size !== nodes.length) throw new Error('节点编号重复');
    const inputs = nodes.filter(node => node.type === 'input'), outputs = nodes.filter(node => node.type === 'output');
    if (inputs.length !== 1 || outputs.length !== 1) throw new Error('工作流只能有一个输入和一个输出');
    const next = new Map(), previous = new Map();
    const edges = value.edges.map(edge => {
        const from = byId.get(edge?.from), to = byId.get(edge?.to);
        if (!from || !to || from === to || from.type === 'output' || to.type === 'input') throw new Error('连线端点无效');
        if (next.has(from.id) || previous.has(to.id)) throw new Error('第一版只支持顺序流程，每个端口只能连接一步');
        if (!compatible(from.outputType, to.inputType)) throw new Error(`${from.title} 与 ${to.title} 的素材类型不兼容`);
        next.set(from.id, to.id); previous.set(to.id, from.id);
        return { from: from.id, to: to.id, ...(edge.instruction ? { instruction: cleanText(edge.instruction, 1000, '交接说明') } : {}) };
    });
    const ordered = [], visited = new Set();
    let current = inputs[0];
    while (current) {
        if (visited.has(current.id)) throw new Error('工作流不能包含环形连线');
        visited.add(current.id); ordered.push(current); current = byId.get(next.get(current.id));
    }
    if (ordered.length !== nodes.length || ordered.at(-1).type !== 'output') throw new Error('请将所有节点连成从素材输入到结果输出的完整流程');
    return { version: 1, nodes: ordered, edges };
}

module.exports = { TYPES, TYPE_LABELS, NODE_LABELS, compatible, assetType, migrateSteps, normalizeGraph };
