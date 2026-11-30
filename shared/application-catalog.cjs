const MAX_PINNED_APPLICATIONS = 3;

function limitPinnedApplications(applications) {
    let count = 0;
    return applications.map(app => ({ ...app, pinned: app.pinned === true && count++ < MAX_PINNED_APPLICATIONS }));
}

const APPLICATIONS = limitPinnedApplications([
    { id: 'relay', name: '站点后台', kind: 'web', category: '生成服务', url: '', icon: 'window' },
    { id: 'tripo', name: 'Tripo', kind: 'web', category: '3D 创作', url: 'https://studio.tripo3d.ai/', icon: 'tripo' },
    { id: 'hunyuan', name: '混元 3D', kind: 'web', category: '3D 创作', url: 'https://3d.hunyuan.tencent.com/', icon: 'hunyuan' },
    { id: 'jimeng', name: '即梦', kind: 'web', category: '图像与视频', url: 'https://jimeng.jianying.com/ai-tool/home', icon: 'jimeng' },
    { id: 'rhino', name: 'Rhino', kind: 'local', category: '建模与设计', icon: 'rhino' },
    { id: 'blender', name: 'Blender', kind: 'local', category: '动画与渲染', icon: 'blender' }
].map(app => ({ ...app, builtin: true, enabled: true, pinned: true, serverId: '', executablePath: '' })));

const WORKFLOWS = [
    { id: 'model-to-render', name: '模型整理与渲染', steps: [
        { appId: 'rhino', instruction: '检查所选模型，在副本上整理几何，保留原模型和材质。' },
        { appId: 'blender', instruction: '导入已确认模型，设置材质、灯光和相机，输出预览图并回传原项目。' }
    ] },
    { id: 'image-to-model', name: '参考图转 3D', steps: [
        { appId: 'hunyuan', instruction: '使用所选参考图生成模型。没有网页自动化连接时等待用户在网页完成，并取得生成的模型文件。' },
        { appId: 'rhino', instruction: '检查生成的模型，在副本上清理网格，输出模型及预览图并回传原项目。' }
    ] },
    { id: 'scene-animation', name: '场景动画预览', steps: [
        { appId: 'blender', instruction: '先检查场景与素材，根据任务要求制作短动画，先输出低分辨率预览，结果回传原项目。' }
    ] }
];

function webAddress(value) {
    const url = new URL(String(value || '').trim());
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('请输入不含账号密码的 HTTP(S) 网址');
    return url.href;
}

module.exports = { APPLICATIONS, WORKFLOWS, webAddress, MAX_PINNED_APPLICATIONS, limitPinnedApplications };
