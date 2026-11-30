import { catalogGroups, catalogGroupKey, catalogModelCost, catalogModelPrices, catalogModelSource, catalogModelSummary, catalogSiteOptions, classifyModelSite, modelName, modelVisible } from './admin-catalog-model.mjs';
const BASE = globalThis.document?.documentElement?.dataset?.configBase || '';
const sprite = `${BASE}/admin/assets/flow-icons.svg`;
const icon = (name, modifier = '') => `<svg class="catalog-icon ${modifier}" viewBox="0 0 24 24" aria-hidden="true"><use href="${sprite}#icon-${name}"></use></svg>`;

export const CATALOG_STYLE = `
.catalog-actions, .catalog-local-actions { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
.catalog-actions { margin:0 0 14px; padding:10px 12px; background:var(--bg-elevated); border:1px solid var(--border-subtle); border-radius:10px; }
.catalog-mode { display:flex; align-items:center; gap:7px; color:var(--text-secondary); font-size:12px; }
.catalog-mode select { min-width:118px; }
.catalog-actions .spacer { flex:1; }
.icon-command { width:32px; height:32px; flex:0 0 32px; padding:0; display:inline-flex; align-items:center; justify-content:center; }
.catalog-actions button, .catalog-local-actions button { display:inline-flex; align-items:center; justify-content:center; gap:6px; border-radius:7px; min-height:32px; font-size:12.5px; }
.catalog-icon { width:16px; height:16px; flex:0 0 16px; fill:currentColor; }
.catalog-icon.icon-right { transform:rotate(90deg); }
.catalog-icon.icon-left { transform:rotate(-90deg); }
.catalog-icon.icon-down { transform:rotate(180deg); }
.catalog-icon.icon-mirror { transform:scaleX(-1); }

/* 双站视角切换栏 */
.station-scope-bar { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; padding:12px 14px; margin:0 0 14px; background:linear-gradient(180deg, rgba(27,34,48,0.8), rgba(21,26,37,0.9)); border:1px solid var(--border-subtle); border-radius:10px; }
.station-pills { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
.station-pill { display:inline-flex; align-items:center; gap:7px; padding:6px 12px; border-radius:999px; font-size:12.5px; font-weight:500; background:var(--bg-input); border:1px solid var(--border-subtle); color:var(--text-secondary); }
.station-pill:hover { color:var(--text-primary); border-color:var(--border-strong); }
.station-pill[aria-pressed=true] { background:rgba(59,130,246,0.18); border-color:rgba(59,130,246,0.5); color:#eff6ff; }
.station-pill.personal[aria-pressed=true] { background:rgba(16,185,129,0.16); border-color:rgba(16,185,129,0.5); color:#d1fae5; }
.station-pill.enterprise[aria-pressed=true] { background:rgba(139,92,246,0.18); border-color:rgba(139,92,246,0.5); color:#ede9fe; }
.pill-count { font-size:11px; padding:1px 6px; border-radius:999px; background:rgba(255,255,255,0.08); font-variant-numeric:tabular-nums; }
.station-host-wrap { display:flex; align-items:center; gap:8px; font-size:12px; color:var(--text-secondary); }
.station-host-wrap select { min-width:190px; max-width:280px; }

.is-operation .editor-grid { grid-template-columns:minmax(0,1fr); border-top:0; border-bottom:0; }
.is-operation .model-browser, .is-operation .model-details { display:none; }
.catalog-pane { min-width:0; padding:4px 0 6px; }
.catalog-filter { display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin:0 0 14px; }
.catalog-filter input[type=search] { flex:1 1 240px; width:100%; min-width:0; }
.catalog-filter select { flex:0 1 124px; }
.catalog-filter label { display:flex; align-items:center; gap:6px; font-size:12.5px; color:var(--text-secondary); cursor:pointer; }

/* 三栏工作区 */
.catalog-preview { display:grid; grid-template-columns:minmax(220px, .72fr) minmax(0, 1fr) minmax(0, 1fr); align-items:stretch; gap:14px; }
.catalog-column { min-width:0; background:var(--bg-input); border:1px solid var(--border-subtle); border-radius:10px; padding:12px; display:flex; flex-direction:column; gap:10px; }
.catalog-column-heading { display:flex; justify-content:space-between; gap:8px; align-items:center; flex-wrap:wrap; padding-bottom:8px; border-bottom:1px solid var(--border-subtle); }
.catalog-column-title { display:flex; align-items:center; gap:7px; min-width:0; }
.catalog-column-title h3 { margin:0; font-size:13px; color:var(--text-primary); font-weight:600; overflow-wrap:anywhere; }
.catalog-count { color:var(--text-muted); font-size:11.5px; background:rgba(255,255,255,0.06); padding:1px 7px; border-radius:999px; font-variant-numeric:tabular-nums; }
.catalog-column-actions { display:flex; gap:4px; align-items:center; flex-wrap:wrap; }
.catalog-column-actions button { width:28px; height:28px; min-height:28px; padding:0; display:inline-flex; align-items:center; justify-content:center; border-radius:6px; }
.catalog-column-actions #createGroupBtn { width:auto; padding:0 9px; font-size:12px; gap:4px; }
.catalog-column-footer { display:flex; gap:6px; align-items:center; flex-wrap:wrap; padding-top:8px; border-top:1px solid var(--border-subtle); }
.catalog-column-footer select { flex:1 1 130px; min-width:0; padding:6px 8px; font-size:12.5px; }
.catalog-column-footer label { display:flex; align-items:center; gap:5px; font-size:12px; color:var(--text-secondary); margin-left:auto; cursor:pointer; }
.catalog-groups, .catalog-models { min-width:0; display:flex; flex-direction:column; gap:8px; min-height:220px; max-height:660px; overflow:auto; padding-right:2px; scrollbar-width:thin; scrollbar-color:#3a4559 transparent; flex:1; }

/* 拖拽与投放态 */
.catalog-tile[draggable=true] { cursor:grab; }
.catalog-tile.is-dragging { opacity:.45; }
[data-drop-group].is-drop-target { outline:2px solid #10b981; outline-offset:-2px; background:rgba(16,185,129,0.08); }
[data-drop-group].is-drop-target[data-drop-position] { outline:0; background:transparent; }
[data-drop-position]::before { content:''; position:absolute; left:0; right:0; height:3px; background:#34d399; z-index:3; pointer-events:none; border-radius:2px; }
[data-drop-position=before]::before { top:-2px; }
[data-drop-position=after]::before { bottom:-2px; }

/* 卡片重构 */
.catalog-item { position:relative; min-width:0; flex-shrink:0; background:var(--bg-card); border:1px solid var(--border-subtle); border-radius:9px; padding:10px 11px 8px; transition:border-color .15s ease, background .15s ease; }
.catalog-item:hover { border-color:var(--border-strong); background:#181e2b; }
.catalog-item:has(.catalog-tile[aria-selected=true]) { border-color:rgba(59,130,246,0.55); background:#182032; box-shadow:0 0 0 1px rgba(59,130,246,0.18); }
.catalog-card-top { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px; min-height:22px; }
.catalog-card-badges { display:flex; align-items:center; gap:5px; flex-wrap:wrap; min-width:0; }
.catalog-site-badge { font-size:10.5px; padding:1px 7px; border-radius:999px; font-weight:500; border:1px solid transparent; }
.catalog-site-badge[data-tone=personal] { background:rgba(16,185,129,0.14); color:#6ee7b7; border-color:rgba(16,185,129,0.35); }
.catalog-site-badge[data-tone=enterprise] { background:rgba(139,92,246,0.16); color:#c4b5fd; border-color:rgba(139,92,246,0.4); }
.catalog-site-badge[data-tone=shared] { background:rgba(59,130,246,0.16); color:#93c5fd; border-color:rgba(59,130,246,0.4); }
.catalog-site-badge[data-tone=legacy] { background:rgba(148,163,184,0.1); color:#94a3b8; border-color:#334155; }
.catalog-site-badge[data-tone=neutral], .catalog-site-badge[data-tone=muted] { background:rgba(255,255,255,0.06); color:var(--text-secondary); border-color:var(--border-subtle); }

.catalog-tile { position:relative; display:flex; flex-shrink:0; gap:10px; align-items:center; width:100%; text-align:left; background:transparent; border:1px solid transparent; border-radius:7px; padding:2px; color:var(--text-primary); }
.catalog-group-tile { background:var(--bg-card); border:1px solid var(--border-subtle); border-radius:9px; padding:11px 12px; min-height:66px; }
.catalog-group-tile:hover { background:#181e2b; border-color:var(--border-strong); }
.catalog-group-tile[aria-selected=true] { background:#182032; border-color:rgba(59,130,246,0.55); box-shadow:0 0 0 1px rgba(59,130,246,0.18); }
.catalog-tile .tile-copy { min-width:0; flex:1; }
.catalog-call-control { display:inline-flex; gap:6px; align-items:center; font-size:11px; color:var(--text-secondary); flex-shrink:0; }
.catalog-call-switch { position:relative; width:32px; height:18px; min-height:18px; border:1px solid #4c576c; border-radius:9px; padding:0; background:#2b3242; }
.catalog-call-switch::after { content:''; position:absolute; width:12px; height:12px; left:2px; top:2px; border-radius:50%; background:#cfd7e6; transition:left .15s ease; }
.catalog-call-switch[aria-checked=true] { background:#10b981; border-color:#34d399; }
.catalog-call-switch[aria-checked=true]::after { left:16px; background:#ffffff; }
.catalog-call-switch:focus-visible { outline:2px solid #93c5fd; outline-offset:2px; }

.catalog-tile strong, .catalog-tile small { display:block; overflow-wrap:anywhere; white-space:normal; }
.catalog-tile strong { font-size:13.5px; font-weight:600; line-height:1.4; color:var(--text-primary); }
.catalog-tile small { color:var(--text-secondary); font-size:11.5px; line-height:1.5; margin-top:3px; }
.catalog-tile[data-hidden=true] { opacity:.55; }
.catalog-tile .tile-status { display:inline-block; font-size:10.5px; padding:1px 6px; border-radius:999px; background:rgba(16,185,129,0.12); color:#6ee7b7; border:1px solid rgba(16,185,129,0.28); }
.catalog-tile .tile-status.warning { background:rgba(245,158,11,0.14); color:#fcd34d; border-color:rgba(245,158,11,0.35); }
.catalog-tile[data-disabled=true] .tile-status { background:rgba(148,163,184,0.12); color:#94a3b8; border-color:#334155; }

.catalog-meta-box { margin-top:7px; padding-top:7px; border-top:1px dashed rgba(46,56,77,0.8); display:grid; gap:2px; }
.catalog-price { display:block; color:#e5cf8e; font-size:11.5px; line-height:1.45; font-variant-numeric:tabular-nums; white-space:normal; overflow-wrap:anywhere; }
.catalog-price.is-retired-empty { display:none; }
.catalog-price[data-site="ai.ravenhash.org"] { color:#86efac; }
.catalog-cost { display:block; color:#93c5fd; font-size:11px; line-height:1.45; white-space:normal; overflow-wrap:anywhere; font-variant-numeric:tabular-nums; }
.catalog-cost[data-status="historical"] { color:#d6b88e; }
.catalog-cost[data-status="unknown"] { color:var(--text-muted); }
.catalog-source { display:block; color:var(--text-muted); font-size:11px; line-height:1.45; white-space:normal; overflow-wrap:anywhere; }

.catalog-model-actions { display:flex; justify-content:flex-end; gap:5px; padding:6px 0 0; margin-top:6px; border-top:1px solid rgba(35,43,59,0.7); }
.catalog-model-actions button { width:28px; height:26px; min-height:26px; padding:0; display:inline-flex; align-items:center; justify-content:center; border-radius:6px; background:var(--bg-input); }
.catalog-empty { grid-column:1/-1; padding:34px 12px; text-align:center; color:var(--text-muted); font-size:13px; }
.catalog-selection { font-size:12px; color:var(--text-secondary); overflow-wrap:anywhere; margin:10px 0 0; padding:8px 10px; background:var(--bg-input); border-radius:7px; border:1px solid var(--border-subtle); }

.catalog-dialog { width:min(460px,calc(100vw - 32px)); background:var(--bg-card); color:var(--text-primary); border:1px solid var(--border-strong); border-radius:12px; padding:22px; box-shadow:0 20px 50px rgba(0,0,0,0.5); }
.catalog-dialog::backdrop { background:rgba(0,0,0,0.65); }
.catalog-dialog h3 { font-size:16px; margin:0 0 16px; }
.catalog-dialog fieldset { border:0; padding:0; margin:0; min-width:0; }
.catalog-dialog .field { margin-bottom:14px; }
.catalog-dialog .dialog-actions { display:flex; gap:8px; justify-content:flex-end; margin-top:20px; }
.catalog-dialog .dialog-error { color:#fca5a5; white-space:pre-wrap; font-size:12px; }
.catalog-dialog p { font-size:13px; line-height:1.6; }

@media(max-width:1100px) {
  .catalog-preview { grid-template-columns:minmax(180px,.65fr) minmax(0,1fr); }
  .catalog-unassigned-column { grid-column:1/-1; }
  #catalogUngrouped { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-content:start; }
}
@media(max-width:640px) {
  .catalog-preview { grid-template-columns:minmax(0,1fr); }
  .catalog-unassigned-column { grid-column:auto; }
  #catalogUngrouped { display:flex; }
  .catalog-groups { max-height:280px; }
  .catalog-models { max-height:360px; }
  .catalog-actions .spacer { display:none; }
}
`;

