const { EDITION, IS_ENTERPRISE_EDITION, PRIMARY_SITE_ID } = require('./edition-profile.cjs');

const SITES = Object.freeze({
    vids: {
        name: '企业站',
        adapter: 'sub2api',
        origin: 'https://vids.ravenhash.org',
        loginPath: '/login',
        registerPath: '/register',
        keysPath: '/keys',
        homePath: '/dashboard',
        logsPath: '/video-tasks',
        icon: 'video',
        registrationEnabled: false,
        active: IS_ENTERPRISE_EDITION
    },
    ai: {
        name: 'New API',
        adapter: 'newapi',
        origin: 'https://ai.ravenhash.org',
        loginPath: '/sign-in',
        registerPath: '/sign-up',
        keysPath: '/keys',
        homePath: '/dashboard',
        logsPath: '/usage-logs/task',
        icon: 'grid',
        registrationEnabled: true,
        active: !IS_ENTERPRISE_EDITION
    },
    art: {
        name: '视频站',
        adapter: 'legacy',
        origin: 'https://art.ravenhash.org',
        loginPath: '/login',
        homePath: '/dashboard',
        logsPath: '/task-logs',
        icon: 'video',
        active: false
    }
});
const ACTIVE_SITES = Object.freeze(Object.fromEntries(Object.entries(SITES).filter(([, site]) => site.active !== false)));
const IMPORTABLE_SITES = Object.freeze(Object.fromEntries(Object.entries(SITES).filter(([id]) => id !== 'art')));
const PRIMARY_SITE = PRIMARY_SITE_ID;
const ACCOUNT_ERRORS = Object.freeze({
    RELAY_INSUFFICIENT_BALANCE: '当前账户余额不足，请先充值后再同步模型权限',
    RELAY_PERMISSION_CHECK_FAILED: 'API Key 模型权限核验失败，请检查站点 Key 状态后刷新',
    RELAY_PERMISSION_CHECK_TIMEOUT: 'API Key 权限核验超时，请稍后刷新或减少一次选择的 Key 数量',
    RELAY_NO_MODELS: '所选 API Key 没有可用模型，请在网页管理中检查 Key 分组和模型限制后重新导入',
    RELAY_IMPORT_FAILED: 'API Key 导入未完成，请刷新登录状态和模型目录后重试',
    RELAY_ACCOUNT_LIMIT: '本机 API 配置数量已达上限，请先整理不用的配置',
    RELAY_CONFIG_SAVE_FAILED: 'API 配置未能加密保存，请检查系统凭据服务后重试',
    RELAY_CATALOG_UNAVAILABLE: '远端模型目录尚未就绪，请刷新 CONFIG 后重试',
    RELAY_CLIENT_UNAVAILABLE: '画布配置接口尚未就绪，请重启画布后重试',
    ACCOUNT_CONFIG_CONFLICT: '账号配置已变化，请重新读取后再操作',
    ACCOUNT_MODEL_UNAVAILABLE: '这个账号没有所选模型的已核验权限，请先核验账号',
    ACCOUNT_NOT_FOUND: '账号已不存在或不可用，请重新读取账号列表',
    ACCOUNT_COMMIT_FAILED: '账号配置未能安全保存，请检查画布和系统凭据服务'
});
const accountError = code => Object.assign(new Error(ACCOUNT_ERRORS[code] || '站点连接未完成'), { code });
function isRetiredRelay(endpoint) {
    try { return ['art.ravenhash.org', 'cart.ravenhash.org'].includes(new URL(endpoint).hostname.toLowerCase()); } catch { return false; }
}
function isInactiveEditionRelay(endpoint) {
    if (isRetiredRelay(endpoint)) return true;
    try {
        const host = new URL(endpoint).hostname.toLowerCase();
        if (IS_ENTERPRISE_EDITION && host === 'ai.ravenhash.org') return true;
        if (!IS_ENTERPRISE_EDITION && host === 'vids.ravenhash.org') return true;
        return false;
    } catch {
        return false;
    }
}
module.exports = {
    EDITION,
    IS_ENTERPRISE_EDITION,
    PRIMARY_SITE,
    SITES,
    ACTIVE_SITES,
    IMPORTABLE_SITES,
    isRetiredRelay,
    isInactiveEditionRelay,
    ACCOUNT_ERRORS,
    accountError
};
