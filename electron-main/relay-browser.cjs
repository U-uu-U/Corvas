const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { SITES, identifier, publicTask } = require('./relay-browser-contract.cjs');
const { listRelayAccounts, resolveRelayAccounts, createRelayAccount, requestAccountJson } = require('./relay-account-link.cjs');
const { RelaySessionStore, sessionStorageScript, restoreSessionCookies, restoreSessionStorage } = require('./relay-session-store.cjs');
const { createModelPlazaService } = require('./model-plaza-service.cjs');

const fail = message => Object.assign(new Error(message), { publicMessage: message });
const MAX_BYTES = 512 * 1024 * 1024;
const ACCOUNT_CHECK_INTERVAL_MS = 60000;
const ACCOUNT_RETRY_INTERVAL_MS = 10000;
const DESTINATION_PATHS = Object.freeze({ home: 'homePath', logs: 'logsPath', login: 'loginPath', register: 'registerPath', keys: 'keysPath' });
const isSelectedAccount = account => account.selected === true || account.selected !== false && account.enabled !== false;

async function bounded(work, milliseconds = 10000) {
    let timer;
    try {
        return await Promise.race([work, new Promise((_, reject) => {
            timer = setTimeout(() => reject(fail('网页尚未就绪，请稍后重试')), milliseconds);
        })]);
    } finally { clearTimeout(timer); }
}

class RelayBrowser {
    constructor({ BrowserWindow, BrowserView, session, shell, directory, importer, sites = SITES, onAccount, onSelectAccounts, getLinkedAccounts, onState, safeStorage, now = Date.now, createAccount = createRelayAccount }) {
        Object.assign(this, { BrowserWindow, BrowserView, session, shell, directory, importer, sites, onAccount, onSelectAccounts, getLinkedAccounts, onState, now, createAccount });
        this.sessionStore = new RelaySessionStore({ directory, safeStorage });
        this.restoringSites = new Set();
        this.loggedOutSites = new Set();
        this.logoutAuth = new Map();
        this.sessionErrors = new Map();
        this.sessionSaves = new Map();
        this.window = null;
        this.views = new Map();
        this.sessions = new Map();
        this.queries = new Map();
        this.jobs = new Map();
        this.site = null;
        this.focus = null;
        this.status = '';
        this.accountStates = new Map();
        this.accountAuth = new Map();
        this.accountChecks = new Map();
        this.accountRetryAt = new Map();
        this.accountSelectionPending = new Set();
        this.accountEntryDestinations = new Map();
        this.capturedAuth = new Map();
        this.capturedUserId = new Map();
        this.modelPlazaService = createModelPlazaService({
            getSite: site => (Object.hasOwn(this.sites, site) ? this.sites[site] : null),
            getAuth: site => this.getModelPlazaAuth(site),
            getFetch: site => {
                const browserSession = this.session?.fromPartition?.(`persist:corvas-relay-${site}`);
                if (typeof browserSession?.fetch === 'function') return (url, init) => browserSession.fetch(url, init);
                return typeof globalThis.fetch === 'function' ? (url, init) => globalThis.fetch(url, init) : null;
            },
            now: this.now
        });
        this.preferences = {};
        this.preferenceFile = path.join(directory, 'relay-browser.json');
        try {
            const saved = JSON.parse(fs.readFileSync(this.preferenceFile, 'utf8'));
            this.preferences = saved;
            if (Object.hasOwn(sites, saved.site) && sites[saved.site].active !== false) this.site = saved.site;
        } catch { /* First launch starts with the site picker. */ }
    }

    send(status) {
        if (status !== undefined) this.status = status;
        this.onState?.(this.snapshot());
        if (!this.window || this.window.isDestroyed()) return;
        this.window.webContents.send('relay-browser:state', { site: this.site,
            siteName: this.sites[this.site]?.name || '', taskId: this.focus?.site === this.site ? this.focus.taskId : '',
            status: this.status || this.sessionErrors.get(this.site) || '', account: this.accountStates.get(this.site) || { state: 'signed-out' } });
    }

    snapshot() {
        return { site: this.site || (Object.hasOwn(this.sites, this.preferences.site) && this.sites[this.preferences.site].active !== false ? this.preferences.site : null), onboardingSkipped: this.preferences.onboardingSkipped === true,
            accounts: Object.fromEntries(this.accountStates) };
    }

    savePreferences(patch) {
        this.preferences = { ...this.preferences, ...patch };
        fs.mkdirSync(this.directory, { recursive: true });
        const temporary = this.preferenceFile + '.tmp';
        fs.writeFileSync(temporary, JSON.stringify(this.preferences));
        fs.renameSync(temporary, this.preferenceFile);
    }