export function catalogActionsMarkup() {
    return `<div id="catalogActions" class="catalog-actions" hidden>
      <button type="button" id="addModelBtn" class="primary">${icon('plus')}新增模型</button>
      <button type="button" id="copyModelBtn" class="icon-command" title="复制模型" aria-label="复制模型">${icon('copy')}</button>
      <button type="button" id="deleteModelBtn" class="icon-command" title="删除模型" aria-label="删除模型">${icon('trash')}</button>
      <span class="spacer"></span>
      <label class="catalog-mode"><span>目录来源</span><select id="catalogMode"><option value="remote">远程目录</option><option value="fallback">兼容目录</option></select></label>
      <button type="button" id="undoCatalogBtn" class="icon-command" title="撤销" aria-label="撤销">${icon('history')}</button>
      <button type="button" id="redoCatalogBtn" class="icon-command" title="重做" aria-label="重做">${icon('history', 'icon-mirror')}</button>
      <button type="button" id="clearCatalogBtn" class="danger">${icon('trash')}清空目录</button>
    </div>`;
}

export function catalogPaneMarkup() {
    return `<section id="catalogPane" class="catalog-pane" hidden aria-label="模型目录操作">
      <div class="station-scope-bar" id="stationScopeBar">
        <div class="station-pills" role="group" aria-label="站点视角筛选">
          <button type="button" class="station-pill" data-site-scope="all" aria-pressed="true">全部站点 <span id="siteCountAll" class="pill-count">0</span></button>
          <button type="button" class="station-pill personal" data-site-scope="personal" aria-pressed="false">个人站（个人画布） <span id="siteCountPersonal" class="pill-count">0</span></button>
          <button type="button" class="station-pill enterprise" data-site-scope="enterprise" aria-pressed="false">企业站（企业画布） <span id="siteCountEnterprise" class="pill-count">0</span></button>
        </div>
        <label class="station-host-wrap"><span>精确主机</span>
          <select id="catalogHostFilter" aria-label="按站点主机筛选"><option value="">全部主机</option></select>
        </label>
      </div>
      <div class="catalog-filter">
        <input id="catalogSearch" type="search" placeholder="搜索模型名称、modelId 或域名" aria-label="搜索模型或 API">
        <select id="catalogKind" aria-label="目录类型"><option value="video">视频模型</option><option value="image">图片模型</option><option value="text">文字模型</option><option value="">全部类型</option></select>
        <label><input id="catalogShowHidden" type="checkbox">显示隐藏项</label>
        <label id="catalogShowLegacyLabel"><input id="catalogShowLegacy" type="checkbox">未纳入目录</label>
      </div>
      <div class="catalog-preview">
        <section class="catalog-column">
          <div class="catalog-column-heading">
            <div class="catalog-column-title"><h3>渠道分组</h3><span id="catalogGroupCount" class="catalog-count">0</span></div>
            <div class="catalog-column-actions">
              <button type="button" id="createGroupBtn">${icon('folder-add')}新增</button>
              <button type="button" id="renameGroupBtn" title="修改分组名" aria-label="修改分组名">${icon('tag')}</button>
              <button type="button" id="deleteGroupBtn" title="删除分组" aria-label="删除分组">${icon('trash')}</button>
              <button type="button" id="moveGroupUpBtn" title="分组上移" aria-label="分组上移">${icon('arrow-up')}</button>
              <button type="button" id="moveGroupDownBtn" title="分组下移" aria-label="分组下移">${icon('arrow-up', 'icon-down')}</button>
            </div>
          </div>
          <div id="catalogGroups" class="catalog-groups" role="listbox" aria-label="渠道分组"></div>
        </section>
        <section class="catalog-column">
          <div class="catalog-column-heading">
            <div class="catalog-column-title"><h3 id="catalogModelsTitle">组内模型</h3><span id="catalogMemberCount" class="catalog-count">0</span></div>
            <div class="catalog-column-actions">
              <button type="button" id="moveModelUpBtn" title="模型上移" aria-label="模型上移">${icon('arrow-up')}</button>
              <button type="button" id="moveModelDownBtn" title="模型下移" aria-label="模型下移">${icon('arrow-up', 'icon-down')}</button>
            </div>
          </div>
          <div id="catalogModels" class="catalog-models" role="listbox" aria-label="组内模型"></div>
          <div class="catalog-column-footer">
            <select id="catalogMoveGroup" aria-label="模型所属分组"></select>
            <label><input id="catalogVisible" type="checkbox">显示模型</label>
          </div>
        </section>
        <section class="catalog-column catalog-unassigned-column">
          <div class="catalog-column-heading">
            <div class="catalog-column-title"><h3>未分组模型</h3><span id="catalogUngroupedCount" class="catalog-count">0</span></div>
          </div>
          <div id="catalogUngrouped" class="catalog-models" role="listbox" aria-label="未分组模型"></div>
        </section>
      </div>
      <div id="catalogSelection" class="catalog-selection"></div>
    </section>`;
}

