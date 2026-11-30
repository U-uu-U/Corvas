const path = require('node:path');
const crypto = require('node:crypto');

const MCP_ACCESS_MODES = Object.freeze(['standard', 'open', 'custom']);

const DEFAULT_STANDARD_PERMISSIONS = Object.freeze({
    requireAuthToken: false,
    allowRemoteConfigUpdate: false,
    allowArbitraryPaths: false,
    allowCustomEndpoint: false,
    allowPublicTempUpload: true
});

const OPEN_MODE_PERMISSIONS = Object.freeze({
    requireAuthToken: false,
    allowRemoteConfigUpdate: true,
    allowArbitraryPaths: true,
    allowCustomEndpoint: true,
    allowPublicTempUpload: true
});

const PERMISSION_KEYS = Object.keys(DEFAULT_STANDARD_PERMISSIONS);

function samePermissions(left, right) {
    return PERMISSION_KEYS.every(key => Boolean(left?.[key]) === Boolean(right?.[key]));
}

function detectAccessMode(permissions) {
    if (samePermissions(permissions, DEFAULT_STANDARD_PERMISSIONS)) return 'standard';
    if (samePermissions(permissions, OPEN_MODE_PERMISSIONS)) return 'open';
    return 'custom';
}

function generateAuthToken() {
    return crypto.randomBytes(32).toString('base64url');
}

function normalizePermissions(raw = {}, base = DEFAULT_STANDARD_PERMISSIONS) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const result = {};
    for (const key of PERMISSION_KEYS) {
        result[key] = typeof source[key] === 'boolean' ? source[key] : Boolean(base[key]);
    }
    return result;
}

function normalizeMcpSecuritySettings(raw = {}, previous = null) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const prev = previous && typeof previous === 'object' ? previous : {};
    let accessMode = MCP_ACCESS_MODES.includes(source.accessMode)
        ? source.accessMode
        : (MCP_ACCESS_MODES.includes(prev.accessMode) ? prev.accessMode : 'standard');

    let permissions;
    if (source.permissions && typeof source.permissions === 'object') {
        const base = accessMode === 'open'
            ? OPEN_MODE_PERMISSIONS
            : accessMode === 'standard'
                ? DEFAULT_STANDARD_PERMISSIONS
                : normalizePermissions(prev.permissions, DEFAULT_STANDARD_PERMISSIONS);
        permissions = normalizePermissions(source.permissions, base);
        accessMode = detectAccessMode(permissions);
    } else if (accessMode === 'open') {
        permissions = { ...OPEN_MODE_PERMISSIONS };
    } else if (accessMode === 'standard') {
        permissions = { ...DEFAULT_STANDARD_PERMISSIONS };
    } else {
        permissions = normalizePermissions(prev.permissions, DEFAULT_STANDARD_PERMISSIONS);
        accessMode = detectAccessMode(permissions);
    }

    const tokenCandidate = typeof source.authToken === 'string' && source.authToken.trim()
        ? source.authToken.trim()
        : (typeof prev.authToken === 'string' ? prev.authToken.trim() : '');
    const authToken = permissions.requireAuthToken
        ? (tokenCandidate || generateAuthToken())
        : tokenCandidate;

    return { accessMode, permissions, authToken };
}

function verifyBearerToken(headerValue, expectedToken) {
    if (typeof expectedToken !== 'string' || !expectedToken) return false;
    const match = /^Bearer\s+(\S+)$/i.exec(String(headerValue || '').trim());
    if (!match) return false;
    const provided = Buffer.from(match[1], 'utf8');
    const expected = Buffer.from(expectedToken, 'utf8');
    if (provided.length !== expected.length) return false;
    return crypto.timingSafeEqual(provided, expected);
}

function within(root, target) {
    const relative = path.relative(root, target);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function isSensitiveSystemPath(filePath, userDataDir = '') {
    if (typeof filePath !== 'string' || !filePath.trim() || /[\0\r\n]/.test(filePath)) return true;
    const resolved = path.resolve(filePath);
    if (/(?:^|[\\/])(?:\.ssh|\.aws|\.azure|\.gnupg|\.kube|\.codex|\.npmrc|\.git-credentials)(?:[\\/]|$)/i.test(resolved)) {
        return true;
    }
    if (/(?:^|[\\/])AppData[\\/]Local[\\/](?:Google[\\/]Chrome|Microsoft[\\/]Edge)[\\/]User Data(?:[\\/]|$)/i.test(resolved)) {
        return true;
    }
    if (userDataDir) {
        const resolvedUserData = path.resolve(userDataDir);
        if (within(resolvedUserData, resolved)) {
            const safeSubdirs = ['reference-cache', 'processed-media', 'captured', 'asset-library'].map(
                name => path.join(resolvedUserData, 'data', name)
            );
            if (!safeSubdirs.some(root => within(root, resolved))) return true;
        }
    }
    return false;
}

module.exports = {
    MCP_ACCESS_MODES,
    DEFAULT_STANDARD_PERMISSIONS,
    OPEN_MODE_PERMISSIONS,
    PERMISSION_KEYS,
    detectAccessMode,
    generateAuthToken,
    normalizeMcpSecuritySettings,
    verifyBearerToken,
    isSensitiveSystemPath
};
