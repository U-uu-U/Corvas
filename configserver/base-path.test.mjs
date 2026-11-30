import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createConfigServer, resolveServerConfig } from './server.mjs';
import { hashPassword } from './lib/auth.mjs';
import { adminPage, loginPage, landingPage } from './lib/pages.mjs';

const silentLogger = { log() {}, warn() {}, error() {} };

function seedDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-config-basepath-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('resolveServerConfig rejects invalid CONFIG_BASE_PATH values', () => {
    assert.equal(resolveServerConfig({}).basePath, '');
    assert.equal(resolveServerConfig({ CONFIG_BASE_PATH: '/canvas-config/' }).basePath, '/canvas-config');
    assert.throws(() => resolveServerConfig({ CONFIG_BASE_PATH: 'canvas-config' }));
    assert.throws(() => resolveServerConfig({ CONFIG_BASE_PATH: '/a/b' }));
    assert.throws(() => resolveServerConfig({ CONFIG_BASE_PATH: '/Bad_Path' }));
});

test('pages rewrite /admin links/forms/scripts without altering /config when basePath is set', () => {
    const loginHtml = loginPage({ basePath: '/canvas-config' });
    assert.match(loginHtml, /data-config-base="\/canvas-config"/);
    assert.match(loginHtml, /action="\/canvas-config\/admin\/login"/);
    assert.match(loginHtml, /href="\/config"/);

    const adminHtml = adminPage({ csrf: 'tok', basePath: '/canvas-config' });
    assert.match(adminHtml, /action="\/canvas-config\/admin\/save"/);
    assert.match(adminHtml, /action="\/canvas-config\/admin\/logout"/);
    assert.match(adminHtml, /src="\/canvas-config\/admin\/assets\/admin-editor\.mjs"/);
    assert.match(adminHtml, /href="\/canvas-config\/admin\/assets\/flow-icons\.svg#icon-search"/);
    assert.match(adminHtml, /href="\/config"/);

    const landingHtml = landingPage({ adminPath: '/admin', basePath: '/canvas-config' });
    assert.match(landingHtml, /href="\/canvas-config\/admin"/);
    assert.match(landingHtml, /href="\/config"/);
});

test('createConfigServer supports CONFIG_BASE_PATH prefix routing and scoped session cookies', async t => {
    const dataDir = seedDir(t);
    const instance = await createConfigServer({
        host: '127.0.0.1',
        port: 0,
        dataDir,
        basePath: '/canvas-config',
        passwordRecord: hashPassword('basepath-secret-9'),
        logger: silentLogger
    });
    t.after(() => instance.close());

    const base = `http://127.0.0.1:${instance.port}`;

    const rootLanding = await fetch(`${base}/canvas-config`);
    assert.equal(rootLanding.status, 200);
    const landingBody = await rootLanding.text();
    assert.match(landingBody, /href="\/canvas-config\/admin"/);

    const publicConfig = await fetch(`${base}/config`);
    assert.equal(publicConfig.status, 200);
    const prefixedConfig = await fetch(`${base}/canvas-config/config`);
    assert.equal(prefixedConfig.status, 200);

    const unauthAdmin = await fetch(`${base}/canvas-config/admin`, { redirect: 'manual' });
    assert.equal(unauthAdmin.status, 303);
    assert.equal(unauthAdmin.headers.get('location'), '/canvas-config/admin/login');

    const loginRes = await fetch(`${base}/canvas-config/admin/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'admin', password: 'basepath-secret-9' }),
        redirect: 'manual'
    });
    assert.equal(loginRes.status, 303);
    assert.equal(loginRes.headers.get('location'), '/canvas-config/admin');
    const setCookie = loginRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /Path=\/canvas-config\b/);
    const cookie = setCookie.split(';')[0];

    const adminRes = await fetch(`${base}/canvas-config/admin`, { headers: { cookie } });
    assert.equal(adminRes.status, 200);
    const adminHtml = await adminRes.text();
    assert.match(adminHtml, /data-config-base="\/canvas-config"/);
    assert.match(adminHtml, /src="\/canvas-config\/admin\/assets\/admin-editor\.mjs"/);
    const csrf = adminHtml.match(/name="csrf" value="([^"]+)"/)[1];

    const assetRes = await fetch(`${base}/canvas-config/admin/assets/admin-editor.mjs`, { headers: { cookie } });
    assert.equal(assetRes.status, 200);

    const validateRes = await fetch(`${base}/canvas-config/admin/validate`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify(instance.store.current('stable').config)
    });
    assert.equal(validateRes.status, 200);
    assert.equal((await validateRes.json()).ok, true);

    const logoutRes = await fetch(`${base}/canvas-config/admin/logout`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ csrf }),
        redirect: 'manual'
    });
    assert.equal(logoutRes.status, 303);
    assert.equal(logoutRes.headers.get('location'), '/canvas-config/admin/login');
    assert.match(logoutRes.headers.get('set-cookie') || '', /Path=\/canvas-config\b/);
});