export function catalogDialogMarkup() {
    return `<dialog id="catalogDialog" class="catalog-dialog" aria-labelledby="catalogDialogTitle">
      <h3 id="catalogDialogTitle"></h3><p id="catalogDialogMessage" hidden></p>
      <fieldset id="catalogDialogFields" disabled>
        <label class="field" data-dialog-row="label"><span id="catalogDialogLabelTitle">显示名称</span><input id="catalogDialogLabel" type="text" maxlength="100" autocomplete="off"></label>
        <label class="field" data-dialog-row="kind"><span>模型类型</span><select id="catalogDialogKind"><option value="video">视频</option><option value="image">图片</option><option value="text">文字</option></select></label>
        <label class="field" data-dialog-row="model"><span>模型 ID</span><input id="catalogDialogModel" type="text" maxlength="200" autocomplete="off" spellcheck="false"></label>
        <label class="field" data-dialog-row="hosts"><span>API 主机名</span><textarea id="catalogDialogHosts" rows="2" placeholder="ai.ravenhash.org&#10;vids.ravenhash.org" spellcheck="false"></textarea></label>
      </fieldset>
      <p id="catalogDialogError" class="dialog-error" role="alert" hidden></p>
      <div class="dialog-actions"><button id="catalogDialogCancel" type="button">取消</button><button id="catalogDialogConfirm" type="button" class="primary">确定</button></div>
    </dialog>`;
}

