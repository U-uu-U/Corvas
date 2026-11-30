import { DISPLAY_FIELDS, DISPLAY_ORDER_FIELDS, REFERENCE_KINDS, DURATION_PRESERVED } from './admin-editor-model.mjs';
import { CATALOG_STYLE, catalogActionsMarkup, catalogPaneMarkup, catalogDialogMarkup } from './admin-catalog-view.mjs';

export const EDITOR_STYLE = `
[hidden] { display: none !important; }
input, select, textarea, button { letter-spacing: 0; }
button:disabled { cursor: default; opacity: .45; }
:focus-visible { outline: 2px solid #60a5fa; outline-offset: 2px; }
.editor-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 14px; flex-wrap: wrap; }
.editor-tabs { display: inline-flex; gap: 4px; background: var(--bg-input); border: 1px solid var(--border-subtle); border-radius: 9px; padding: 3px; }
.editor-tabs button { background: transparent; border-color: transparent; border-radius: 6px; padding: 6px 14px; font-size: 13px; color: var(--text-secondary); }
.editor-tabs button:hover:not(:disabled) { color: var(--text-primary); background: rgba(255,255,255,0.04); }
.editor-tabs [aria-selected=true] { background: rgba(59,130,246,0.2); color: #eff6ff; border-color: rgba(59,130,246,0.45); }
.editor-grid { display: grid; grid-template-columns: 290px minmax(0, 1fr); border-top: 1px solid var(--border-subtle); border-bottom: 1px solid var(--border-subtle); }
.model-browser { padding: 16px 16px 16px 0; border-right: 1px solid var(--border-subtle); min-width: 0; }
.model-filter { display: grid; grid-template-columns: minmax(0, 1fr) 92px; gap: 8px; align-items: center; }
.model-filter input { grid-column: 1 / -1; width: 100%; min-width: 0; }
.model-list { max-height: 700px; overflow: auto; margin-top: 12px; scrollbar-width: thin; scrollbar-color: #3a4559 transparent; display: flex; flex-direction: column; gap: 6px; }
.model-entry { display: block; width: 100%; text-align: left; border: 1px solid transparent; border-left: 3px solid transparent; border-radius: 7px; background: var(--bg-input); padding: 10px 11px; }
.model-entry strong, .model-entry small { display: block; white-space: normal; overflow-wrap: anywhere; }
.model-entry strong { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.model-entry small { color: var(--text-secondary); font-size: 11px; margin-top: 3px; }
.model-entry:hover { background: #181e2b; border-color: var(--border-subtle); }
.model-entry[aria-selected=true] { background: #182032; border-color: rgba(59,130,246,0.4); border-left-color: #3b82f6; }
.model-details { padding: 18px 0 20px 24px; min-width: 0; }
.model-heading { display: flex; gap: 12px; justify-content: space-between; align-items: center; margin-bottom: 18px; padding-bottom: 12px; border-bottom: 1px solid var(--border-subtle); }
.model-heading output { overflow-wrap: anywhere; min-width: 0; color: var(--text-secondary); font-size: 12.5px; }
.model-heading button { flex-shrink: 0; font-size: 12px; }
#modelFields { border: 0; padding: 0; margin: 0; min-width: 0; }
.field-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 18px; }
.field { display: flex; flex-direction: column; gap: 6px; min-width: 0; color: var(--text-secondary); font-size: 12px; }
.field.full { grid-column: 1 / -1; }
.field-heading { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.field input, .field select, .field textarea { width: 100%; min-width: 0; border-radius: 7px; font: 13px/1.5 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
.field textarea { min-height: 82px; resize: vertical; }
.form-section { border: 0; border-top: 1px solid var(--border-subtle); padding: 18px 0 0; margin: 20px 0 0; }
.form-section h3 { font-size: 13.5px; font-weight: 600; color: var(--text-primary); margin: 0 0 14px; }
.price-meta { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; font-size: 11.5px; color: var(--text-muted); }
.reference-block + .reference-block { margin-top: 16px; padding-top: 16px; border-top: 1px dashed var(--border-subtle); }
.publish-bar { padding: 14px 18px; margin: 16px -20px -18px; display: flex; gap: 12px; flex-wrap: wrap; align-items: center; background: rgba(16, 20, 29, 0.94); backdrop-filter: blur(8px); border-top: 1px solid var(--border-subtle); border-radius: 0 0 12px 12px; position: sticky; bottom: 0; z-index: 12; }
.publish-bar input[type=text] { flex: 1 1 220px; min-width: 0; }
#editorState { font-size: 12.5px; color: #6ee7b7; font-weight: 500; }
#editorState[data-error=true] { color: #fca5a5; }
.table-scroll { width: 100%; overflow: auto; scrollbar-width: thin; scrollbar-color: #3a4559 transparent; }
table td:last-child { min-width: 190px; }
pre.errors { white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 760px) {
    .editor-grid { grid-template-columns: minmax(0, 1fr); }
    .model-browser { border-right: 0; border-bottom: 1px solid var(--border-subtle); padding: 14px 0; }
    .model-list { max-height: 220px; }
    .model-details { padding: 18px 0; }
    .model-heading { flex-wrap: wrap; }
    .field-grid { grid-template-columns: minmax(0, 1fr); }
    .publish-bar { margin: 14px 0 0; border-radius: 9px; position: static; align-items: stretch; }
    .publish-bar label { width: 100%; }
}
${CATALOG_STYLE}
`;

