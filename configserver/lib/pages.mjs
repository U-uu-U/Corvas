// 服务端渲染的页面：登录页、管理面板、公开落地页。
// 不引入任何前端框架/构建步骤——纯 HTML + 少量原生 JS，方便直接拷到服务器上跑。
import { ADMIN_USERNAME, SESSION_COOKIE } from './auth.mjs';
import { EDITOR_STYLE, modelEditorMarkup } from './admin-editor-view.mjs';
import { BALANCE_STYLE, balancesMarkup } from './admin-balances-view.mjs';
import { SITE_SOURCES_STYLE, siteSourcesMarkup } from './admin-site-sources-view.mjs';
import { CUSTOMER_REPORT_STYLE, customerReportsMarkup } from './customer-error-reports-view.mjs';
import { ENTERPRISE_STYLE, enterpriseSourceMarkup } from './admin-enterprise-view.mjs';

const FAVICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%233b82f6'%3E%3Crect width='24' height='24' rx='6' fill='%23121826'/%3E%3Cpath d='M7 7h10v3H10v2h6v3h-6v2h7v3H7z' fill='%2360a5fa'/%3E%3C/svg%3E";

const STYLE = `
:root {
  color-scheme: dark;
  --bg-page: #0b0e14;
  --bg-rail: #10141d;
  --bg-card: #151a25;
  --bg-elevated: #1b2230;
  --bg-input: #0e121b;
  --border-subtle: #232b3b;
  --border-strong: #323e54;
  --text-primary: #eef2f8;
  --text-secondary: #a5b0c4;
  --text-muted: #76839a;
  --accent: #3b82f6;
  --accent-hover: #2563eb;
  --personal: #10b981;
  --enterprise: #8b5cf6;
  --warn: #f59e0b;
  --danger: #ef4444;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg-page); color: var(--text-primary); font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
a { color: #7fb2ff; text-decoration: none; }
a:hover { text-decoration: underline; }
h2 { font-size: 15px; margin: 0; color: var(--text-primary); font-weight: 600; }
.badge { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px; background: #1a2232; color: #b4c2d9; font-size: 12px; border: 1px solid var(--border-subtle); line-height: 1.4; }
.badge.ok { background: rgba(16, 185, 129, 0.14); color: #6ee7b7; border-color: rgba(16, 185, 129, 0.35); }
.badge.warn { background: rgba(245, 158, 11, 0.14); color: #fcd34d; border-color: rgba(245, 158, 11, 0.35); }
.badge.err { background: rgba(239, 68, 68, 0.14); color: #fca5a5; border-color: rgba(239, 68, 68, 0.35); }
.badge.personal { background: rgba(16, 185, 129, 0.13); color: #6ee7b7; border-color: rgba(16, 185, 129, 0.35); }
.badge.enterprise { background: rgba(139, 92, 246, 0.16); color: #c4b5fd; border-color: rgba(139, 92, 246, 0.38); }
.badge.shared { background: rgba(59, 130, 246, 0.15); color: #93c5fd; border-color: rgba(59, 130, 246, 0.38); }
.badge.legacy { background: rgba(148, 163, 184, 0.12); color: #94a3b8; border-color: #334155; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--border-subtle); white-space: nowrap; }
th { color: var(--text-muted); font-weight: 500; font-size: 12px; }
tr.current td { background: rgba(59, 130, 246, 0.08); }
tr.broken td { background: rgba(239, 68, 68, 0.09); }
textarea { width: 100%; min-height: 420px; background: var(--bg-input); color: #dfe6f2; border: 1px solid var(--border-subtle); border-radius: 8px; padding: 12px; font: 12.5px/1.55 ui-monospace, Consolas, "Courier New", monospace; resize: vertical; }
input[type=password], input[type=text], input[type=url], input[type=search], input[type=number], select { background: var(--bg-input); color: var(--text-primary); border: 1px solid var(--border-subtle); border-radius: 7px; padding: 8px 10px; font: inherit; transition: border-color .15s ease; }
input:focus, select:focus, textarea:focus { border-color: var(--accent); outline: none; }
button { background: var(--bg-elevated); color: var(--text-primary); border: 1px solid var(--border-strong); border-radius: 7px; padding: 7px 12px; cursor: pointer; font: inherit; transition: background .15s ease, border-color .15s ease; }
button:hover:not(:disabled) { background: #232d40; border-color: #465775; }
button.primary { background: var(--accent); border-color: #4f8ff7; color: #fff; font-weight: 500; }
button.primary:hover:not(:disabled) { background: var(--accent-hover); }
button.danger { border-color: rgba(239, 68, 68, 0.45); color: #fca5a5; background: rgba(239, 68, 68, 0.12); }
button.danger:hover:not(:disabled) { background: rgba(239, 68, 68, 0.22); }
button.link { background: none; border: none; color: #7fb2ff; padding: 2px 4px; }
button.link:hover:not(:disabled) { background: rgba(127, 178, 255, 0.1); }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.row + .row { margin-top: 10px; }
.muted { color: var(--text-secondary); }
.mono { font-family: ui-monospace, Consolas, monospace; }
.flash { padding: 11px 14px; border-radius: 9px; margin-bottom: 14px; border: 1px solid var(--border-subtle); background: var(--bg-card); font-size: 13px; }
.flash.ok { background: rgba(16, 185, 129, 0.12); border-color: rgba(16, 185, 129, 0.35); color: #a7f3d0; }
.flash.err { background: rgba(239, 68, 68, 0.12); border-color: rgba(239, 68, 68, 0.38); color: #fecaca; }
pre.errors { background: #1a1115; border: 1px solid rgba(239, 68, 68, 0.45); border-radius: 8px; padding: 11px 13px; overflow: auto; max-height: 240px; color: #fecaca; font-size: 12.5px; }
.audit { font-size: 12.5px; }
code { background: #171e2c; padding: 2px 6px; border-radius: 5px; font-size: 12.5px; color: #c7d6ef; }

/* 控制台壳体布局 */
.admin-shell { display: grid; grid-template-columns: 236px minmax(0, 1fr); min-height: 100vh; }
.admin-rail { background: var(--bg-rail); border-right: 1px solid var(--border-subtle); padding: 18px 14px; display: flex; flex-direction: column; gap: 16px; position: sticky; top: 0; height: 100vh; }
.rail-brand { padding: 4px 6px 12px; border-bottom: 1px solid var(--border-subtle); }
.rail-brand h1 { font-size: 15px; margin: 0 0 8px; font-weight: 650; letter-spacing: 0.2px; }
.rail-meta { display: flex; flex-wrap: wrap; gap: 6px; }
.rail-nav { display: flex; flex-direction: column; gap: 4px; flex: 1; }
.rail-nav-btn { display: flex; align-items: center; justify-content: space-between; width: 100%; text-align: left; background: transparent; border: 1px solid transparent; color: var(--text-secondary); padding: 10px 12px; border-radius: 8px; font-weight: 500; font-size: 13.5px; }
.rail-nav-btn:hover { background: rgba(255, 255, 255, 0.04); color: var(--text-primary); border-color: transparent; }
.rail-nav-btn[aria-current=page] { background: rgba(59, 130, 246, 0.16); color: #eff6ff; border-color: rgba(59, 130, 246, 0.38); }
.rail-nav-count { font-size: 11px; color: var(--text-muted); background: rgba(255, 255, 255, 0.05); padding: 1px 7px; border-radius: 999px; }
.rail-footer { border-top: 1px solid var(--border-subtle); padding-top: 12px; display: flex; flex-direction: column; gap: 10px; font-size: 12px; }
.rail-footer code { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 5px 8px; }
.rail-footer form button { width: 100%; }

.admin-workspace { min-width: 0; display: flex; flex-direction: column; }
.admin-topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 14px 24px; border-bottom: 1px solid var(--border-subtle); background: rgba(16, 20, 29, 0.85); backdrop-filter: blur(8px); position: sticky; top: 0; z-index: 20; }
.admin-topbar-title { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.admin-topbar-title strong { font-size: 15px; }
.admin-main { padding: 20px 24px 72px; max-width: 1480px; width: 100%; margin: 0 auto; }
.admin-panel { display: grid; gap: 18px; }
.admin-panel[hidden] { display: none !important; }
.admin-card { background: var(--bg-card); border: 1px solid var(--border-subtle); border-radius: 12px; padding: 18px 20px; min-width: 0; }
.admin-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.admin-card-sub { margin: 4px 0 0; font-size: 12.5px; color: var(--text-secondary); }
.admin-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; align-items: start; }

/* 登录与落地页卡片 */
.auth-card, .landing-card { width: min(440px, calc(100% - 32px)); margin: 10vh auto; background: var(--bg-card); border: 1px solid var(--border-subtle); border-radius: 14px; padding: 26px 24px; box-shadow: 0 18px 40px rgba(0, 0, 0, 0.35); }
.auth-card h1, .landing-card h1 { font-size: 18px; margin: 0 0 8px; }
.auth-card form { display: grid; gap: 12px; margin-top: 16px; }
.auth-card input { width: 100%; min-width: 0; }
.auth-card label { font-size: 13px; color: var(--text-secondary); }
.landing-card { width: min(680px, calc(100% - 32px)); margin: 7vh auto; display: grid; gap: 16px; }
.landing-list { margin: 0; padding-left: 18px; display: grid; gap: 6px; color: var(--text-secondary); }

@media (max-width: 980px) {
  .admin-shell { grid-template-columns: minmax(0, 1fr); }
  .admin-rail { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--border-subtle); padding: 12px 16px; }
  .rail-nav { flex-direction: row; flex-wrap: wrap; }
  .rail-nav-btn { width: auto; flex: 1 1 130px; }
  .rail-footer { flex-direction: row; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .rail-footer form button { width: auto; }
  .admin-main { padding: 16px 16px 60px; }
  .admin-topbar { padding: 12px 16px; position: static; }
  .admin-grid-2 { grid-template-columns: minmax(0, 1fr); }
}

${EDITOR_STYLE}
${BALANCE_STYLE}
${SITE_SOURCES_STYLE}
${CUSTOMER_REPORT_STYLE}
${ENTERPRISE_STYLE}
`;

