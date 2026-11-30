export function mountConfigSync(pane, store) {
    const button = pane.querySelector('#configUpdateAction');
    if (!button || !store) return;
    const urlInput = pane.querySelector('#configUpdateUrlInput');
    const saveUrlBtn = pane.querySelector('#configUpdateSaveUrlBtn');
    const presetButtons = [...pane.querySelectorAll('[data-config-url-preset]')];
    let lastSyncedUrl = null;
    const render = (_config, state) => {
        pane.querySelector('#configUpdateVersion').textContent = state.fetchedAt !== null
            ? `已生效 r${state.revision}` : '尚未同步';
        const seconds = Math.round(state.refreshIntervalMs / 1000);
        const interval = seconds >= 60 && seconds % 60 === 0 ? `${seconds / 60} 分钟` : `${seconds} 秒`;
        pane.querySelector('#configUpdateAuto').textContent = state.urlConfigured
            ? `启动自动同步 · 每 ${interval} 检查` : 'CONFIG 自动同步已关闭';
        if (urlInput && state.url !== lastSyncedUrl) {
            urlInput.value = state.url || '';
            lastSyncedUrl = state.url;
        }
        for (const preset of presetButtons) {
            const active = (preset.dataset.configUrlPreset || '') === (state.url || '');
            preset.classList?.toggle?.('active', active);
            preset.setAttribute?.('aria-pressed', String(active));
        }
        const status = pane.querySelector('#configUpdateStatus');
        status.textContent = state.refreshing ? '正在同步模型配置…'
            : !state.urlConfigured ? '未配置 CONFIG 更新地址'
                : state.lastError ? `${state.fetchedAt !== null ? `继续使用 r${state.revision}，同步将自动重试。` : '尚未取得远程配置，将自动重试。'} ${state.lastError}`
                    : state.fetchedAt !== null ? `模型配置已同步 · ${state.modelCount} 个模型` : '等待同步模型配置';
        pane.querySelector('#configUpdateCheckedAt').textContent = state.fetchedAt !== null
            ? `最近成功同步：${new Date(state.fetchedAt).toLocaleString('zh-CN', { hour12: false })}` : '';
        button.disabled = state.refreshing || !state.urlConfigured;
        button.querySelector('span').textContent = state.refreshing ? '正在同步' : '立即同步';
    };
    render(null, store.getStatus());
    const unsubscribe = store.subscribe(render);
    globalThis.window?.addEventListener?.('pagehide', unsubscribe, { once: true });
    button.addEventListener('click', async () => {
        await store.refresh({ reason: 'manual', force: true });
    });
    async function applyUrl(value) {
        const res = store.setUrl(value);
        if (!res.ok) {
            pane.querySelector('#configUpdateStatus').textContent = res.error;
            return res;
        }
        if (urlInput) urlInput.value = res.url;
        lastSyncedUrl = res.url;
        if (res.url) await store.refresh({ reason: 'manual', force: true });
        return res;
    }
    saveUrlBtn?.addEventListener('click', async () => {
        await applyUrl(urlInput?.value || '');
    });
    for (const preset of presetButtons) {
        preset.addEventListener('click', async () => {
            await applyUrl(preset.dataset.configUrlPreset || '');
        });
    }
}
