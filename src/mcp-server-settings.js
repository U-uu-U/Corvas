import './mcp-client-settings.css';
import './mcp-startup-notice.js';
import { formatClientStatusMessage } from './generation-progress.js';
import { describeMcpServerStatus } from './mcp-server-status.js';

const icon = name => `<svg class="flow-icon flow-icon-sm" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-${name}"></use></svg>`;

const PERMISSION_LABELS = [
    ['requireAuthToken', '要求 Bearer Token 鉴权'],
    ['allowRemoteConfigUpdate', '允许外部修改 MCP 配置'],
    ['allowArbitraryPaths', '允许访问任意目录路径'],
    ['allowCustomEndpoint', '允许自定义模型 Endpoint'],
    ['allowPublicTempUpload', '允许回退公共临时图床']
];

export function mountMcpServerSettings() {
    const host = document.getElementById('agentCreationSettingsPane');
    if (!host || document.getElementById('mcpServerSettings')) return;
    const root = document.createElement('section');
    root.id = 'mcpServerSettings';
    root.className = 'mcp-client-settings mcp-server-settings';
    root.innerHTML = `
        <div class="agent-settings-section-head"><strong>HTTP MCP</strong>
            <label class="mcp-server-switch"><input type="checkbox" data-action="toggle" aria-label="启用 HTTP MCP">启用</label></div>
        <div class="mcp-client-status" role="status" aria-live="polite"></div>
        <label class="mcp-server-mode">权限模式
            <select data-action="mode" aria-label="HTTP MCP 权限模式">
                <option value="standard">标准保护（推荐）</option>
                <option value="open">完全开放（本地自动化）</option>
                <option value="custom">自定义</option>
            </select>
        </label>
        <details class="mcp-security-details">
            <summary>细粒度权限设置</summary>
            <div class="mcp-security-options">
                ${PERMISSION_LABELS.map(([key, label]) => `<label><input type="checkbox" data-perm="${key}">${label}</label>`).join('')}
            </div>
            <div class="mcp-security-token-row" hidden>
                <button type="button" data-action="rotate-token">重置访问令牌</button>
            </div>
        </details>
        <div class="mcp-client-actions">
            <button type="button" data-action="copy-url" title="复制 HTTP MCP 地址">${icon('copy')}复制地址</button>
            <button type="button" data-action="copy" title="复制 MCP JSON 配置">${icon('copy')}复制配置</button>
        </div>`;
    host.insertBefore(root, host.querySelector(':scope > #mcpClientSettings, :scope > #agentApiDiagnostics'));
    const api = window.flowCanvas?.mcpServer;
    const status = root.querySelector('[role=status]');
    const toggle = root.querySelector('[data-action=toggle]');
    const modeSelect = root.querySelector('[data-action=mode]');
    const tokenRow = root.querySelector('.mcp-security-token-row');
    const permInputs = [...root.querySelectorAll('input[data-perm]')];
    const controls = () => [...root.querySelectorAll('button, input, select')];
    let busy = false;
    const render = (next, note = '') => {
        status.textContent = formatClientStatusMessage(note || describeMcpServerStatus(next));
        status.classList.toggle('error', Boolean(!note && next?.enabled && !next?.running && next?.error));
        toggle.checked = next?.enabled === true;
        if (next?.accessMode && modeSelect) modeSelect.value = next.accessMode;
        if (next?.permissions) {
            permInputs.forEach(input => {
                input.checked = Boolean(next.permissions[input.dataset.perm]);
            });
            if (tokenRow) tokenRow.hidden = next.permissions.requireAuthToken !== true;
        }
    };
    async function perform(work) {
        if (busy) return;
        if (!api) { status.textContent = '请重启 Corvas 后使用 HTTP MCP'; status.classList.add('error'); return; }
        busy = true;
        controls().forEach(control => { control.disabled = true; });
        try { await work(); }
        catch (error) { status.textContent = formatClientStatusMessage(error.message || String(error)); status.classList.add('error'); }
        finally { busy = false; controls().forEach(control => { control.disabled = false; }); }
    }
    toggle.addEventListener('change', () => {
        void perform(async () => render(await (toggle.checked ? api.start() : api.stop())));
    });
    modeSelect.addEventListener('change', () => {
        if (modeSelect.value === 'custom') return;
        void perform(async () => render(await api.setSecurity({ accessMode: modeSelect.value }), 'HTTP MCP 权限模式已更新'));
    });
    permInputs.forEach(input => {
        input.addEventListener('change', () => {
            const permissions = Object.fromEntries(permInputs.map(entry => [entry.dataset.perm, entry.checked]));
            void perform(async () => render(await api.setSecurity({ permissions }), 'HTTP MCP 权限设置已更新'));
        });
    });
    root.addEventListener('click', event => {
        const action = event.target.closest('button[data-action]')?.dataset.action;
        if (!action) return;
        if (action === 'rotate-token') {
            void perform(async () => render(await api.rotateToken(), '访问令牌已重置，请重新复制配置'));
            return;
        }
        void perform(async () => {
            const next = await (action === 'copy-url' ? api.copyUrl() : api.copy());
            render(next, `${action === 'copy-url' ? '地址' : '配置'}已复制${next.running ? '' : '（服务未启动）'}`);
        });
    });
    void perform(async () => render(await api.status()));
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountMcpServerSettings, { once: true });
    else mountMcpServerSettings();
}
