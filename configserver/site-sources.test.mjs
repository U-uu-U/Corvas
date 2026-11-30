import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfigServer } from './server.mjs';
import { hashPassword } from './lib/auth.mjs';

const SILENT = { log() {}, warn() {}, error() {} };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PASSWORD = 'site-source-admin-pass';

async function startServer(t, fetchImpl) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'configserver-sites-'));
    const instance = await createConfigServer({
        dataDir,
        host: '127.0.0.1',
        port: 0,
        passwordRecord: hashPassword(PASSWORD),
        schemaPath: path.join(HERE, 'schema', 'model-config.schema.json'),
        seedPath: path.join(HERE, 'seed', 'model-config.default.json'),
        siteProbeFetch: fetchImpl,
        logger: SILENT
    });
    t.after(async () => {
        await instance.close();
        fs.rmSync(dataDir, { recursive: true, force: true });
    });
    const loginRes = await fetch(`${instance.url}/admin/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'admin', password: PASSWORD }),
        redirect: 'manual'
    });
    const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
    const adminHtml = await (await fetch(`${instance.url}/admin`, { headers: { cookie } })).text();
    const csrf = /name="csrf" value="([^"]+)"/.exec(adminHtml)?.[1];
    assert.ok(csrf);
    return { base: instance.url, cookie, csrf, instance };
}

test('admin site sources probe and sync New API & Sub2API without leaking API keys into /config', async t => {
    const upstreamFetch = async (url, init) => {
        const parsed = new URL(url);
        if (parsed.hostname === 'newapi.example.com') {
            if (parsed.pathname === '/api/pricing') {
                return Response.json({
                    success: true,
                    group_ratio: { default: 1 },
                    data: [
                        { model_name: 'gpt-5.4-mini', supported_endpoint_types: ['openai'], quota_type: 0, enable_groups: ['default'] },
                        { model_name: 'gpt-image-2.5-flare', supported_endpoint_types: ['image-generation'], quota_type: 1, model_price: 0.3, enable_groups: ['default'] }
                    ]
                });
            }
            if (parsed.pathname === '/api/status') return Response.json({ success: true, data: { usd_exchange_rate: 1 } });
            if (parsed.pathname === '/v1/models') return Response.json({ data: [{ id: 'gpt-5.4-mini' }, { id: 'gpt-image-2.5-flare' }] });
        }
        if (parsed.hostname === 'sub2.example.com') {
            if (parsed.pathname === '/api/v1/settings/public') return Response.json({ code: 0, data: { registration_enabled: false } });
            if (parsed.pathname === '/v1/models' && init.headers?.['x-api-key'] === 'sk-secret-sub2-9999') {
                return Response.json({ data: [{ id: 'claude-opus-4-6' }] });
            }
            if (parsed.pathname === '/v1/pricing') {
                return Response.json({
                    object: 'list',
                    currency: 'USD',
                    data: [{
                        id: 'seedance-2.5',
                        billing_mode: 'video',
                        video_billing_unit: 'request',
                        description: '720p Sub2API video route',
                        pricing_configured: true,
                        pricing: { unit: 'usd_per_video', tiers: [{ tier_label: '720P', per_request_price: 2.9 }] }
                    }]
                });
            }
            if (parsed.pathname === '/v1/usage') return Response.json({ isValid: true, remaining: 50 });
            if (parsed.pathname === '/v1beta/models') return Response.json({ models: [{ name: 'models/gemini-2.5-pro' }] });
            return new Response('', { status: 401 });
        }
        return new Response('', { status: 404 });
    };

    const { base, cookie, csrf, instance } = await startServer(t, upstreamFetch);
    const postJson = (route, body) => fetch(`${base}${route}`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, Accept: 'application/json' },
        body: JSON.stringify(body)
    });

    const saveRes = await postJson('/admin/site-sources', {
        action: 'save',
        name: 'Team Sub2API',
        baseUrl: 'https://sub2.example.com/v1',
        adapterType: 'auto',
        apiKey: 'sk-secret-sub2-9999'
    });
    assert.equal(saveRes.status, 200);
    const savedPayload = await saveRes.json();
    assert.equal(savedPayload.site.hasKey, true);
    assert.doesNotMatch(JSON.stringify(savedPayload), /sk-secret-sub2-9999/);

    const probeRes = await postJson('/admin/site-sources/probe', { id: savedPayload.site.id });
    assert.equal(probeRes.status, 200);
    const probed = await probeRes.json();
    assert.equal(probed.probe.adapterType, 'sub2api');
    assert.equal(probed.summary.added, 3);

    const syncRes = await postJson('/admin/site-sources/sync', { id: savedPayload.site.id });
    assert.equal(syncRes.status, 200);
    const synced = await syncRes.json();
    assert.ok(synced.saved.revision >= 1);

    const saveNewApi = await postJson('/admin/site-sources', {
        action: 'save',
        name: 'Partner New API',
        baseUrl: 'https://newapi.example.com',
        role: 'enterprise',
        apiKey: 'sk-secret-newapi-8888'
    });
    assert.equal(saveNewApi.status, 200);
    const savedNewApi = await saveNewApi.json();
    const syncNewApi = await postJson('/admin/site-sources/sync', { id: savedNewApi.site.id });
    assert.equal(syncNewApi.status, 200);

    const configText = await (await fetch(`${base}/config?capabilities=relay-ai`)).text();
    assert.doesNotMatch(configText, /sk-secret-sub2-9999|sk-secret-newapi-8888/);
    const published = JSON.parse(configText);
    assert.equal(instance.validator.validate(published).ok, true);
    assert.ok(published.sites.some(s => s.host === 'sub2.example.com' && s.adapterType === 'sub2api'));
    assert.ok(published.sites.some(s => s.host === 'newapi.example.com' && s.adapterType === 'newapi'));
    assert.ok(published.models.some(m => m.catalog?.model === 'claude-opus-4-6' && m.protocol === 'anthropic-messages'));
    assert.ok(published.models.some(m => m.catalog?.model === 'gemini-2.5-pro' && m.protocol === 'gemini-native'));
    assert.ok(published.models.some(m => m.catalog?.model === 'seedance-2.5' && m.pricing?.currency === 'USD' && m.pricing?.amount === 2.9));
    assert.ok(published.models.some(m => m.catalog?.model === 'gpt-5.4-mini' && m.catalog.hosts.includes('newapi.example.com')));
});

test('site roles persist across saves, reject invalid roles, and never expose apiKey', async t => {
    const { base, cookie, csrf } = await startServer(t, async () => new Response('', { status: 404 }));
    const postJson = body => fetch(`${base}/admin/site-sources`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, Accept: 'application/json' },
        body: JSON.stringify(body)
    });

    const res1 = await postJson({
        action: 'save',
        name: '独立站A',
        baseUrl: 'https://relay-a.example.com',
        role: 'third-party',
        apiKey: 'secret-role-key-123'
    });
    assert.equal(res1.status, 200);
    const saved1 = await res1.json();
    assert.equal(saved1.site.role, 'third-party');

    const res2 = await postJson({
        action: 'save',
        name: '个人站B',
        baseUrl: 'https://personal-b.example.com',
        role: 'invalid-role'
    });
    assert.equal(res2.status, 200);
    const saved2 = await res2.json();
    assert.equal(saved2.site.role, 'enterprise');

    const res3 = await postJson({
        action: 'save',
        id: saved2.site.id,
        name: '个人站B',
        baseUrl: 'https://personal-b.example.com',
        role: 'personal'
    });
    assert.equal((await res3.json()).site.role, 'personal');

    const listRes = await fetch(`${base}/admin/site-sources`, { headers: { cookie, Accept: 'application/json' } });
    const listText = await listRes.text();
    assert.doesNotMatch(listText, /secret-role-key-123/);
    const listed = JSON.parse(listText);
    assert.equal(listed.sites.find(s => s.host === 'relay-a.example.com').role, 'third-party');
    assert.equal(listed.sites.find(s => s.host === 'personal-b.example.com').role, 'personal');

    const revBefore = (await (await fetch(`${base}/health`)).json()).current;
    const syncUpstream = await fetch(`${base}/admin/site-sources/sync`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, Accept: 'application/json' },
        body: JSON.stringify({ id: saved1.site.id })
    });
    assert.equal(syncUpstream.status, 400);
    const upstreamErr = await syncUpstream.json();
    assert.match(upstreamErr.error, /上游站点不能直接发布到 CONFIG/);

    const syncAdhoc = await fetch(`${base}/admin/site-sources/sync`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, Accept: 'application/json' },
        body: JSON.stringify({ baseUrl: 'https://adhoc.example.com', apiKey: 'sk-adhoc' })
    });
    assert.equal(syncAdhoc.status, 400);
    assert.equal((await (await fetch(`${base}/health`)).json()).current, revBefore);
});