    keyCreationState(site) {
        return {
            get: userId => {
                const records = this.preferences.pendingKeyCreations?.[site] || {};
                return Object.hasOwn(records, userId) ? records[userId] : null;
            },
            set: (userId, record) => {
                const records = { ...(this.preferences.pendingKeyCreations?.[site] || {}) };
                if (record === null) delete records[userId];
                else {
                    if (record?.name !== 'Corvas' || record.pending !== true || !Number.isFinite(Date.parse(record.startedAt))) {
                        throw fail('专用 Key 创建状态无效，请重新连接');
                    }
                    records[userId] = { name: 'Corvas', pending: true, startedAt: record.startedAt };
                }
                this.savePreferences({ pendingKeyCreations: { ...this.preferences.pendingKeyCreations, [site]: records } });
            }
        };
    }

    skipOnboarding() { this.savePreferences({ onboardingSkipped: true }); return this.snapshot(); }

    async open({ site, taskId, clientTaskId, login = false, refresh = false, destination } = {}) {
        if (destination !== undefined && !Object.hasOwn(DESTINATION_PATHS, destination)) throw fail('站点页面无效');
        const selectedSite = site || this.site;
        if (destination && selectedSite && !this.sites[selectedSite]?.[DESTINATION_PATHS[destination]]) throw fail('该站点暂未配置此页面');
        if (this.windowClosing) await this.windowClosing;
        if (!this.window || this.window.isDestroyed()) {
            this.window = new this.BrowserWindow({ width: 1280, height: 880, minWidth: 620, minHeight: 500,
                title: '站点后台 · Corvas', backgroundColor: '#191b1e', autoHideMenuBar: true,
                webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
                    preload: path.join(__dirname, 'relay-browser-preload.cjs') } });
            this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
            this.window.webContents.on('will-navigate', event => event.preventDefault());
            this.window.webContents.on('will-attach-webview', event => event.preventDefault());
            this.window.on('resize', () => this.layout());
            const window = this.window;
            let readyToClose = false;
            window.on('close', event => {
                if (readyToClose) return;
                event.preventDefault();
                this.windowClosing ||= this.flushSessions().finally(() => {
                    readyToClose = true;
                    if (!window.isDestroyed()) window.close();
                    this.windowClosing = null;
                });
            });
            this.window.on('closed', () => {
                clearInterval(this.accountTimer);
                this.accountAuth.clear(); this.accountStates.clear();
                this.accountRetryAt.clear();
                this.accountSelectionPending.clear();
                this.accountEntryDestinations.clear();
                this.capturedAuth.clear();
                this.capturedUserId.clear();
                for (const view of this.views.values()) if (!view.webContents.isDestroyed()) view.webContents.close();
                this.views.clear(); this.window = null;
                this.send();
            });
            await this.window.loadFile(path.join(__dirname, 'relay-browser.html'));
            if (!this.window || this.window.isDestroyed()) return { opened: false };
            clearInterval(this.accountTimer);
            this.accountTimer = setInterval(() => {
                for (const site of this.views.keys()) void this.saveSession(site);
                if (this.onAccount) void this.checkAccount();
            }, 2000);
        }
        if (this.window.isMinimized()) this.window.restore();
        this.window.show(); this.window.focus();
        if (destination) this.focus = null;
        if (selectedSite) await this.selectSite(selectedSite, { selectKeys: login, refresh, destination });
        if (taskId) {
            this.focus = { site: this.site, taskId: identifier(taskId), clientTaskId: clientTaskId || null };
            void this.navigate(this.sites[this.site].logsPath);
        }
        this.send();
        return { opened: true };
    }

    layout() {
        if (!this.window || this.window.isDestroyed()) return;
        const view = this.views.get(this.site);
        this.window.setBrowserView(view || null);
        if (view) {
            const [width, height] = this.window.getContentSize();
            view.setBounds({ x: 0, y: 56, width, height: Math.max(1, height - 56) });
        }
    }

    sameOrigin(site, value) {
        try { return new URL(value).origin === this.sites[site].origin; } catch { return false; }
    }

    async selectSite(site, { selectKeys = false, refresh = false, destination } = {}) {
        const defaultName = Object.values(this.sites).find(item => item.active !== false)?.name || '企业站';
        if (!Object.hasOwn(this.sites, site)) throw fail(`请选择${defaultName}`);
        if (selectKeys && this.sites[site].active === false) throw fail(`该站点已暂时下架，请连接${defaultName}`);
        if (destination !== undefined && !Object.hasOwn(DESTINATION_PATHS, destination)) throw fail('站点页面无效');
        const route = destination ? this.sites[site][DESTINATION_PATHS[destination]] : this.sites[site].homePath || '/dashboard';
        if (!route) throw fail('该站点暂未配置此页面');
        const authEntry = destination === 'login' || destination === 'register';
        if (authEntry) {
            this.accountSelectionPending.add(site);
            this.accountEntryDestinations.set(site, destination);
        } else if (selectKeys || destination) this.accountEntryDestinations.delete(site);
        if (site !== this.site) this.focus = null;
        this.site = site;
        this.savePreferences({ site });
        if (!this.views.has(site)) {
            const browserSession = this.session.fromPartition(`persist:corvas-relay-${site}`);
            this.restoringSites.add(site);
            const view = new this.BrowserView({ webPreferences: { session: browserSession,
                sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
            this.views.set(site, view);
            const web = view.webContents;
            web.on('will-attach-webview', event => event.preventDefault());
            const external = url => {
                try { if (new URL(url).protocol === 'https:') void this.shell.openExternal(url); } catch { /* Invalid URL. */ }
            };
            for (const name of ['will-navigate', 'will-redirect']) web.on(name, (event, url) => {
                if (!this.sameOrigin(site, url)) { event.preventDefault(); external(url); }
            });
            web.setWindowOpenHandler(({ url }) => {
                if (this.sameOrigin(site, url)) void web.loadURL(url).catch(() => {});
                else external(url);
                return { action: 'deny' };
            });
            const navigated = () => {
                if (this.focus?.site !== site || !this.sameOrigin(site, web.getURL())) return;
                const pathname = new URL(web.getURL()).pathname;
                if (['/', '/dashboard', '/home', '/home-pro'].includes(pathname)) void this.navigate(this.sites[site].logsPath);
            };
            web.on('did-navigate-in-page', navigated);
            web.on('did-finish-load', navigated);
            web.on('did-finish-load', () => { if (site === this.site) void this.checkAccount(); });
            web.on('did-start-loading', () => { if (site === this.site) this.send('正在加载网页…'); });
            web.on('did-stop-loading', () => { if (site === this.site && this.status === '正在加载网页…') this.send(''); });
            web.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
                if (isMainFrame && code !== -3 && site === this.site) this.send(`网页加载失败（${code}），可点击刷新重试`);
            });
            this.watchSession(site, browserSession);
            this.layout();
            let saved;
            try {
                saved = this.sessionStore.get(site, this.sites[site].origin);
                await restoreSessionCookies(browserSession, saved, this.sites[site].origin);
            } catch { this.sessionErrors.set(site, '登录状态未能恢复，请检查系统凭据服务'); }
            try {
                await web.loadURL(this.sites[site].origin + route);
                if (this.views.get(site) === view && this.sameOrigin(site, web.getURL())
                    && await restoreSessionStorage(web, saved, this.sites[site].origin)) {
                    await web.loadURL(this.sites[site].origin + route);
                }
            } catch (error) { if (error.code !== 'ERR_ABORTED') this.send('网页打开失败，请刷新重试'); }
            finally { this.restoringSites.delete(site); }
        } else if (destination) await this.navigate(route, { reuseCurrent: authEntry });
        this.layout(); this.send();
        // Auth pages own the sign-in flow. Polling still resumes the requested Key
        // selection after login, but must not redirect registration to sign-in.
        void this.checkAccount(selectKeys && !authEntry, { force: refresh, allowSelection: !refresh });
    }

    async readAccountAuth(site, web) {
        if (!web || web.isDestroyed() || !this.sameOrigin(site, web.getURL())) return '';
        if (site === 'ai') return this.capturedAuth.get(site) || (this.capturedUserId.has(site) ? `cookie:${this.capturedUserId.get(site)}` : '');
        if (site === 'vids') {
            const stored = await bounded(web.executeJavaScript("localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token') || ''")).catch(() => '');
            if (web.isDestroyed() || !this.sameOrigin(site, web.getURL())) return '';
            const token = (typeof stored === 'string' && stored.trim()) || this.capturedAuth.get(site) || '';
            return typeof token === 'string' && token.length <= 16384 ? token : '';
        }
        const token = await bounded(web.executeJavaScript("sessionStorage.getItem('token') || localStorage.getItem('token') || ''"));
        if (web.isDestroyed() || !this.sameOrigin(site, web.getURL())) return '';
        return typeof token === 'string' && token.length <= 16384 ? token : '';
    }

    async refresh(site = this.site || this.preferences.site) {
        const defaultName = Object.values(this.sites).find(item => item.active !== false)?.name || '企业站';
        if (!Object.hasOwn(this.sites, site) || this.sites[site].active === false) throw fail(`请选择${defaultName}`);
        if (!this.views.has(site)) {
            await this.open({ site, refresh: true });
            await this.accountChecks.get(site);
        } else await this.checkAccount(false, { site, force: true, allowSelection: false });
        return this.snapshot();
    }

    async checkAccount(manual = false, { site = this.site, force = false, allowSelection = true } = {}) {
        const web = this.views.get(site)?.webContents;
        if (!this.onAccount || !site || !web || this.sites[site]?.active === false || this.restoringSites.has(site)) return;
        const pending = this.accountChecks.get(site);
        if (pending) {
            if (!manual && !force) return;
            const selecting = this.accountStates.get(site)?.state === 'selecting';
            await pending;
            if ((manual || force) && !selecting && this.views.get(site)?.webContents === web && !web.isDestroyed()) {
                return this.checkAccount(manual, { site, force, allowSelection });
            }
            return;
        }
        const work = this.checkAccountNow(site, web, { manual, force, allowSelection });
        this.accountChecks.set(site, work);
        try { await work; }
        finally { if (this.accountChecks.get(site) === work) this.accountChecks.delete(site); }
    }

    async checkAccountNow(site, web, { manual, force, allowSelection }) {
        let auth, userId, fingerprint;
        let authenticated = null;
        let selecting = false;
        const stillCurrent = async () => this.views.get(site)?.webContents === web && !web.isDestroyed()
            && (!selecting || this.site === site)
            && (auth === undefined || await this.readAccountAuth(site, web) === auth)
            && (userId === undefined || (this.capturedUserId.get(site) || '') === userId);
        try {
            auth = await this.readAccountAuth(site, web);
            if (!auth) {
                if (this.accountAuth.has(site)) this.forgetSession(site);
                this.accountAuth.delete(site);
                this.accountRetryAt.delete(site);
                this.accountStates.set(site, { state: 'signed-out', authenticated: false, message: '请先登录站点' });
                if (site === this.site) this.send();
                if (manual) {
                    this.accountSelectionPending.add(site);
                    const route = this.accountEntryDestinations.get(site) === 'register' ? this.sites[site].registerPath : this.sites[site].loginPath;
                    void this.navigate(route || '/login', { reuseCurrent: true });
                }
                return;
            }
            manual ||= allowSelection && this.accountSelectionPending.has(site);
            userId = this.capturedUserId.get(site) || '';
            fingerprint = crypto.createHash('sha256').update(`${auth}\n${userId}`).digest('hex');
            const previousCheck = this.accountAuth.get(site);
            const retry = this.accountRetryAt.get(site);
            if (!manual && !force && ((previousCheck?.fingerprint === fingerprint && this.now() - previousCheck.checkedAt < ACCOUNT_CHECK_INTERVAL_MS)
                || (retry?.fingerprint === fingerprint && this.now() < retry.at))) return;
            const previousState = this.accountStates.get(site);
            this.accountStates.set(site, { ...(previousCheck?.fingerprint === fingerprint ? previousState : {}),
                state: 'connecting', message: '正在核对登录账户和 API Key' });
            if (site === this.site) this.send();
            const options = { site, origin: this.sites[site].origin, session: web.session,
                auth: auth.startsWith('cookie:') ? '' : auth, userId, stillCurrent,
                onAuthenticated: profile => {
                    authenticated = { ...profile, checkedAt: new Date(this.now()).toISOString() };
                    this.accountEntryDestinations.delete(site);
                    this.loggedOutSites.delete(site);
                } };
            const catalog = await listRelayAccounts(options);
            if (!await stillCurrent()) return;
            const previous = (this.getLinkedAccounts?.(site, catalog.userId) || []).filter(isSelectedAccount);
            const linked = new Set(previous.map(account => account.tokenId));
            const alreadySeen = this.preferences.keyPickerSeen?.[site] === catalog.userId;
            let unavailableTokens = [];
            if (manual || (allowSelection && !alreadySeen && !linked.size)) {
                selecting = true;
                if (!this.onSelectAccounts) throw fail('请重启画布后选择 API Key');
                this.accountSelectionPending.delete(site);
                this.savePreferences({ keyPickerSeen: { ...this.preferences.keyPickerSeen, [site]: catalog.userId } });
                this.accountStates.set(site, { state: 'selecting', authenticated: true, userId: catalog.userId, username: catalog.username, message: '等待选择 API Key' });
                this.send();
                const selection = await this.onSelectAccounts({ ...catalog, tokens: catalog.tokens.map(token => ({ ...token, imported: linked.has(token.id) })) });
                if (!await stillCurrent()) return;
                if (selection !== null && selection !== undefined) {
                    let tokenIds, accounts;
                    this.accountStates.set(site, { ...authenticated, state: 'connecting', authenticated: true,
                        userId: catalog.userId, username: catalog.username,
                        message: selection?.create === true ? '正在创建画布专用 Key' : '正在连接所选 Key' });
                    this.send();
                    if (selection?.create === true && !Array.isArray(selection)) {
                        if (!['ai', 'vids'].includes(site) || catalog.tokens.length) throw fail('此账户已有 API Key，请重新选择需要绑定的 Key');
                        const account = await this.createAccount({ ...options, creationState: this.keyCreationState(site) });
                        if (!await stillCurrent()) return;
                        if (account?.site !== site || account.userId !== catalog.userId || typeof account.tokenId !== 'string') throw fail('登录账户已变化，请重新连接');
                        accounts = [account]; tokenIds = [account.tokenId];
                        catalog.tokens.push({ id: account.tokenId, enabled: true });
                    } else {
                        if (!Array.isArray(selection)) throw fail('API Key 选择无效，请重试');
                        tokenIds = selection;
                        accounts = tokenIds.length ? await resolveRelayAccounts(options, { userId: catalog.userId, tokenIds }) : [];
                    }
                    if (!await stillCurrent()) return;
                    this.accountStates.set(site, { ...this.accountStates.get(site), message: '正在同步模型权限' });
                    this.send();
                    await this.onAccount({ mode: 'selection', site, userId: catalog.userId, accounts, tokenIds, unavailableTokens: [] });
                    const creation = this.keyCreationState(site);
                    const pendingCreation = creation.get(catalog.userId);
                    if (pendingCreation && accounts.some(account => account.tokenName === pendingCreation.name)) creation.set(catalog.userId, null);
                }
            } else if (linked.size) {
                const current = new Map(catalog.tokens.map(token => [token.id, token]));
                const tokenIds = [...linked];
                const availableIds = tokenIds.filter(id => current.get(id)?.enabled);
                unavailableTokens = tokenIds.filter(id => !current.get(id)?.enabled).map(id => ({ id,
                    reason: current.get(id)?.reason || '该 Key 已从站点删除' }));
                const accounts = availableIds.length ? await resolveRelayAccounts(options, { userId: catalog.userId, tokenIds: availableIds }) : [];
                if (!await stillCurrent()) return;
                await this.onAccount({ mode: 'refresh', site, userId: catalog.userId, accounts, tokenIds, unavailableTokens });
            }
            if (!await stillCurrent()) return;
            const availableIds = new Set(catalog.tokens.filter(token => token.enabled).map(token => token.id));
            const saved = (this.getLinkedAccounts?.(site, catalog.userId) || []).filter(account => account.enabled !== false);
            const linkedCount = new Set(saved.filter(account => availableIds.has(account.tokenId)).map(account => account.tokenId)).size;
            const checkedAt = this.now();
            this.accountAuth.set(site, { fingerprint, checkedAt });
            this.accountRetryAt.delete(site);
            this.loggedOutSites.delete(site);
            this.accountStates.set(site, { state: linkedCount ? 'connected' : 'signed-in', authenticated: true, userId: catalog.userId,
                username: catalog.username, checkedAt: new Date(checkedAt).toISOString(), linkedCount,
                availableKeyCount: availableIds.size, unavailableCount: unavailableTokens.length,
                message: linkedCount ? `已连接 ${linkedCount} 个 API Key` : '已登录，尚未连接可用 API Key' });
            await this.saveSession(site);
        } catch (error) {
            if (!await stillCurrent().catch(() => false)) return;
            this.accountAuth.delete(site);
            this.accountRetryAt.set(site, { fingerprint, at: this.now() + ACCOUNT_RETRY_INTERVAL_MS });
            if (error.code === 'RELAY_AUTH_EXPIRED') this.forgetSession(site);
            const verified = error.code !== 'RELAY_AUTH_EXPIRED' && authenticated;
            this.accountStates.set(site, { state: error.code === 'RELAY_AUTH_EXPIRED' ? 'signed-out' : 'error',
                authenticated: Boolean(verified), ...(verified || {}),
                ...(error.code ? { errorCode: error.code } : {}), message: error.publicMessage || '连接未完成，请点击连接画布重试' });
        } finally {
            if (site === this.site) this.send();
        }
    }

    forgetSession(site) {
        this.loggedOutSites.add(site);
        this.accountAuth.delete(site);
        this.modelPlazaService?.clear(site);
        const auth = this.capturedAuth.get(site);
        if (auth) this.logoutAuth.set(site, crypto.createHash('sha256').update(auth).digest('hex'));
        try { this.sessionStore.clear(site); }
        catch { this.sessionErrors.set(site, '登录状态未能清除，请检查系统凭据服务'); }
    }

    async getModelPlazaAuth(site = 'vids') {
        if (!Object.hasOwn(this.sites, site)) return '';
        const web = this.views.get(site)?.webContents;
        if (web && !web.isDestroyed() && this.sameOrigin(site, web.getURL())) {
            const live = await this.readAccountAuth(site, web).catch(() => '');
            if (live) return live;
        }
        const captured = this.capturedAuth.get(site);
        if (typeof captured === 'string' && captured.trim()) return captured.trim();
        try {
            const saved = this.sessionStore.get(site, this.sites[site].origin);
            const stored = saved?.storage?.auth_token || saved?.storage?.token || '';
            return typeof stored === 'string' && stored.length <= 16384 ? stored.trim() : '';
        } catch {
            return '';
        }
    }

    async fetchModelPlaza({ site = 'vids', force = false } = {}) {
        const targetSite = typeof site === 'string' && Object.hasOwn(this.sites, site) ? site : 'vids';
        return this.modelPlazaService.fetchSite(targetSite, { force: force === true });
    }

    async saveSession(site) {
        if (this.restoringSites.has(site) || this.loggedOutSites.has(site)) return;
        if (this.sessionSaves.has(site)) return this.sessionSaves.get(site);
        const web = this.views.get(site)?.webContents;
        if (!web || web.isDestroyed() || !this.sameOrigin(site, web.getURL()) || web.isLoadingMainFrame()) return;
        const work = (async () => {
            const storage = await bounded(web.executeJavaScript(sessionStorageScript(this.sites[site].origin)));
            if (!storage || web.isDestroyed() || !this.sameOrigin(site, web.getURL()) || this.loggedOutSites.has(site)) return;
            const liveAuth = site !== 'ai' ? await this.readAccountAuth(site, web) : '';
            if (site !== 'ai' && !liveAuth) { this.forgetSession(site); return; }
            if (site === 'vids' && liveAuth && !storage.auth_token) storage.auth_token = liveAuth;
            const cookies = await web.session.cookies.get({ url: this.sites[site].origin });
            if (this.loggedOutSites.has(site)) return;
            this.sessionStore.save(site, this.sites[site].origin, { storage, cookies });
            web.session.flushStorageData();
            await web.session.cookies.flushStore();
            this.sessionErrors.delete(site);
        })().catch(() => { this.sessionErrors.set(site, '登录状态未能加密保存，请检查系统凭据服务'); })
            .finally(() => this.sessionSaves.delete(site));
        this.sessionSaves.set(site, work);
        return work;
    }

    async flushSessions() {
        // A close must capture the final storage state, not reuse a pre-logout snapshot.
        await Promise.allSettled([...this.sessionSaves.values()]);
        await Promise.allSettled([...this.views.keys()].map(site => this.saveSession(site)));
        await Promise.allSettled([...this.sessions.values()].map(async ({ browserSession }) => {
            browserSession.flushStorageData();
            await browserSession.cookies.flushStore();
        }));
    }

    async navigate(route, { reuseCurrent = false } = {}) {
        const web = this.views.get(this.site)?.webContents;
        if (!web) return;
        const destination = `${this.sites[this.site].origin}${route}`;
        if (reuseCurrent && this.sameOrigin(this.site, web.getURL())
            && new URL(web.getURL()).pathname.replace(/\/$/, '') === new URL(destination).pathname.replace(/\/$/, '')) return;
        try { await web.loadURL(destination); }
        catch (error) { if (error.code !== 'ERR_ABORTED') this.send('网页打开失败，请刷新重试'); }
    }

    watchSession(site, browserSession) {
        if (this.sessions.has(site)) return;
        browserSession.webRequest.onBeforeSendHeaders({ urls: [`${this.sites[site].origin}/api/*`] }, (details, callback) => {
                const web = this.views.get(site)?.webContents;
                const frame = details.frame;
                if (web && !web.isDestroyed() && details.webContentsId === web.id && frame
                    && frame.processId === web.mainFrame.processId && frame.routingId === web.mainFrame.routingId
                    && this.sameOrigin(site, frame.url) && this.sameOrigin(site, web.getURL())) {
                    if (['/api/user/auth/logout', '/api/user/logout', '/api/v1/auth/logout'].includes(new URL(details.url).pathname)) {
                        this.forgetSession(site);
                        this.capturedAuth.delete(site); this.accountAuth.delete(site);
                        this.capturedUserId.delete(site);
                    } else if (site === 'ai' || site === 'vids') {
                        if (site === 'ai') {
                            const userId = Object.entries(details.requestHeaders).find(([key]) => key.toLowerCase() === 'new-api-user')?.[1];
                            if (typeof userId === 'string' && /^[1-9]\d{0,15}$/.test(userId)) this.capturedUserId.set(site, userId);
                        }
                        const value = Object.entries(details.requestHeaders).find(([key]) => key.toLowerCase() === 'authorization')?.[1];
                        if (typeof value === 'string' && /^Bearer [^\s]{1,16384}$/.test(value)) {
                            const auth = value.slice(7);
                            if (!this.loggedOutSites.has(site) || crypto.createHash('sha256').update(auth).digest('hex') !== this.logoutAuth.get(site)) {
                                this.capturedAuth.set(site, auth);
                                this.loggedOutSites.delete(site);
                            }
                        } else if (site === 'ai') {
                            const userId = Object.entries(details.requestHeaders).find(([key]) => key.toLowerCase() === 'new-api-user')?.[1];
                            if (typeof userId === 'string' && /^[1-9]\d{0,15}$/.test(userId)) this.capturedAuth.delete(site);
                        }
                    }
                }
                callback({ requestHeaders: details.requestHeaders });
        });
        // Keep the station's own task UI. Only a canvas deep link adds an exact task
        // filter to its existing request; the toolbar makes that filter removable.
        const taskRoute = site === 'ai' ? '/api/task/self' : (site === 'vids' ? '/api/v1/video-tasks' : '/api/v1/task_logs');
        browserSession.webRequest.onBeforeRequest({ urls: [`${this.sites[site].origin}${taskRoute}*`] }, (details, callback) => {
            const url = new URL(details.url);
            const view = this.views.get(site);
            if (url.pathname !== taskRoute || details.webContentsId !== view?.webContents.id || details.method !== 'GET') {
                callback({}); return;
            }
            if (this.focus?.site === site) {
                url.searchParams.set('task_id', this.focus.taskId);
                for (const key of ['start_date', 'end_date', 'start_timestamp', 'end_timestamp', 'model', 'search_keyword']) url.searchParams.delete(key);
                if (url.href !== details.url) { callback({ redirectURL: url.href }); return; }
            }
            this.queries.set(site, url.search);
            callback({});
        });
        const listener = (_event, item, web) => {
            if (web !== this.views.get(site)?.webContents || !this.sameOrigin(site, web.getURL())) return;
            const mime = item.getMimeType();
            if (!mime.startsWith('video/') && !/\.(mp4|webm|mov)$/i.test(item.getFilename())) return;
            const id = crypto.randomUUID();
            const directory = path.join(this.directory, 'relay-downloads');
            fs.mkdirSync(directory, { recursive: true });
            const filenameExt = /\.(mp4|webm|mov)$/i.exec(item.getFilename() || '')?.[1]?.toLowerCase();
            const mimeExt = mime.includes('webm') ? 'webm' : mime.includes('quicktime') ? 'mov' : 'mp4';
            const extension = filenameExt || mimeExt;
            const filePath = path.join(directory, `${id}.${extension}`);
            item.setSavePath(`${filePath}.part`);
            const job = { id, site, item, status: 'downloading', filePath };
            this.jobs.set(id, job);
            const query = this.queries.get(site) || '?page=1&per_page=50&action_type=video';
            const projectId = this.importer.currentProjectId();
            const focus = this.focus?.site === site ? { ...this.focus } : null;
            const lookup = this.matchTask(site, query, item.getURLChain(), focus, projectId).then(context => {
                if (context && ['downloading', 'completed'].includes(job.status)) this.importer.start(context);
                return context;
            }).catch(() => null);
            this.send('正在下载视频…');
            item.on('updated', () => {
                if (item.getReceivedBytes() > MAX_BYTES || item.getTotalBytes() > MAX_BYTES) { item.cancel(); return; }
                if (site === this.site) this.send(`正在下载视频 ${(item.getReceivedBytes() / 1048576).toFixed(1)} MB`);
            });
            item.once('done', (_event, state) => {
                job.status = state;
                this.jobs.delete(id);
                if (state !== 'completed') {
                    void fs.promises.unlink(`${filePath}.part`).catch(() => {});
                    this.send('视频下载未完成，可在原站重新下载'); return;
                }
                void (async () => {
                    await fs.promises.rename(`${filePath}.part`, filePath);
                    const context = await lookup;
                    if (!context) {
                        this.send('视频已下载，未能关联任务，已打开文件位置');
                        this.shell.showItemInFolder(filePath); return;
                    }
                    if (!context.existingPath) await fs.promises.copyFile(filePath, context.filePath);
                    await this.importer.finish(context, context.existingPath || context.filePath);
                    await fs.promises.unlink(filePath);
                    this.send('视频已导入画布');
                })().catch(() => { this.send('视频已下载，画布回填未完成，已保留文件'); this.shell.showItemInFolder(filePath); });
            });
        };
        browserSession.on('will-download', listener);
        this.sessions.set(site, { browserSession, listener });
    }

    async matchTask(site, query, urls, focus, projectId) {
        const web = this.views.get(site)?.webContents;
        if (!web || web.isDestroyed() || !this.sameOrigin(site, web.getURL())) return null;
        if (site === 'ai') {
            const captured = await this.readAccountAuth(site, web);
            if (!captured) return null;
            const userId = this.capturedUserId.get(site) || '';
            const auth = captured.startsWith('cookie:') ? '' : captured;
            const request = route => requestAccountJson(web.session, this.sites[site].origin, auth, route, undefined, userId);
            const profile = await request('/api/user/self');
            if (profile.success !== true || !profile.data?.id || (userId && String(profile.data.id) !== userId)) return null;
            const search = new URLSearchParams(query);
            if (focus?.taskId) {
                search.set('task_id', focus.taskId);
                search.set('p', '1'); search.set('page_size', '100');
            } else {
                if (!/^[1-9]\d{0,6}$/.test(search.get('p') || '')) search.set('p', '1');
                if (!/^[1-9]\d*$/.test(search.get('page_size') || '') || Number(search.get('page_size')) > 100) search.set('page_size', '100');
            }
            const result = await request(`/api/task/self?${search}`);
            const matches = (Array.isArray(result.data?.items) ? result.data.items : []).filter(row =>
                String(row.user_id) === String(profile.data.id) && row.status === 'SUCCESS'
                && typeof row.result_url === 'string' && urls.includes(row.result_url)
                && (!focus?.taskId || row.task_id === focus.taskId));
            if (result.success !== true || matches.length !== 1 || await this.readAccountAuth(site, web) !== captured) return null;
            const row = matches[0];
            return this.importer.prepare({ site, accountId: String(profile.data.id), index: 0, projectId,
                clientTaskId: focus?.taskId === row.task_id ? focus.clientTaskId : null,
                task: { logId: identifier(row.id), taskId: identifier(row.task_id), model: String(row.properties?.origin_model_name || ''),
                    status: 'completed', count: 1, createdAt: new Date(row.submit_time * 1000).toISOString() } });
        }
        if (site === 'vids') {
            const captured = await this.readAccountAuth(site, web);
            if (!captured) return null;
            const request = route => requestAccountJson(web.session, this.sites[site].origin, captured, route);
            const profile = await request('/api/v1/auth/me');
            if (profile.code !== 0 || !profile.data?.id) return null;
            const search = new URLSearchParams(query);
            if (focus?.taskId) {
                search.set('task_id', focus.taskId);
                search.set('page', '1'); search.set('page_size', '50');
            } else {
                if (!/^[1-9]\d{0,6}$/.test(search.get('page') || '')) search.set('page', '1');
                if (!/^[1-9]\d*$/.test(search.get('page_size') || '') || Number(search.get('page_size')) > 100) search.set('page_size', '50');
            }
            const result = await request(`/api/v1/video-tasks?${search}`);
            const rows = Array.isArray(result.data?.items) ? result.data.items : (Array.isArray(result.data) ? result.data : []);
            const matches = rows.filter(row => {
                const mediaUrl = row.result_url || row.content_url || row.content?.video_url || '';
                return String(row.status || '').toLowerCase() === 'completed'
                    && typeof mediaUrl === 'string' && urls.includes(mediaUrl)
                    && (!focus?.taskId || row.task_id === focus.taskId);
            });
            if (result.code !== 0 || matches.length !== 1 || await this.readAccountAuth(site, web) !== captured) return null;
            const row = matches[0];
            return this.importer.prepare({ site, accountId: String(profile.data.id), index: 0, projectId,
                clientTaskId: focus?.taskId === row.task_id ? focus.clientTaskId : null,
                task: { logId: identifier(row.id || row.task_id), taskId: identifier(row.task_id), model: String(row.model || '').slice(0, 200),
                    status: 'completed', count: 1, createdAt: String(row.created_at || new Date().toISOString()) } });
        }
        const token = await bounded(web.executeJavaScript("sessionStorage.getItem('token') || localStorage.getItem('token') || ''"));
        if (typeof token !== 'string' || !token || token.length > 16384) return null;
        const response = await web.session.fetch(`${this.sites[site].origin}/api/v1/task_logs${query}`, {
            redirect: 'error', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        if (!response.ok) return null;
        const chunks = []; let size = 0;
        for await (const chunk of response.body) {
            size += chunk.length;
            if (size > 2 * 1024 * 1024) return null;
            chunks.push(Buffer.from(chunk));
        }
        const data = JSON.parse(Buffer.concat(chunks).toString()).data;
        const matches = (Array.isArray(data) ? data : []).filter(row => row.user_id
            && publicTask(row).status === 'completed' && row.preview_urls?.some(url => urls.includes(url)));
        if (matches.length !== 1) return null;
        const row = matches[0];
        const index = row.preview_urls.findIndex(url => urls.includes(url));
        return this.importer.prepare({ site, task: publicTask(row), accountId: String(row.user_id), index, projectId,
            clientTaskId: focus?.taskId === row.task_id ? focus.clientTaskId : null });
    }

    async command(event, action, value = {}) {
        if (event.sender !== this.window?.webContents || event.senderFrame !== this.window.webContents.mainFrame
            || event.sender.getURL() !== pathToFileURL(path.join(__dirname, 'relay-browser.html')).href) throw new Error('Invalid relay browser sender');
        try {
            const web = this.views.get(this.site)?.webContents;
            switch (action) {
                case 'state': this.send(); break;
                case 'choose': await this.selectSite(value.site); break;
                case 'switch': this.site = null; this.focus = null; this.layout(); this.send(''); break;
                case 'clear-task': this.focus = null; this.send(''); web?.reload(); break;
                case 'back': if (web?.canGoBack()) web.goBack(); break;
                case 'forward': if (web?.canGoForward()) web.goForward(); break;
                case 'reload': web?.reload(); break;
                case 'home': this.focus = null; void this.navigate(this.sites[this.site].homePath || '/dashboard'); this.send(); break;
                case 'logs': void this.navigate(this.sites[this.site].logsPath || '/task-logs'); break;
                case 'connect': await this.checkAccount(true); break;
                default: throw fail('未知操作');
            }
            return { ok: true };
        } catch (error) { return { ok: false, error: error.publicMessage || '操作未完成，请重试' }; }
    }

    async close() {
        clearInterval(this.accountTimer);
        for (const job of this.jobs.values()) if (job.status === 'downloading') job.item.cancel();
        await this.flushSessions();
        for (const { browserSession, listener } of this.sessions.values()) {
            browserSession.flushStorageData?.();
            browserSession.removeListener('will-download', listener);
            browserSession.webRequest.onBeforeRequest(null);
            browserSession.webRequest.onBeforeSendHeaders(null);
        }
        this.sessions.clear();
        if (this.window && !this.window.isDestroyed()) this.window.close();
        if (this.windowClosing) await this.windowClosing;
    }
}

module.exports = { RelayBrowser };
