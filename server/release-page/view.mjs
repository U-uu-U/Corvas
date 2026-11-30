const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const megabytes = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function releasePage(release) {
    if (!release) {
        return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Corvas 企业版画布 · 客户端下载与更新</title><meta name="description" content="下载 Corvas 企业版：在无限画布中组织素材、连接企业专属视频创作工作流。">
<link rel="icon" href="/corvas/icon.png"><link rel="stylesheet" href="/corvas/style.css"></head>
<body><header><a class="brand" href="/corvas"><img src="/corvas/icon.png" alt="" width="36" height="36">Corvas 企业版</a><nav><a href="#features">功能</a><a href="/login">登录企业站 ↗</a><a href="/dashboard">API 控制台 ↗</a></nav></header>
<main><section class="intro"><p class="eyebrow">企业专属算力 · 视频多模态创作工作流</p><h1>Corvas 企业版画布</h1><p class="lead">一键登录企业站账号、自动同步模型权限与单价，支持多图、视频与音频参考连线创作。</p>
<p class="version">新版本准备中 <span>即将开放下载</span></p>
<p class="download-extra">Windows x64 安装包 / 便携版 与 macOS Universal 通用版将在新版本发布后自动挂载于本页。</p>
</section><section id="features"><h2>主要功能</h2><dl class="features">
<div><dt>企业站直连</dt><dd>使用企业站账号一键登录并绑定专属 API Key，自动拉取授权模型与实时计费标准。</dd></div>
<div><dt>无限画布节点流</dt><dd>自由排布参考图片、动作参考视频与配音音频，连线构建完整分镜工作流。</dd></div>
<div><dt>多模态 Seedance 矩阵</dt><dd>支持 4~30 秒多档时长、全比例画幅及最高 30 图 / 10 视频 / 10 音频参考输入。</dd></div>
<div><dt>云端异步断点恢复</dt><dd>渲染期间关闭软件不丢进度，重启自动接续拉取成片，失败任务自动退回费用。</dd></div>
</dl></section></main>
<footer><span>Corvas Enterprise · vids.ravenhash.org</span><a href="/corvas/api/updates">更新目录 API</a></footer></body></html>`;
    }
    const windows = release.assets.find(asset => asset.platform === 'windows');
    const mac = release.assets.find(asset => asset.platform === 'macos');
    const portable = release.assets.find(asset => asset.platform === 'windows-portable');
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Corvas 画布 · 企业版客户端下载与更新</title><meta name="description" content="下载 Corvas 企业版：在无限画布中组织素材、连接企业专属视频创作流程。">
<link rel="icon" href="/corvas/icon.png"><link rel="stylesheet" href="/corvas/style.css"></head>
<body><header><a class="brand" href="/corvas"><img src="/corvas/icon.png" alt="" width="36" height="36">Corvas 企业版</a><nav><a href="#features">功能</a><a href="#release">更新记录</a><a href="/login">登录企业站 ↗</a><a href="/dashboard">API 控制台 ↗</a></nav></header>
<main><section class="intro"><p class="eyebrow">企业专属算力 · 多模态视频创作工作流</p><h1>Corvas 画布 · 企业版</h1><p class="lead">把参考图、运镜样片、配乐音频和生成结果放在同一张无限画布上，直连企业站专属模型。</p>
<p class="version">v${escape(release.version)} <span>${release.channel === 'beta' ? '企业版' : '正式版'}</span></p>
<div class="downloads"><a class="download primary" href="${escape(windows.url)}" download><b>↓ Windows 安装版</b><small>x64 · ${megabytes(windows.bytes)}</small></a>
<a class="download" href="${escape(mac.url)}" download><b>↓ macOS 通用版</b><small>Apple Silicon / Intel · ${megabytes(mac.bytes)}</small></a></div>
<p class="download-extra">${portable ? `<a href="${escape(portable.url)}" download>Windows 便携版</a><span>·</span>` : ''}<a href="/corvas/SHA256SUMS.txt">SHA-256 校验文件</a></p>
</section><section id="features"><h2>主要功能</h2><dl class="features">
<div><dt>企业站一键登录</dt><dd>输入本站企业账号密码即可自动关联专属 API Key、授权模型与实时单价。</dd></div>
<div><dt>无限画布节点流</dt><dd>自由组织图片、视频、音频与分镜提示词，用可视化连线构建多模态创作流程。</dd></div>
<div><dt>多模态 Seedance 矩阵</dt><dd>支持 4~30 秒多档时长、全比例画幅与多图/视频/音频混合参考输入。</dd></div>
<div><dt>任务记录与断点恢复</dt><dd>云端异步执行视频渲染，重启客户端自动接续拉取成片，失败自动退费。</dd></div>
<div><dt>渠道状态监控</dt><dd>在模型卡片内直观查看近期任务表现与参考耗时。</dd></div>
<div><dt>在线平滑升级</dt><dd>后续版本更新自动保留本地全部画板项目、监控目录与素材库数据。</dd></div>
</dl></section><section id="release"><div class="section-heading"><h2>本版更新</h2><time datetime="${escape(release.publishedAt)}">${escape(release.publishedAt.slice(0, 10))}</time></div>
<ul>${release.notes.map(note => `<li>${escape(note)}</li>`).join('')}</ul><p class="meta">Windows 与 macOS 来自同一源版本 · <code>${escape(release.sourceCommit.slice(0, 7))}</code></p></section>
<section class="install"><h2>安装与快速上手</h2><p>Windows：运行安装程序按提示完成安装（升级用户覆盖安装即可保留全部历史画板数据）。macOS：打开 DMG，将 Corvas 拖入“应用程序”。</p>
<p>macOS 当前版本尚未进行 Apple Developer ID 签名与公证，首次打开如遇提示请在“系统设置 → 隐私与安全性”中点击“仍要打开”。启动画布后点击“登录企业视频站”，使用本站账号登录并勾选绑定 API Key 即可开始创作。</p></section></main>
<footer><span>Corvas Enterprise · vids.ravenhash.org</span><a href="/corvas/api/latest">版本 API</a></footer></body></html>`;
}
