export const SITE_SOURCES_STYLE = `
.site-source-form { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:12px; align-items:end; margin-bottom:14px; }
.site-source-form label { display:flex; flex-direction:column; gap:6px; font-size:12px; color:var(--text-secondary); }
.site-source-form input, .site-source-form select { width:100%; min-width:0; }
.site-source-actions { display:flex; gap:10px; flex-wrap:wrap; align-items:center; margin-bottom:14px; }
.site-probe-panel { border:1px solid var(--border-strong); border-radius:10px; padding:14px; margin:14px 0; background:var(--bg-input); }
.site-probe-list { max-height:300px; overflow:auto; margin:10px 0 0; border-top:1px solid var(--border-subtle); }
.site-probe-row { display:flex; gap:10px; align-items:center; padding:8px 6px; border-bottom:1px solid rgba(35, 43, 59, 0.7); font-size:12.5px; flex-wrap:wrap; }
.site-probe-row label { display:flex; gap:8px; align-items:center; cursor:pointer; }
.site-probe-meta { color:var(--text-muted); font-size:11.5px; }
`;

export function siteSourcesMarkup() {
    return `<section id="siteSourcesSection" class="admin-card" aria-labelledby="siteSourcesTitle">
      <div class="balance-toolbar"><h2 id="siteSourcesTitle">站点源接入（New API / Sub2API 探针）</h2>
        <span id="siteSourcesState" class="muted" role="status">读取中</span>
      </div>
      <p class="admin-card-sub" style="margin:0 0 14px">支持接入个人站或企业画布站：输入站点地址与可选 API Key 执行只读探针，自动识别模型与协议后一键同步发布到 CONFIG。探测用 API Key 仅保存在服务端私有目录，绝不写入公开 <code>/config</code>。</p>
      <form id="siteSourceForm" class="site-source-form">
        <input type="hidden" name="id">
        <label>站点名称 <input name="name" type="text" maxlength="80" placeholder="例：企业 Sub2API 视频站"></label>
        <label>站点地址（URL 或域名） <input name="baseUrl" type="text" required maxlength="300" placeholder="https://example.com" autocomplete="off"></label>
        <label>站点类型 <select name="adapterType"><option value="auto">自动探测</option><option value="newapi">New API</option><option value="sub2api">Sub2API</option><option value="openai-compat">OpenAI 兼容</option></select></label>
        <label>站点角色 <select name="role"><option value="enterprise">企业站（企业画布）</option><option value="personal">个人站（个人画布）</option><option value="third-party">上游供应站</option></select></label>
        <label>探测用 API Key（可选） <input name="apiKey" type="password" autocomplete="new-password" placeholder="留空则使用已保存 Key 或公开定价"></label>
      </form>
      <div class="site-source-actions">
        <button type="button" id="siteSaveBtn">保存站点</button>
        <button type="button" id="siteProbeBtn" class="primary">打探针预览</button>
        <button type="button" id="siteResetBtn">清空表单</button>
        <span id="siteSourceStatus" class="muted" role="status" aria-live="polite"></span>
      </div>
      <div id="siteProbePanel" class="site-probe-panel" hidden>
        <div class="row" style="justify-content:space-between">
          <strong id="siteProbeTitle">探测结果</strong>
          <div class="row">
            <label style="font-size:12px"><input type="checkbox" id="siteEnableUnmatched"> 允许启用未匹配模板的图/视频模型</label>
            <button type="button" id="siteSelectAllBtn">全选</button>
            <button type="button" id="siteSyncBtn" class="primary">同步并发布到 CONFIG</button>
          </div>
        </div>
        <div id="siteProbeWarnings" class="muted" style="font-size:12px;margin-top:6px"></div>
        <div id="siteProbeList" class="site-probe-list"></div>
      </div>
      <div class="table-scroll"><table><thead><tr>
        <th>名称</th><th>角色</th><th>主机</th><th>类型 / 协议</th><th>探测 Key</th><th>模型数</th><th>上次同步</th><th>操作</th>
      </tr></thead><tbody id="siteSourceRows"><tr><td colspan="8" class="muted">读取中</td></tr></tbody></table></div>
    </section>`;
}