export function appendCatalogSource(document, parent, entry, sources) {
    const source = catalogModelSource(entry, sources);
    for (const key of ['name', 'url']) {
        const line = document.createElement('span');
        line.className = `catalog-source catalog-source-${key}`;
        line.textContent = source[key];
        parent.append(line);
    }
}

export function appendCatalogPrices(document, parent, entry, prices, costs) {
    for (const record of catalogModelPrices(entry, prices)) {
        const line = document.createElement('span');
        line.className = 'catalog-price';
        line.dataset.site = record.host;
        line.textContent = record.text;
        line.title = record.title;
        if (record.host === 'art.ravenhash.org' && /未接入|待绑定|待核对/.test(record.text)) {
            line.classList.add('is-retired-empty');
        }
        parent.append(line);
    }
    const cost = catalogModelCost(entry, costs);
    const line = document.createElement('span');
    line.className = 'catalog-cost';
    line.dataset.status = cost.status;
    line.textContent = cost.text;
    line.title = cost.title;
    parent.append(line);
}

function tile(document, entry, { label, detail, selected, arrow = false, hidden = false, disabled = false, status = '', warning = false, onClick, onToggle, sources, prices, costs, siteRole }) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = entry ? 'catalog-tile' : 'catalog-tile catalog-group-tile';
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', String(selected));
    button.dataset.hidden = String(hidden);
    button.dataset.disabled = String(disabled);
    if (entry) button.dataset.catalogModelId = entry.id;
    const text = document.createElement('span');
    text.className = 'tile-copy';
    const title = document.createElement('strong');
    title.textContent = label;
    const small = document.createElement('small');
    small.textContent = detail;
    text.append(title, small);
    if (!entry && status) {
        const badge = document.createElement('span');
        badge.className = `tile-status${warning ? ' warning' : ''}`;
        badge.textContent = status;
        text.append(badge);
    }
    if (entry) {
        const metaBox = document.createElement('span');
        metaBox.className = 'catalog-meta-box';
        appendCatalogPrices(document, metaBox, entry, prices, costs);
        appendCatalogSource(document, metaBox, entry, sources);
        text.append(metaBox);
    }
    button.append(text);
    if (arrow) {
        const arrowIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        arrowIcon.setAttribute('class', 'catalog-icon icon-right');
        arrowIcon.setAttribute('viewBox', '0 0 24 24');
        arrowIcon.setAttribute('aria-hidden', 'true');
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', `${sprite}#icon-arrow-up`);
        arrowIcon.append(use);
        button.append(arrowIcon);
    }
    button.addEventListener('click', onClick);
    if (entry) {
        const wrapper = document.createElement('div');
        wrapper.className = 'catalog-item';

        const header = document.createElement('div');
        header.className = 'catalog-card-top';
        const badges = document.createElement('div');
        badges.className = 'catalog-card-badges';
        if (siteRole) {
            const roleBadge = document.createElement('span');
            roleBadge.className = 'catalog-site-badge';
            roleBadge.dataset.tone = siteRole.tone;
            roleBadge.textContent = siteRole.label;
            if (siteRole.hosts.length) roleBadge.title = siteRole.hosts.join(', ');
            badges.append(roleBadge);
        }
        if (status) {
            const statusBadge = document.createElement('span');
            statusBadge.className = `tile-status${warning ? ' warning' : ''}`;
            statusBadge.textContent = status;
            badges.append(statusBadge);
        }
        header.append(badges);

        if (entry.catalog && onToggle) {
            const control = document.createElement('span');
            control.className = 'catalog-call-control';
            const switchLabel = document.createElement('span');
            switchLabel.textContent = '允许调用';
            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'catalog-call-switch';
            toggle.dataset.callModelId = entry.id;
            toggle.setAttribute('role', 'switch');
            toggle.setAttribute('aria-checked', String(!disabled));
            toggle.setAttribute('aria-label', `${modelName(entry)}允许调用`);
            toggle.title = disabled ? '启用调用' : '停用调用';
            toggle.addEventListener('click', () => onToggle(entry.id, disabled));
            control.append(switchLabel, toggle);
            header.append(control);
        }

        wrapper.append(header, button);
        return wrapper;
    }
    return button;
}

