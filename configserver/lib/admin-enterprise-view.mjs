export const ENTERPRISE_STYLE = `
.enterprise-flow { padding:10px 14px; border-radius:8px; border:1px solid rgba(59,130,246,0.3); background:rgba(59,130,246,0.08); color:var(--text-primary); font-size:12.5px; margin-bottom:14px; }
.enterprise-meta { display:grid; grid-template-columns:repeat(auto-fit, minmax(190px, 1fr)); gap:10px; margin:12px 0 14px; }
.enterprise-kv { padding:10px 12px; border:1px solid var(--border-subtle); border-radius:8px; background:var(--bg-input); display:grid; gap:4px; }
.enterprise-kv span { font-size:11.5px; color:var(--text-muted); }
.enterprise-kv strong { font-size:13px; color:var(--text-primary); overflow-wrap:anywhere; }
`;

export function enterpriseSourceMarkup() {
    return `
<section class="admin-card" id="enterpriseSourceCard">
  <div class="admin-card-head">
    <div>
      <h2>企业站 Sub2API 同步</h2>
      <p class="admin-card-sub">直接从企业站 Sub2API 内部 PostgreSQL 只读快照函数拉取可用渠道与定价，无需上游 API Key。</p>
    </div>
  </div>
  <div class="enterprise-flow">模型接入流向：<strong>上游供应站 → 企业站 Sub2API 账号/分组 → 企业 CONFIG</strong>（不允许跳过企业站直接发布上游站点）。</div>
  <div class="enterprise-meta" id="enterpriseSourceMeta"></div>
  <div class="row" style="margin:12px 0;gap:12px">
    <button type="button" id="enterpriseSyncBtn" class="primary">从企业站同步到 CONFIG</button>
    <span id="enterpriseSyncStatus" role="status" class="muted"></span>
  </div>
  <div id="enterpriseUnmatchedBox" class="flash warn" hidden></div>
  <div class="table-scroll">
    <table>
      <thead><tr><th>模型 ID</th><th>类型</th><th>协议</th><th>本次同步</th><th>模板命中</th><th>默认调用</th></tr></thead>
      <tbody id="enterpriseSyncRows"><tr><td colspan="6" class="muted">正在读取同步状态…</td></tr></tbody>
    </table>
  </div>
</section>`;
}