export function modelEditorMarkup() {
    const field = ({ key, label, max, multiline }) => key === 'description'
        ? `<div class="field full">
            <div class="field-heading"><label for="modelDescription">${label}</label>
              <button type="button" id="restoreDescriptionBtn" class="icon-command" title="恢复自动参数说明" aria-label="恢复自动参数说明" disabled>
                <svg class="catalog-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="/admin/assets/flow-icons.svg#icon-history"></use></svg>
              </button>
            </div>
            <textarea id="modelDescription" data-field="description" maxlength="${max}" rows="3" spellcheck="false" placeholder="未设置"></textarea>
          </div>`
        : `<label class="field${multiline ? ' full' : ''}">
        <span>${label}</span>${multiline
        ? `<textarea data-field="${key}" maxlength="${max}" rows="3" spellcheck="false" placeholder="未设置"></textarea>`
        : `<input type="text" data-field="${key}" maxlength="${max}" autocomplete="off" placeholder="${key === 'label' ? '沿用默认' : '未设置'}">`}</label>`;
    return `
      <div class="editor-toolbar">
        <div class="editor-tabs" id="editorTabs" role="tablist" aria-label="编辑方式" hidden>
          <button type="button" id="operationTab" role="tab" aria-controls="formPane" data-editor-mode="operation">操作模式</button>
          <button type="button" id="formTab" role="tab" aria-controls="formPane" data-editor-mode="form">表单</button>
          <button type="button" id="jsonTab" role="tab" aria-controls="jsonPane" data-editor-mode="json">JSON</button>
        </div>
        <span id="editorState" role="status" aria-live="polite"></span>
      </div>
      <pre class="errors" id="editorErrors" role="alert" hidden></pre>
      ${catalogActionsMarkup()}
      <div id="formPane" role="tabpanel" aria-labelledby="formTab" hidden>
        <div class="editor-grid">
          <aside class="model-browser">
            <div class="model-filter">
              <input type="search" id="modelSearch" placeholder="搜索模型或线路" aria-label="搜索模型或线路">
              <select id="modelKind" aria-label="模型类型"><option value="">全部类型</option><option value="image">图片</option><option value="video">视频</option><option value="text">文字</option></select>
              <span class="muted" id="modelCount"></span>
            </div>
            <div class="model-list" id="modelList" role="listbox" aria-label="模型列表"></div>
          </aside>
          ${catalogPaneMarkup()}
          <div class="model-details">
            <div class="model-heading"><output id="selectedModelId" class="mono"></output><button type="button" id="restoreModelBtn">还原此模型</button></div>
            <fieldset id="modelFields" disabled>
              <div class="field-grid">
                <label class="field full"><span>模型 ID</span><input type="text" data-field="catalogModel" maxlength="200" autocomplete="off" spellcheck="false" placeholder="未设置"></label>
                <input type="hidden" data-field="catalogEnabled">
                <label class="field full"><span>API 主机名</span><textarea data-field="catalogHosts" rows="2" placeholder="ai.ravenhash.org&#10;vids.ravenhash.org" spellcheck="false"></textarea></label>
              </div>
              <div class="form-section"><h3>模型展示</h3></div>
              <div class="field-grid">${DISPLAY_FIELDS.slice(0, 2).map(field).join('')}</div>
              <div class="form-section">
                <h3>线路展示</h3>
                <div class="field-grid">
                  ${DISPLAY_FIELDS.slice(2).map(field).join('')}
                  ${DISPLAY_ORDER_FIELDS.map(({ key, label }) => `<label class="field"><span>${label}</span><input type="number" data-field="${key}" min="-100000" max="100000" step="1" inputmode="numeric" placeholder="沿用默认"></label>`).join('')}
                  <label class="field"><span>分组合并范围</span><select data-field="routeGroupScope"><option value="inherit">沿用默认</option><option value="provider">按 API 账户分组</option><option value="catalog">跨 API 账户合并</option></select></label>
                  <label class="field"><span>单模型保留分组</span><select data-field="routeGroupAlways"><option value="inherit">沿用默认</option><option value="true">是</option><option value="false">否</option></select></label>
                  <label class="field"><span>模型可见性</span><select data-field="visible"><option value="inherit">默认</option><option value="true">显示</option><option value="false">隐藏</option></select></label>
                  <label class="field"><span>推荐状态</span><select data-field="recommended"><option value="inherit">沿用默认</option><option value="true">推荐</option><option value="false">不推荐</option></select></label>
                </div>
              </div>
              <div class="form-section price-section">
                <h3>内部估算价格</h3>
                <div class="field-grid">
                  <label class="field"><span>售价状态</span><select data-field="priceMode"><option value="inherit">沿用客户端默认价</option><option value="unknown">费用未知</option><option value="known">指定售价</option></select></label>
                </div>
                <div id="priceScope" class="field-grid" style="margin-top:16px" hidden>
                  <label class="field full"><span>适用 API 域名</span><textarea data-field="hosts" rows="2" placeholder="ai.ravenhash.org" spellcheck="false"></textarea></label>
                </div>
                <div id="knownPriceFields" class="field-grid" style="margin-top:16px" hidden>
                  <label class="field"><span>售价金额</span><input type="number" data-field="amount" min="0" max="1000000" step="any" inputmode="decimal"></label>
                  <label class="field"><span>币种</span><select data-field="currency"><option value="CNY">人民币 CNY</option><option value="USD">美元 USD</option></select></label>
                  <label class="field"><span>计价单位</span><select data-field="unit"><option value="request">每次请求</option><option value="image">每张图片</option><option value="second">每秒视频</option></select></label>
                  <label class="field"><span>价格来源</span><input type="text" data-field="source" maxlength="200"></label>
                </div>
                <div class="price-meta"><span>价格更新时间</span><output id="priceUpdatedAt"></output></div>
              </div>
              <div class="form-section">
                <h3>时长约束</h3>
                <div class="field-grid">
                  <label class="field"><span>约束类型</span><select data-field="durationMode">
                    <option value="none">不声明（客户端不限制）</option>
                    <option value="fixed">固定时长</option>
                    <option value="range">连续区间</option>
                    <option value="enum">可选值</option>
                    <option value="unsupported">不支持该参数</option>
                    <option value="unknown">边界未确认</option>
                    <option value="${DURATION_PRESERVED}">保持原样（现有类型不在表单编辑范围，改用 JSON 视图修改）</option>
                  </select></label>
                </div>
                <div id="durationFixed" class="field-grid" style="margin-top:16px" hidden>
                  <label class="field"><span>固定秒数</span><input type="number" data-field="durationValue" min="0" max="3600" step="any" inputmode="decimal"></label>
                </div>
                <div id="durationRange" class="field-grid" style="margin-top:16px" hidden>
                  <label class="field"><span>最短秒数</span><input type="number" data-field="durationMin" min="0" max="3600" step="any" inputmode="decimal"></label>
                  <label class="field"><span>最长秒数</span><input type="number" data-field="durationMax" min="0" max="3600" step="any" inputmode="decimal"></label>
                  <label class="field"><span>仅整数秒</span><select data-field="durationInteger"><option value="true">是</option><option value="false">否</option></select></label>
                </div>
                <div id="durationEnum" class="field-grid" style="margin-top:16px" hidden>
                  <label class="field full"><span>可选秒数（逗号或空格分隔）</span><input type="text" data-field="durationValues" autocomplete="off" placeholder="5, 10, 12"></label>
                  <label class="field"><span>允许「自动」</span><select data-field="durationAllowAuto"><option value="false">否</option><option value="true">是</option></select></label>
                </div>
                <div id="durationDefaultField" class="field-grid" style="margin-top:16px" hidden>
                  <label class="field"><span>默认秒数</span><input type="number" data-field="durationDefault" min="0" max="3600" step="any" inputmode="decimal" placeholder="不设置"></label>
                </div>
                <div id="durationNoteField" class="field-grid" style="margin-top:16px" hidden>
                  <label class="field full"><span id="durationNoteLabel">补充说明</span><input type="text" data-field="durationNote" maxlength="200" autocomplete="off" placeholder="未设置"></label>
                </div>
              </div>
              <div class="form-section">
                <h3>参考素材限制</h3>
                ${REFERENCE_KINDS.map(kind => `<div class="reference-block" data-reference="${kind.key}">
                  <div class="field-grid">
                    <label class="field"><span>${kind.label}支持状态</span><select data-field="${kind.key}Mode">
                      <option value="none">不声明（沿用客户端默认）</option>
                      <option value="supported">支持</option>
                      <option value="unsupported">不支持</option>
                    </select></label>
                    <label class="field" data-reference-max hidden><span>数量上限（${kind.unit}）</span><input type="number" data-field="${kind.key}Max" min="0" max="1000" step="1" inputmode="numeric" placeholder="不限制"></label>
                    ${kind.bytes ? `<label class="field" data-reference-bytes hidden><span>单个体积上限（MB）</span><input type="number" data-field="${kind.key}Bytes" min="1" max="1024" step="1" inputmode="numeric" placeholder="不限制"></label>` : ''}
                    <label class="field full" data-reference-note hidden><span data-reference-note-label>补充说明</span><input type="text" data-field="${kind.key}Note" maxlength="200" autocomplete="off" placeholder="未设置"></label>
                  </div>
                </div>`).join('')}
              </div>
              <div class="form-section">
                <h3>条件参数规则</h3>
                <label class="field full"><span>规则 JSON</span><textarea data-field="parameterRulesJson" rows="12" spellcheck="false" aria-label="条件参数规则 JSON"></textarea></label>
              </div>
            </fieldset>
          </div>
        </div>
      </div>
      ${catalogDialogMarkup()}`;
}