const dragType = 'application/x-flow-catalog-model';
const groupDragType = 'application/x-flow-catalog-group';
function clearDropTargets(document) {
    document.querySelectorAll('.is-drop-target').forEach(element => {
        element.classList.remove('is-drop-target');
        delete element.dataset.dropPosition;
    });
}
function draggableCard(element, type, id) {
    element.draggable = true;
    element.addEventListener('dragstart', event => {
        event.dataTransfer.setData(type, id);
        event.dataTransfer.effectAllowed = 'move';
        element.classList.add('is-dragging');
    });
    element.addEventListener('dragend', () => {
        element.classList.remove('is-dragging');
        clearDropTargets(element.ownerDocument);
    });
}
function dropTarget(element, { groupKey, onMove, targetId = '', onGroupMove }) {
    element.dataset.dropGroup = groupKey;
    const isGroupDrag = event => event.dataTransfer?.types.includes(groupDragType);
    const position = event => event.clientY < element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2 ? 'before' : 'after';
    element.ondragover = event => {
        if (isGroupDrag(event) ? !onGroupMove : !event.dataTransfer?.types.includes(dragType)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        clearDropTargets(element.ownerDocument);
        element.classList.add('is-drop-target');
        if (targetId || isGroupDrag(event)) element.dataset.dropPosition = position(event);
        const scroller = element.closest('.catalog-models,.catalog-groups');
        if (scroller) {
            const bounds = scroller.getBoundingClientRect();
            if (event.clientY < bounds.top + 30) scroller.scrollTop -= 14;
            else if (event.clientY > bounds.bottom - 30) scroller.scrollTop += 14;
        }
    };
    element.ondragleave = event => {
        if (!element.contains(event.relatedTarget)) {
            element.classList.remove('is-drop-target');
            delete element.dataset.dropPosition;
        }
    };
    element.ondrop = event => {
        clearDropTargets(element.ownerDocument);
        const group = event.dataTransfer?.getData(groupDragType);
        if (group && onGroupMove) {
            event.preventDefault();
            event.stopPropagation();
            onGroupMove(group, groupKey, position(event));
            return;
        }
        const id = event.dataTransfer?.getData(dragType);
        if (!id) return;
        event.preventDefault();
        event.stopPropagation();
        onMove?.(id, groupKey, targetId, position(event));
    };
}

export function renderCatalog(document, config, selectedId, onSelect, sources, prices, costs, onToggle, workspace = {}) {
    document.getElementById('catalogMode').value = config.catalogMode === 'remote' ? 'remote' : 'fallback';
    let defaultModel = document.getElementById('catalogDefaultVideoModel');
    if (!defaultModel) {
        const label = document.createElement('label');
        label.className = 'catalog-mode';
        label.style.flexWrap = 'wrap';
        const title = document.createElement('span');
        title.textContent = '默认视频';
        defaultModel = document.createElement('select');
        defaultModel.id = 'catalogDefaultVideoModel';
        defaultModel.setAttribute('aria-label', '默认视频模型');
        defaultModel.style.width = '210px';
        defaultModel.style.maxWidth = '100%';
        label.append(title, defaultModel);
        const spacer = document.getElementById('catalogActions').querySelector('.spacer');
        document.getElementById('catalogActions').insertBefore(label, spacer ? spacer.nextSibling : null);
    }
    defaultModel.replaceChildren();
    const addDefault = (value, label) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        defaultModel.append(option);
    };
    addDefault('', '未指定');
    for (const entry of config.models.filter(entry => entry.kind === 'video' && entry.catalog && modelVisible(entry)
        && (!Array.isArray(config.catalogGroups) || entry.presentation?.routeGroup))) {
        addDefault(entry.id, `${entry.presentation?.routeGroupLabel ? `${entry.presentation.routeGroupLabel} / ` : ''}${modelName(entry)}`);
    }
    defaultModel.value = config.defaultModels?.video || '';
    defaultModel.onchange = event => workspace.onDefaultChange?.(event.target.value);

    // 双站视角统计与精确主机筛选器
    const siteScope = workspace.siteScope || 'all';
    const siteRoles = workspace.siteRoles || null;
    const siteStats = catalogSiteOptions(config, siteRoles);
    const countAllEl = document.getElementById('siteCountAll');
    const countPersonalEl = document.getElementById('siteCountPersonal');
    const countEnterpriseEl = document.getElementById('siteCountEnterprise');
    if (countAllEl) countAllEl.textContent = siteStats.all;
    if (countPersonalEl) countPersonalEl.textContent = siteStats.personal;
    if (countEnterpriseEl) countEnterpriseEl.textContent = siteStats.enterprise;
    for (const pill of document.querySelectorAll('[data-site-scope]')) {
        pill.setAttribute('aria-pressed', String(pill.dataset.siteScope === siteScope));
    }
    const hostSelect = document.getElementById('catalogHostFilter');
    if (hostSelect) {
        hostSelect.replaceChildren();
        const optAll = document.createElement('option');
        optAll.value = '';
        optAll.textContent = '全部主机';
        hostSelect.append(optAll);
        for (const item of siteStats.hosts) {
            const opt = document.createElement('option');
            opt.value = `host:${item.host}`;
            opt.textContent = `${item.label} (${item.count})`;
            hostSelect.append(opt);
        }
        hostSelect.value = siteScope.startsWith('host:') ? siteScope : '';
    }

    const selected = config.models.find(entry => entry.id === selectedId);
    document.getElementById('catalogShowLegacyLabel').hidden = config.catalogMode !== 'remote';
    const groups = catalogGroups(config, { kind: document.getElementById('catalogKind').value,
        query: document.getElementById('catalogSearch').value, includeHidden: document.getElementById('catalogShowHidden').checked,
        includeDisabled: true, includeEmpty: true, includeUnassigned: true,
        includeLegacy: config.catalogMode !== 'remote' || document.getElementById('catalogShowLegacy').checked,
        siteScope, siteRoles });
    const groupList = document.getElementById('catalogGroups');
    const groupColumn = groupList.closest('.catalog-column');
    groupColumn.style.alignSelf = 'stretch';
    dropTarget(groupColumn, { groupKey: 'new', onMove: id => workspace.onCreateGroup?.(id) });
    const modelList = document.getElementById('catalogModels');
    const ungroupedList = document.getElementById('catalogUngrouped');
    const scroll = [groupList.scrollTop, modelList.scrollTop, ungroupedList.scrollTop];
    groupList.replaceChildren();
    modelList.replaceChildren();
    ungroupedList.replaceChildren();
    const namedGroups = groups.filter(group => group.id);
    const selectedGroup = namedGroups.find(group => group.key === workspace.groupKey)
        || namedGroups.find(group => group.entries.some(entry => entry.id === selectedId)) || namedGroups[0];
    const renderEntry = entry => {
        const siteRole = classifyModelSite(entry, config, siteRoles);
        const wrapper = tile(document, entry, { label: modelName(entry),
            detail: [entry.catalog?.model, entry.presentation?.description ?? catalogModelSummary(entry)]
                .filter(Boolean).join(' · ') || entry.id,
            hidden: !!entry.presentation?.routeGroup && entry.presentation?.visible === false, disabled: entry.catalog?.enabled === false, selected: selectedId === entry.id,
            status: entry.catalog?.enabled === false ? '已停用' : !entry.presentation?.routeGroup ? '未加入画布' : entry.presentation?.visible === false ? '已隐藏'
                : !entry.catalog ? '待补全模型 ID 与 API 主机' : selectedId === entry.id ? '当前' : '',
            warning: !entry.catalog, onClick: () => onSelect(entry.id), onToggle, sources, prices, costs, siteRole });
        const button = wrapper.querySelector('.catalog-tile');
        draggableCard(button, dragType, entry.id);
        if (entry.presentation?.routeGroup) dropTarget(wrapper, { groupKey: catalogGroupKey(entry), onMove: workspace.onMove, targetId: entry.id });
        const actions = document.createElement('div');
        actions.className = 'catalog-model-actions';
        for (const [action, title, symbol, callback, disabled] of [
            ['edit', '编辑模型参数', 'tag', () => workspace.onEdit?.(entry.id), false],
            ['group', '独立成组', 'folder-add', () => workspace.onCreateGroup?.(entry.id), false],
            ['move', entry.presentation?.routeGroup ? '移出分组' : '加入选中分组', 'arrow-up',
                () => workspace.onMove?.(entry.id, entry.presentation?.routeGroup ? '' : selectedGroup?.key),
                !entry.presentation?.routeGroup && (!selectedGroup || selectedGroup.kind !== entry.kind)]
        ]) {
            const actionButton = document.createElement('button');
            actionButton.type = 'button';
            actionButton.title = title;
            actionButton.setAttribute('aria-label', `${modelName(entry)}${title}`);
            actionButton.dataset.modelAction = action;
            actionButton.dataset.actionModelId = entry.id;
            actionButton.innerHTML = icon(symbol, action === 'move' ? (entry.presentation?.routeGroup ? 'icon-right' : 'icon-left') : '');
            actionButton.disabled = disabled;
            actionButton.addEventListener('click', callback);
            actions.append(actionButton);
        }
        wrapper.append(actions);
        return wrapper;
    };
    for (const group of namedGroups) {
        const current = group.entries.find(entry => entry.id === selectedId && modelVisible(entry))
            || group.entries.find(modelVisible) || group.entries[0];
        const button = tile(document, null, { label: group.label,
            detail: group.disabled ? '分组停用' : current ? `当前使用：${modelName(current)}` : '空分组',
            status: !group.disabled && group.disabledCount ? `部分停用（${group.disabledCount}/${group.totalCount}）` : '',
            warning: !group.disabled && group.disabledCount > 0, disabled: group.disabled,
            selected: selectedGroup?.key === group.key, arrow: true,
            hidden: group.entries.length > 0 && group.entries.every(entry => entry.presentation?.visible === false),
            onClick: () => workspace.onSelectGroup?.(group.key) });
        button.dataset.catalogGroup = group.key;
        draggableCard(button, groupDragType, group.key);
        dropTarget(button, { groupKey: group.key, onMove: workspace.onMove, onGroupMove: workspace.onGroupMove });
        groupList.append(button);
    }
    if (selectedGroup) selectedGroup.entries.forEach(entry => modelList.append(renderEntry(entry)));
    const ungrouped = groups.filter(group => !group.id).flatMap(group => group.entries);
    ungrouped.forEach(entry => ungroupedList.append(renderEntry(entry)));
    modelList.ondragover = modelList.ondrop = modelList.ondragleave = null;
    delete modelList.dataset.dropGroup;
    if (selectedGroup) dropTarget(modelList, { groupKey: selectedGroup.key, onMove: workspace.onMove });
    dropTarget(ungroupedList, { groupKey: '', onMove: workspace.onMove });
    for (const [list, message] of [[groupList, '当前筛选下暂无分组'], [modelList, selectedGroup ? '该分组内暂无模型' : '未选择分组'], [ungroupedList, '当前筛选下暂无未分组模型']]) {
        if (list.children.length) continue;
        const empty = document.createElement('p');
        empty.className = 'catalog-empty';
        empty.textContent = message;
        list.append(empty);
    }
    document.getElementById('catalogModelsTitle').textContent = selectedGroup?.label || '组内模型';
    document.getElementById('catalogGroupCount').textContent = namedGroups.length;
    document.getElementById('catalogMemberCount').textContent = selectedGroup?.entries.length || 0;
    document.getElementById('catalogUngroupedCount').textContent = ungrouped.length;
    groupList.scrollTop = scroll[0];
    modelList.scrollTop = scroll[1];
    ungroupedList.scrollTop = scroll[2];
    const move = document.getElementById('catalogMoveGroup');
    move.replaceChildren();
    const addOption = (value, label) => { const option = document.createElement('option'); option.value = value; option.textContent = label; move.append(option); };
    addOption('', '移至未分组');
    catalogGroups(config, { kind: selected?.kind || '', includeEmpty: true }).filter(group => group.id).forEach(group => addOption(group.key, group.label));
    move.value = selected?.presentation?.routeGroup ? catalogGroupKey(selected) : '';
    move.disabled = !selected;
    const controls = ['copyModelBtn', 'deleteModelBtn', 'catalogVisible'];
    controls.forEach(id => { document.getElementById(id).disabled = !selected; });
    document.getElementById('catalogVisible').disabled = !selected || (selected.kind === 'video' && !selected.presentation?.routeGroup);
    ['renameGroupBtn', 'deleteGroupBtn', 'moveGroupUpBtn', 'moveGroupDownBtn'].forEach(id => {
        document.getElementById(id).disabled = !selectedGroup;
    });
    ['moveModelUpBtn', 'moveModelDownBtn'].forEach(id => { document.getElementById(id).disabled = !selected?.presentation?.routeGroup; });
    document.getElementById('catalogVisible').checked = !!selected && selected.presentation?.visible !== false;
    document.getElementById('clearCatalogBtn').disabled = !config.models.length && !config.catalogGroups?.length;
    document.getElementById('catalogSelection').textContent = selected
        ? `当前选中：${modelName(selected)} · 绑定主机：${selected.catalog?.hosts?.join(' / ') || '未纳入托管目录'}` : '未选中模型';
}
