import relaySites from '../shared/relay-sites.cjs';

const { ACTIVE_SITES: SITES, PRIMARY_SITE } = relaySites;
const PRIMARY_INFO = SITES[PRIMARY_SITE] || Object.values(SITES)[0] || relaySites.SITES.vids;
const PRIMARY_HOST = (() => { try { return new URL(PRIMARY_INFO.origin).hostname.toLowerCase(); } catch { return 'vids.ravenhash.org'; } })();
const isPrimaryOrigin = endpoint => {
    try { return new URL(endpoint).hostname.toLowerCase() === PRIMARY_HOST; } catch { return false; }
};
const currentProviders = providers => providers.filter(provider => {
    if (relaySites.isInactiveEditionRelay(provider.endpoint) || provider.relayAccount?.enabled === false) return false;
    if (!relaySites.IS_ENTERPRISE_EDITION) return true;
    if (isPrimaryOrigin(provider.endpoint) || !provider.endpoint) return true;
    return provider.enterpriseAuthorized === true;
});
const icon = name => `<svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-${name}"></use></svg>`;

export function describeSiteAccount(site, providers, session = {}) {
    const keys = new Map();
    for (const provider of providers) {
        const account = provider.relayAccount;
        if (account?.site !== site) continue;
        const id = `${account.userId}:${account.tokenId}`;
        if (!keys.has(id)) keys.set(id, { ...account, name: account.tokenName || `Key ${account.tokenId}`,
            masked: provider.apiKey ? `sk-...${provider.apiKey.slice(-4)}` : '', roles: new Set(), checkedAt: '' });
        const key = keys.get(id);
        if (provider.capability) key.roles.add({ image: '生图', video: '视频', text: '文字' }[provider.capability] || provider.capability);
        const checkedAt = provider.modelAvailability?.checkedAt || '';
        if (checkedAt > key.checkedAt) key.checkedAt = checkedAt;
    }
    const verified = (session.authenticated === true || ['connected', 'signed-in'].includes(session.state)) && Boolean(session.userId);
    const saved = [...keys.values()];
    const active = saved.filter(key => key.enabled !== false);
    const current = verified ? active.filter(key => key.userId === session.userId) : active;
    const labels = { connecting: '正在同步', selecting: '等待选择 Key', 'signed-out': '未登录', error: '连接异常' };
    return { keys: saved, verified, activeCount: active.length, currentCount: current.length,
        status: verified ? session.state === 'error' ? '已登录 · 同步异常' : '已登录' : labels[session.state] || (saved.length ? '登录待验证' : '未登录'),
        username: verified ? session.username || session.userId : '',
        button: verified ? '选择 API Key' : '登录 / 认证',
        message: session.state === 'error' || session.errorCode ? session.message || '' : '',
        checkedAt: session.checkedAt || '' };
}

