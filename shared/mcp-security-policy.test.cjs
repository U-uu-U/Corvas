const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
    DEFAULT_STANDARD_PERMISSIONS,
    OPEN_MODE_PERMISSIONS,
    normalizeMcpSecuritySettings,
    verifyBearerToken,
    isSensitiveSystemPath
} = require('./mcp-security-policy.cjs');

test('MCP security settings normalize standard, open and custom modes with optional token', () => {
    const standard = normalizeMcpSecuritySettings();
    assert.equal(standard.accessMode, 'standard');
    assert.deepEqual(standard.permissions, DEFAULT_STANDARD_PERMISSIONS);
    assert.equal(standard.authToken, '');

    const open = normalizeMcpSecuritySettings({ accessMode: 'open' });
    assert.equal(open.accessMode, 'open');
    assert.deepEqual(open.permissions, OPEN_MODE_PERMISSIONS);

    const custom = normalizeMcpSecuritySettings({ permissions: { requireAuthToken: true, allowPublicTempUpload: false } }, standard);
    assert.equal(custom.accessMode, 'custom');
    assert.equal(custom.permissions.requireAuthToken, true);
    assert.equal(custom.permissions.allowPublicTempUpload, false);
    assert.equal(custom.permissions.allowRemoteConfigUpdate, false);
    assert.ok(custom.authToken.length >= 32);

    assert.equal(verifyBearerToken(`Bearer ${custom.authToken}`, custom.authToken), true);
    assert.equal(verifyBearerToken(`bearer ${custom.authToken}`, custom.authToken), true);
    assert.equal(verifyBearerToken('Bearer wrong-token', custom.authToken), false);
    assert.equal(verifyBearerToken('', custom.authToken), false);
});

test('isSensitiveSystemPath blocks credential directories and userData configs while allowing managed cache subdirs', () => {
    const userData = path.resolve('/tmp/corvas-user-data');
    assert.equal(isSensitiveSystemPath(path.resolve('/home/user/.ssh/id_ed25519'), userData), true);
    assert.equal(isSensitiveSystemPath(path.resolve('/home/user/.aws/credentials'), userData), true);
    assert.equal(isSensitiveSystemPath(path.join(userData, 'data', 'api-config.json'), userData), true);
    assert.equal(isSensitiveSystemPath(path.join(userData, 'data', 'reference-cache', 'a.png'), userData), false);
    assert.equal(isSensitiveSystemPath(path.resolve('/tmp/project-assets/render.png'), userData), false);
});