export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function normalizeBasePath(basePath) {
    const clean = String(basePath || '').trim().replace(/\/+$/, '');
    return clean && /^\/[a-z0-9-]+$/.test(clean) ? clean : '';
}

function rewriteAdminPaths(html, basePath) {
    const prefix = normalizeBasePath(basePath);
    if (!prefix) return html;
    return html.replace(/(href|src|action)="(\/admin(?:\/|\?|#|"))/g, `$1="${prefix}$2`);
}

function layout(title, body, { basePath = '' } = {}) {
    const prefix = normalizeBasePath(basePath);
    const renderedBody = rewriteAdminPaths(body, prefix);
    return `<!doctype html>
<html lang="zh-CN" data-config-base="${escapeHtml(prefix)}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<link rel="icon" href="${FAVICON}">
<title>${escapeHtml(title)}</title><style>${STYLE}</style></head>
<body>${renderedBody}</body></html>
`;
}

export function loginPage({ error = '', publicConfigPath = '/config', channel = 'stable', basePath = '' } = {}) {
    channel = 'stable';
    publicConfigPath = '/config';
    return layout('模型配置服务 · 登录', `
<div class="login auth-card">
  <h1>Flow Canvas CONFIG 控制台</h1>
  <p class="muted" style="margin:0 0 12px">客户端拉取入口：<a href="${escapeHtml(publicConfigPath)}"><code>${escapeHtml(publicConfigPath)}</code></a></p>
  ${error ? `<div class="flash err">${escapeHtml(error)}</div>` : ''}
  <form id="loginForm" method="post" action="/admin/login" autocomplete="on">
    <input type="hidden" name="channel" value="${channel}">
    <label for="username">账号</label>
    <input id="username" type="text" name="username" value="${ADMIN_USERNAME}" placeholder="账号" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="64" required>
    <label for="password">密码</label>
    <input id="password" type="password" name="password" placeholder="管理密码" autocomplete="current-password" autofocus required>
    <button class="primary" type="submit" style="margin-top:4px">登录控制台</button>
  </form>
</div>`, { basePath });
}