export function createSiteLogin({ getProviders, onManualSetup }) {
    const root = document.getElementById('agentStationAccounts');
    if (!root) return null;
    const api = window.flowCanvas?.relay;
    let snapshot = {};
    let stateSeq = 0;
    let opening = '';
    let awaitingLogin = false;
    let loginError = '';
    const dialog = document.createElement('dialog');
    dialog.id = 'siteLoginDialog';
    dialog.className = 'site-login-dialog';
    const logo = new URL('../electron-main/assets/app-icon.png', import.meta.url).href;
    const allowRegister = PRIMARY_INFO.registrationEnabled !== false;
    dialog.innerHTML = `<div class="site-login-drag" aria-hidden="true"></div>
        <section class="site-login-content">
            <header><img src="${logo}" alt="Corvas"><h1>${relaySites.IS_ENTERPRISE_EDITION ? '登录 Corvas 企业版' : '登录 Corvas'}</h1><p>${PRIMARY_INFO.name}账号</p></header>
            <p class="site-login-account" data-auth-account></p>
            <div class="site-login-actions">
                <button type="button" class="site-login-primary" data-auth-login>${icon('window')}<span>登录${PRIMARY_INFO.name}</span></button>
                <button type="button" data-auth-register ${allowRegister ? '' : 'hidden'}>注册${PRIMARY_INFO.name}账号</button>
                <button type="button" class="site-login-check" data-auth-check hidden>${icon('replace')}检查登录状态</button>
            </div>
            <p class="site-login-status" role="status" aria-live="polite"></p>
            <span class="site-login-origin">${new URL(PRIMARY_INFO.origin).hostname}</span>
        </section>
        <footer><button type="button" data-login-manual>${icon('settings')}手动 API 配置</button>
            <button type="button" data-login-skip>稍后登录</button></footer>`;
    dialog.setAttribute('aria-label', '登录 Corvas');
    document.body.append(dialog);
    root.innerHTML = Object.entries(SITES).map(([site, info]) => `
        <article class="site-account" data-station="${site}">
            <div class="site-account-heading">${icon(info.icon)}<strong>${info.name}</strong><span data-station-state></span></div>
            <span class="site-account-domain">${new URL(info.origin).hostname}</span>
            <span class="site-account-user" data-station-user></span>
            <span class="site-account-summary" data-station-summary></span>
            <p class="site-account-error" data-station-error role="status"></p>
            <ul class="site-account-keys" data-station-keys></ul>
            <div class="site-account-actions"><button type="button" data-login-site="${site}">登录</button>
                <button type="button" data-refresh-site="${site}" title="刷新登录状态与已选 Key 权限" aria-label="刷新${info.name}账户">${icon('replace')}</button>
                <button type="button" data-open-site="${site}" data-destination="logs" title="任务记录" aria-label="打开${info.name}任务记录">${icon('history')}</button>
                <button type="button" data-open-site="${site}" title="打开后台" aria-label="打开${info.name}后台">${icon('window')}</button></div>
        </article>`).join('');
    const status = document.getElementById('agentStationStatus');
    const message = text => { loginError = text || ''; if (status) status.textContent = text; dialog.querySelector('[role=status]').textContent = text; };
    function render() {
        const providers = currentProviders(getProviders());
        for (const site of Object.keys(SITES)) {
            const card = root.querySelector(`[data-station="${site}"]`);
            const state = snapshot.accounts?.[site] || {};
            const account = describeSiteAccount(site, getProviders(), state);
            card.dataset.state = state.state === 'error' ? 'error' : account.verified ? 'connected' : 'signed-out';
            card.querySelector('[data-station-state]').textContent = account.status;
            card.querySelector('[data-station-user]').textContent = account.username ? `当前账号：${account.username}` : '';
            card.querySelector('[data-station-summary]').textContent = account.verified
                ? `当前账号已绑定 ${account.currentCount} 个 Key${account.activeCount > account.currentCount ? ` · 其他账号 ${account.activeCount - account.currentCount} 个` : ''}`
                : `本机已绑定 ${account.activeCount} 个 Key`;
            card.querySelector('[data-station-error]').textContent = account.message;
            const list = card.querySelector('[data-station-keys]');
            list.innerHTML = '';
            for (const key of account.keys) {
                const row = document.createElement('li'); row.dataset.disabled = String(key.enabled === false);
                const heading = document.createElement('strong'); heading.textContent = key.name;
                const details = document.createElement('span');
                details.textContent = [key.username || key.userId, key.masked, key.group, [...key.roles].join(' / ')].filter(Boolean).join(' · ');
                const status = document.createElement('small'); status.textContent = key.enabled === false ? key.disabledReason || '未绑定' : '已绑定';
                row.append(heading, status, details); list.append(row);
            }
            list.hidden = !account.keys.length;
            const button = card.querySelector('[data-login-site]');
            button.textContent = account.button;
            const busy = Boolean(opening) || ['connecting', 'selecting'].includes(state.state);
            button.disabled = busy || !api?.open;
            card.querySelector('[data-refresh-site]').disabled = busy || !api?.refresh;
            card.querySelector('[data-refresh-site]').title = '刷新登录状态与已选 Key 权限' + (account.checkedAt ? `\n上次核对：${new Date(account.checkedAt).toLocaleString()}` : '');
            for (const backend of card.querySelectorAll('[data-open-site]')) backend.disabled = Boolean(opening) || !api?.open;
        }
        const auth = snapshot.accounts?.[PRIMARY_SITE] || {};
        const verified = auth.authenticated === true || ['connected', 'signed-in'].includes(auth.state);
        const busy = Boolean(opening) || ['connecting', 'selecting'].includes(auth.state);
        dialog.querySelector('[data-auth-account]').textContent = verified ? auth.username || auth.userId || '' : '';
        const signIn = dialog.querySelector('[data-auth-login]');
        signIn.disabled = busy || !api?.open;
        signIn.querySelector('span').textContent = verified ? '连接画布' : awaitingLogin ? '重新打开登录页' : `登录${PRIMARY_INFO.name}`;
        const register = dialog.querySelector('[data-auth-register]');
        register.hidden = verified || !allowRegister;
        register.disabled = busy || !api?.open;
        const check = dialog.querySelector('[data-auth-check]');
        check.hidden = !awaitingLogin && !verified;
        check.disabled = busy || !api?.refresh;
        const statusEl = dialog.querySelector('[role=status]');
        if (awaitingLogin || verified) {
            const text = loginError || (auth.state === 'error' || auth.errorCode ? auth.message
                : auth.state === 'selecting' ? '等待选择 API Key'
                    : auth.state === 'connecting' ? auth.message || '正在连接账户…'
                        : verified ? '已登录，等待画布授权' : '等待网页登录…');
            statusEl.textContent = text || '';
        } else {
            statusEl.textContent = loginError || '';
        }
        if (providers.length && dialog.open) dialog.close();
    }
    async function open(site, login, destination = 'home') {
        if (opening) return;
        if (!api?.open) { message('请重启画布后使用登录认证'); return; }
        opening = site; render(); message('');
        try {
            await api.open({ site, login, destination });
            if (dialog.open) dialog.close();
        } catch { message('站点未能打开，请稍后重试'); }
        finally { opening = ''; render(); }
    }
    async function refresh(site) {
        if (opening || !api?.refresh) return;
        const seq = stateSeq;
        opening = site; message(''); render();
        try { const next = await api.refresh(site); if (seq === stateSeq) snapshot = next; }
        catch { message('账户同步未完成，请重新登录或稍后刷新'); }
        finally { opening = ''; render(); }
    }
    async function beginLogin(destination) {
        if (opening || !api?.open) return;
        const auth = snapshot.accounts?.[PRIMARY_SITE] || {};
        const verified = auth.authenticated === true || ['connected', 'signed-in'].includes(auth.state);
        awaitingLogin = true; opening = PRIMARY_SITE; message(''); render();
        try { await api.open({ site: PRIMARY_SITE, login: true, destination: destination === 'login' && verified ? 'home' : destination }); }
        catch { awaitingLogin = false; message('网页登录未能打开，请稍后重试'); }
        finally { opening = ''; render(); }
    }
    dialog.querySelector('[data-auth-login]').addEventListener('click', () => { void beginLogin('login'); });
    dialog.querySelector('[data-auth-register]').addEventListener('click', () => { void beginLogin('register'); });
    dialog.querySelector('[data-auth-check]').addEventListener('click', () => { void refresh(PRIMARY_SITE); });
    for (const element of [root, dialog]) element.addEventListener('click', event => {
        const login = event.target.closest('[data-login-site]');
        const backend = event.target.closest('[data-open-site]');
        const sync = event.target.closest('[data-refresh-site]');
        if (login) void open(login.dataset.loginSite, true);
        else if (sync) void refresh(sync.dataset.refreshSite);
        else if (backend) void open(backend.dataset.openSite, false, backend.dataset.destination || 'home');
    });
    const skip = () => { if (dialog.open) dialog.close(); };
    dialog.querySelector('[data-login-skip]').addEventListener('click', skip);
    dialog.querySelector('[data-login-manual]').addEventListener('click', () => { skip(); onManualSetup?.(); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); skip(); });
    api?.onState?.(state => { stateSeq++; snapshot = state; loginError = ''; render(); });
    render();
    return { render, async start({ configReady = true } = {}) {
        if (!configReady) return;
        if (!currentProviders(getProviders()).length && !dialog.open) dialog.showModal();
        if (!api?.status) { message('站点登录暂不可用，请使用手动配置'); return; }
        const seq = stateSeq;
        try {
            const next = await api.status();
            if (seq === stateSeq) snapshot = next;
            render();
        } catch { message('登录状态暂时无法读取'); }
    } };
}