function formatBytes(size) {
    if (!Number.isFinite(size) || size <= 0) return '—';
    return size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`;
}

function versionRows(versions, { csrf, editing, channel }) {
    if (!versions.length) return '<tr><td colspan="7" class="muted">还没有任何版本</td></tr>';
    return versions.map(version => {
        const selectedCurrent = version.current;
        const activeBadges = version.current ? '<span class="badge ok">当前生效</span>' : '';
        const cells = [
            `<td class="mono">${escapeHtml(version.name)}</td>`,
            `<td>${version.broken ? '<span class="badge err">损坏</span>' : `r${escapeHtml(version.revision)}`}</td>`,
            `<td>${version.broken ? '—' : escapeHtml(version.modelCount)}</td>`,
            `<td>${formatBytes(version.size)}</td>`,
            `<td class="mono muted">${escapeHtml(version.updatedAt || '')}</td>`,
            `<td>${activeBadges || (version.name === editing ? '<span class="badge">编辑中</span>' : '')}</td>`
        ];
        const actions = [];
        actions.push(`<a class="link" href="/admin?version=${encodeURIComponent(version.name)}">载入编辑器</a>`);
        if (!selectedCurrent) {
            actions.push(`<form method="post" action="/admin/apply" style="display:inline">
                <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
                <input type="hidden" name="channel" value="${channel}">
                <input type="hidden" name="name" value="${escapeHtml(version.name)}">
                <button class="link" type="submit">应用为现行</button></form>`);
        }
        if (!version.current) {
            actions.push(`<form method="post" action="/admin/delete" style="display:inline" onsubmit="return confirm('确认删除 ${escapeHtml(version.name)}？该操作不可撤销。')">
                <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
                <input type="hidden" name="channel" value="${channel}">
                <input type="hidden" name="name" value="${escapeHtml(version.name)}">
                <button class="link danger" type="submit" style="color:#fca5a5">删除</button></form>`);
        }
        actions.push(`<a class="link" href="/admin/download?name=${encodeURIComponent(version.name)}">下载</a>`);
        cells.push(`<td class="row" style="gap:8px">${actions.join('')}</td>`);
        return `<tr class="${selectedCurrent ? 'current' : ''}${version.broken ? ' broken' : ''}">${cells.join('')}</tr>`;
    }).join('');
}

export function adminPage({
    versions = [], current = null, editorText = '', editing = '', history = [],
    flash = '', error = '', csrf = '', validatorMode = 'schema', validatorNote = '',
    publicConfigPath = '/config', publicOrigin = '', draft = false, note = '', channel = 'stable', basePath = '', mode = 'personal'
} = {}) {
    channel = 'stable';
    publicConfigPath = '/config';
    const isEnterprise = mode === 'enterprise';
    const modelCount = Array.isArray(current?.config?.models) ? current.config.models.length : 0;
    const currentRevision = current ? `r${escapeHtml(current.config?.revision ?? 0)}` : '未发布';
    const currentLabel = current
        ? `r${escapeHtml(current.config?.revision ?? 0)} · ${escapeHtml(modelCount)} 个模型 · <span class="mono">${escapeHtml(current.name)}</span>`
        : '<span class="badge warn">尚无现行版本</span>';
    const modeBadge = validatorMode === 'schema'
        ? '<span class="badge ok">schema 校验（ajv）</span>'
        : '<span class="badge warn">结构校验（降级）</span>';
    const auditRows = history.length
        ? history.map(entry => `<tr>
            <td class="mono muted">${escapeHtml(entry.at)}</td>
            <td>${escapeHtml(entry.action)}${entry.channel ? ` · ${entry.channel === 'preview' ? '源码预览' : '正式配置'}` : ''}</td>
            <td class="mono">${escapeHtml(entry.name || '')}</td>
            <td>${escapeHtml(entry.actor || '')}</td>
            <td class="muted">${escapeHtml(entry.note || entry.reason || (entry.previous ? `来自 ${entry.previous}` : ''))}</td>
          </tr>`).join('')
        : '<tr><td colspan="5" class="muted">暂无记录</td></tr>';

    const configUrl = `${publicOrigin || ''}${publicConfigPath}`;
    return layout(isEnterprise ? '企业 CONFIG 服务 · 管理面板' : '模型配置服务 · 管理面板', `
<div class="admin-shell">
  <aside class="admin-rail" aria-label="控制台导航">
    <div class="rail-brand">
      <h1>${isEnterprise ? '企业 CONFIG 管理' : '模型能力 CONFIG 管理'}</h1>
      <div class="rail-meta">
        ${modeBadge}
        <span class="badge">${currentRevision} · ${escapeHtml(modelCount)} 模型</span>
      </div>
    </div>
    <nav class="rail-nav">
      <button type="button" class="rail-nav-btn" data-admin-nav="catalog" aria-current="page"><span>模型与渠道</span><span class="rail-nav-count">${escapeHtml(modelCount)}</span></button>
      ${isEnterprise
        ? '<button type="button" class="rail-nav-btn" data-admin-nav="enterprise"><span>企业站同步</span></button>'
        : `<button type="button" class="rail-nav-btn" data-admin-nav="sites"><span>站点与探针</span></button>
      <button type="button" class="rail-nav-btn" data-admin-nav="diagnostics"><span>错误与排查</span></button>`}
      <button type="button" class="rail-nav-btn" data-admin-nav="history"><span>版本与审计</span><span class="rail-nav-count">${versions.length}</span></button>
    </nav>
    <div class="rail-footer">
      <div>
        <span class="muted">客户端地址</span>
        <a href="${escapeHtml(publicConfigPath)}"><code>${escapeHtml(configUrl)}</code></a>
      </div>
      <form method="post" action="/admin/logout"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><button type="submit">退出登录</button></form>
    </div>
  </aside>

  <div class="admin-workspace">
    <header class="admin-topbar">
      <div class="admin-topbar-title">
        <strong id="adminPanelHeading">模型与渠道</strong>
        <span class="badge">统一配置现行：${currentLabel}</span>
      </div>
      <span class="muted" style="font-size:12.5px">${editing ? `编辑基准：<span class="mono">${escapeHtml(editing)}</span>` : '基于当前生效配置'}</span>
    </header>
    <main class="admin-main">
      ${flash ? `<div class="flash ok">${escapeHtml(flash)}</div>` : ''}
      ${error ? `<div class="flash err">${escapeHtml(error)}</div>` : ''}
      ${validatorNote ? `<div class="flash">${escapeHtml(validatorNote)}</div>` : ''}

      <div class="admin-panel" data-admin-panel="catalog">
        <section class="admin-card">
          <div class="admin-card-head">
            <div>
              <h2>目录与模型配置${editing ? `（基于 <span class="mono">${escapeHtml(editing)}</span>）` : ''}</h2>
              <p class="admin-card-sub">${isEnterprise ? '企业画布专用 CONFIG 目录与参数规则；模型列表由企业站 Sub2API 只读快照同步。' : '面向个人画布站与企业画布站统一分发；下游自建站无需在此管控。'}</p>
            </div>
          </div>
          <form method="post" action="/admin/save" id="configForm">
            <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
            <input type="hidden" name="channel" value="${channel}">
            <input type="hidden" name="basedOn" value="${escapeHtml(editing)}">
            ${modelEditorMarkup()}
            <div id="jsonPane" role="tabpanel" aria-labelledby="jsonTab">
              <textarea name="content" id="configText" spellcheck="false" aria-label="配置 JSON">${escapeHtml(editorText)}</textarea>
              <div class="row" style="margin-top:10px"><button type="button" id="formatBtn">格式化 JSON</button></div>
            </div>
            <div class="publish-bar">
              <button class="primary" type="submit" id="saveBtn">${draft ? '保存草稿' : '发布配置'}</button>
              <label class="muted"><input type="checkbox" name="draft" value="1"${draft ? ' checked' : ''}> 仅保存为草稿</label>
              <input type="text" name="note" aria-label="变更说明" placeholder="变更说明（可选）" value="${escapeHtml(note)}">
              <button type="button" id="validateBtn">校验</button>
              <button type="button" id="resetBtn">重新载入现行</button>
            </div>
          </form>
        </section>
      </div>

      ${isEnterprise ? `<div class="admin-panel" data-admin-panel="enterprise" hidden>
        ${enterpriseSourceMarkup()}
      </div>` : `<div class="admin-panel" data-admin-panel="sites" hidden>
        ${siteSourcesMarkup()}
        ${balancesMarkup()}
      </div>

      <div class="admin-panel" data-admin-panel="diagnostics" hidden>
        ${customerReportsMarkup()}
        <div class="admin-grid-2">
          <section class="admin-card">
            <div class="admin-card-head"><div><h2>请求排查</h2><p class="admin-card-sub">通过客户回执 <code>rh_…</code> 或 <code>fc_…</code> 反查脱敏诊断日志。</p></div></div>
            <form id="requestDiagnosticsForm" class="publish-bar" style="padding:0 0 12px">
              <label>站点 <select name="site" aria-label="诊断站点"><option value="art">老站</option><option value="ai">New API</option></select></label>
              <input name="requestId" type="text" required maxlength="84" placeholder="排查编号 rh_… 或 fc_…" aria-label="排查编号" autocomplete="off">
              <button type="submit" class="primary"><svg width="14" height="14" aria-hidden="true"><use href="/admin/assets/flow-icons.svg#icon-search"></use></svg> 查询</button>
            </form>
            <p id="requestDiagnosticsStatus" role="status"></p>
            <button type="button" id="requestDiagnosticsReview">查看该站待适配错误</button>
            <div id="requestDiagnosticsReviewList" style="display:grid;gap:8px;margin:12px 0;overflow-wrap:anywhere"></div>
            <dl id="requestDiagnosticsSummary" style="display:grid;grid-template-columns:max-content minmax(0,1fr);gap:8px 16px;overflow-wrap:anywhere"></dl>
            <pre id="requestDiagnosticsError" style="white-space:pre-wrap;overflow-wrap:anywhere"></pre>
            <details><summary>脱敏诊断数据</summary><pre id="requestDiagnosticsResult" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:460px;overflow:auto"></pre></details>
          </section>

          <section class="admin-card">
            <div class="admin-card-head"><div><h2>错误分析 API</h2><p class="admin-card-sub">配置用于未知上游报错自动归因的内部模型。</p></div></div>
            <form id="errorAnalysisSettings" class="publish-bar" style="padding:0 0 12px;align-items:end;flex-wrap:wrap">
              <label><input type="checkbox" name="enabled"> 自动分析未知错误</label>
              <label>接口地址 <input name="endpoint" type="url" placeholder="https://example.com/v1" autocomplete="off"></label>
              <label>模型 <input name="model" type="text" maxlength="120" autocomplete="off"></label>
              <label>协议 <select name="protocol"><option value="chat">Chat Completions</option><option value="responses">Responses</option></select></label>
              <label>API Key <input name="apiKey" type="password" autocomplete="new-password" placeholder="留空保留已保存的 Key"></label>
              <label><input type="checkbox" name="clearKey"> 清除 Key</label>
              <label>每日调用上限 <input name="dailyLimit" type="number" min="1" max="1000" value="50" style="width:88px"></label>
              <button type="submit" class="primary">保存分析配置</button>
              <button type="button" id="errorAnalysisRun">立即检查</button>
            </form>
            <p id="errorAnalysisStatus" role="status"></p>
            <div class="table-scroll"><table><thead><tr><th>站点</th><th>分析状态</th><th>更新时间</th><th>结果</th><th>操作</th></tr></thead><tbody id="errorAnalysisJobs"></tbody></table></div>
          </section>
        </div>
      </div>`}

      <div class="admin-panel" data-admin-panel="history" hidden>
        <section class="admin-card">
          <div class="admin-card-head"><div><h2>版本记录 · ${versions.length}</h2><p class="admin-card-sub">支持一键切换回滚历史版本或载入编辑器继续修改。</p></div></div>
          <div class="table-scroll"><table>
            <thead><tr><th>版本文件</th><th>revision</th><th>模型数</th><th>大小</th><th>配置 updatedAt</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>${versionRows(versions, { csrf, editing, channel })}</tbody>
          </table></div>
        </section>

        <section class="admin-card">
          <div class="admin-card-head"><div><h2>操作记录（最近 ${history.length} 条）</h2></div></div>
          <div class="table-scroll"><table class="audit">
            <thead><tr><th>时间</th><th>动作</th><th>版本</th><th>操作者</th><th>备注</th></tr></thead>
            <tbody>${auditRows}</tbody>
          </table></div>
        </section>
      </div>
    </main>
  </div>
</div>
<script type="module" src="/admin/assets/admin-editor.mjs"></script>
${isEnterprise
        ? '<script type="module" src="/admin/assets/admin-enterprise-client.mjs"></script>'
        : `<script type="module" src="/admin/assets/admin-request-diagnostics-client.mjs"></script>
<script type="module" src="/admin/assets/error-analysis-client.mjs"></script>
<script type="module" src="/admin/assets/customer-error-reports-client.mjs"></script>
<script type="module" src="/admin/assets/admin-balances-client.mjs"></script>
<script type="module" src="/admin/assets/admin-site-sources-client.mjs"></script>`}`, { basePath });
}

export function landingPage({ current = null, publicConfigPath = '/config', adminPath = '/admin', basePath = '' } = {}) {
    const summary = current
        ? `<li>revision：<code>${escapeHtml(current.config?.revision ?? 0)}</code></li>
           <li>模型数：<code>${escapeHtml(Array.isArray(current.config?.models) ? current.config.models.length : 0)}</code></li>
           <li>配置 updatedAt：<code>${escapeHtml(current.config?.updatedAt || '')}</code></li>
           <li>版本文件：<code>${escapeHtml(current.name)}</code></li>`
        : '<li>尚无现行版本，请先登录管理面板发布一个。</li>';
    return layout('模型配置服务', `
<div class="landing-card">
  <h1>Flow Canvas 模型能力 CONFIG 服务</h1>
  <section>
    <h2 style="margin-bottom:6px">客户端拉取地址</h2>
    <p class="muted" style="margin:0"><a href="${escapeHtml(publicConfigPath)}"><code>${escapeHtml(publicConfigPath)}</code></a>（公开只读，客户端定期自动同步）</p>
  </section>
  <section>
    <h2 style="margin-bottom:6px">当前版本</h2>
    <ul class="landing-list">${summary}</ul>
  </section>
  <section>
    <a href="${escapeHtml(adminPath)}"><button type="button" class="primary">进入管理面板</button></a>
  </section>
</div>`, { basePath });
}

export { SESSION_COOKIE };
