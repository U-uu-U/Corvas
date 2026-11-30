import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createEnterpriseSource } from './lib/enterprise-source.mjs';
import { buildEnterpriseSeedAndTemplates } from './make-enterprise-seed.mjs';
import { createConfigStore } from './lib/store.mjs';
import { createValidator } from './lib/validate.mjs';
import { createConfigServer } from './server.mjs';
import { hashPassword } from './lib/auth.mjs';
import { moveCatalogModel } from './lib/admin-catalog-model.mjs';
import { getCatalogProviderEntries } from '../shared/model-catalog.mjs';

const silentLogger = { log() { }, warn() { }, error() { } };
const SCHEMA_PATH = path.resolve('configserver/schema/model-config.schema.json');
const DEFAULT_SEED_PATH = path.resolve('configserver/seed/model-config.default.json');

function makeTempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-enterprise-config-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('buildEnterpriseSeedAndTemplates produces a schema-valid empty seed and media templates', async () => {
    const base = JSON.parse(fs.readFileSync(DEFAULT_SEED_PATH, 'utf8'));
    const { seed, templates } = buildEnterpriseSeedAndTemplates({ baseConfig: base, host: 'vids.example.com' });
    assert.deepEqual(seed.models, []);
    assert.deepEqual(seed.sites, []);
    assert.deepEqual(seed.catalogScope, { hosts: ['vids.example.com'], kinds: ['text', 'image', 'video'] });
    assert.ok(templates.models.length > 0);
    assert.ok(templates.models.every(m => m.kind !== 'text' && m.options && Object.keys(m.options).length > 0));
    const validator = await createValidator({ schemaPath: SCHEMA_PATH });
    const checked = validator.validate(seed);
    assert.equal(checked.ok, true, checked.errors.join('; '));
});

test('createEnterpriseSource syncs models, matches templates, disables removed models, and redacts db password', async t => {
    const dataDir = makeTempDir(t);
    const seedPath = path.join(dataDir, 'enterprise-seed.json');
    const templatesPath = path.join(dataDir, 'enterprise-templates.json');
    const dbFile = path.join(dataDir, 'sub2api-db.json');

    const templateModel = {
        id: 'seedance-2-5-tpl',
        kind: 'video',
        match: { model: ['^sd2\\.5$'] },
        catalog: { model: 'sd2.5', enabled: true },
        presentation: { label: 'Seedance 2.5', visible: true },
        options: {
            duration: { type: 'enum', values: [5, 10], default: 5, allowAuto: false, field: 'seconds' },
            resolutionTier: { type: 'enum', values: ['720P', '1080P'], default: '720P', field: 'resolution' }
        },
        capabilities: { referenceImages: { supported: true, max: 4 } }
    };

    const { seed } = buildEnterpriseSeedAndTemplates({
        baseConfig: JSON.parse(fs.readFileSync(DEFAULT_SEED_PATH, 'utf8')),
        host: 'vids.example.com'
    });
    fs.writeFileSync(seedPath, JSON.stringify(seed, null, 2), 'utf8');
    fs.writeFileSync(templatesPath, JSON.stringify({ models: [templateModel] }, null, 2), 'utf8');
    const secretPw = 'super-secret-pg-pwd-123';
    fs.writeFileSync(dbFile, JSON.stringify({
        host: '127.0.0.1',
        port: 5432,
        database: 'sub2api',
        user: 'canvas_config_ro',
        password: secretPw
    }), 'utf8');

    const store = createConfigStore({ dataDir: path.join(dataDir, 'store'), seedPath, logger: silentLogger });
    store.ensureSeed();
    const validator = await createValidator({ schemaPath: SCHEMA_PATH });

    let currentSnapshot = {
        generatedAt: '2026-11-29T00:00:00.000Z',
        groups: [{ id: 2, name: '视频中转', platform: 'openai', status: 'active' }],
        accounts: [
            {
                id: 1,
                name: '上游A',
                platform: 'openai',
                status: 'active',
                schedulable: true,
                groupId: 2,
                priority: 1,
                modelMapping: { 'unmatched-video-x': 'unmatched-video-x' }
            },
            {
                id: 2,
                name: '上游B',
                platform: 'openai',
                status: 'active',
                schedulable: true,
                groupId: 2,
                priority: 2,
                modelMapping: { 'seedance-2.5': 'seedance-2.5' }
            }
        ],
        channels: [{ id: 1, name: '视频中转', status: 'active', groupId: 2 }],
        pricing: [
            {
                id: 97,
                channelId: 1,
                models: ['seedance-2.5'],
                billingMode: 'video',
                perRequestPrice: null,
                videoBillingUnit: 'request',
                intervals: [{ tier: '720P', price: '2.90' }]
            },
            {
                id: 99,
                channelId: 1,
                models: ['unmatched-video-x'],
                billingMode: 'video',
                perRequestPrice: '4.50',
                videoBillingUnit: 'request',
                intervals: [{ tier: '1080P', price: '4.50' }]
            }
        ]
    };

    const source = createEnterpriseSource({
        dataDir,
        host: 'vids.example.com',
        groupIds: [2],
        siteName: '企业视频站',
        currency: 'USD',
        dbFile,
        templatesPath,
        queryImpl: async () => currentSnapshot
    });

    const first = await source.sync({ store, validator, actor: 'test' });
    assert.equal(first.changed, true);
    assert.equal(first.summary.added, 2);
    assert.deepEqual(first.unmatched, ['unmatched-video-x']);

    const published = store.current('stable').config;
    const sd = published.models.find(m => m.catalog?.model === 'seedance-2.5');
    assert.ok(sd);
    assert.equal(sd.catalog.enabled, true);
    assert.equal(sd.presentation.visible, true);
    assert.equal(sd.presentation.routeGroup, 'enterprise-vids-example-com-video');
    assert.deepEqual(sd.catalog.hosts, ['vids.example.com']);
    assert.equal(sd.pricing.currency, 'USD');
    assert.equal(sd.pricing.unit, 'request');
    assert.equal(sd.pricing.amount, 2.9);
    assert.deepEqual(sd.options.duration, templateModel.options.duration);

    const canvasEntries = getCatalogProviderEntries(published, { endpoint: 'https://vids.example.com/v1', capability: 'video' });
    assert.deepEqual(canvasEntries.map(e => e.catalog.model), ['seedance-2.5']);

    const unmatched = published.models.find(m => m.catalog?.model === 'unmatched-video-x');
    assert.ok(unmatched);
    assert.equal(unmatched.catalog.enabled, false);
    assert.equal(unmatched.pricing.amount, 4.5);

    const noop = await source.sync({ store, validator, actor: 'test' });
    assert.equal(noop.changed, false);
    assert.equal(noop.summary.updated, 0);
    assert.equal(noop.summary.unchanged, 2);
    assert.equal(store.current('stable').config.revision, first.saved.revision);

    // Admin unassigns seedance-2.5 (`routeGroup: ''`); subsequent sync must preserve `visible: false`.
    const unassigned = moveCatalogModel(store.current('stable').config, sd.id, '');
    store.save(unassigned, { actor: 'test', note: 'unassign seedance-2.5', channel: 'stable' });
    await source.sync({ store, validator, actor: 'test' });
    const afterUnassignSync = store.current('stable').config.models.find(m => m.id === sd.id);
    assert.equal(afterUnassignSync.presentation.routeGroup, '');
    assert.equal(afterUnassignSync.presentation.visible, false);
    const reAssigned = moveCatalogModel(store.current('stable').config, sd.id, 'video:enterprise-vids-example-com-video');
    store.save(reAssigned, { actor: 'test', note: 'reassign seedance-2.5', channel: 'stable' });

    const refreshedSd = store.current('stable').config.models.find(m => m.id === sd.id);
    const beforePresentation = structuredClone(refreshedSd.presentation);
    currentSnapshot = {
        ...currentSnapshot,
        accounts: [currentSnapshot.accounts[0]],
        pricing: [currentSnapshot.pricing[1]]
    };

    const second = await source.sync({ store, validator, actor: 'test' });
    assert.equal(second.changed, true);
    assert.ok(second.summary.missingFromUpstream.includes('seedance-2.5'));
    const afterDisabled = store.current('stable').config.models.find(m => m.catalog?.model === 'seedance-2.5');
    assert.equal(afterDisabled.catalog.enabled, false);
    assert.deepEqual(afterDisabled.presentation, beforePresentation);

    const viewJson = JSON.stringify(source.view());
    assert.equal(source.view().db.hasPassword, true);
    assert.ok(!viewJson.includes(secretPw));
    const stateText = fs.readFileSync(path.join(dataDir, 'enterprise-source-state.json'), 'utf8');
    assert.ok(!stateText.includes(secretPw));
});

test('enterprise mode server mounts prefixed UI/API, enforces auth+CSRF, and blocks site-sources sync', async t => {
    const dataDir = makeTempDir(t);
    const seedPath = path.join(dataDir, 'enterprise-seed.json');
    const templatesPath = path.join(dataDir, 'enterprise-templates.json');
    const baseSeed = JSON.parse(fs.readFileSync(DEFAULT_SEED_PATH, 'utf8'));
    const { seed, templates } = buildEnterpriseSeedAndTemplates({ baseConfig: baseSeed, host: 'vids.example.com' });
    fs.writeFileSync(seedPath, JSON.stringify(seed, null, 2), 'utf8');
    fs.writeFileSync(templatesPath, JSON.stringify(templates, null, 2), 'utf8');

    const snapshot = {
        generatedAt: '2026-11-29T00:00:00.000Z',
        groups: [{ id: 2, name: '视频中转', platform: 'openai', status: 'active' }],
        accounts: [{
            id: 2, name: '上游B', platform: 'openai', status: 'active', schedulable: true,
            groupId: 2, priority: 1, modelMapping: { 'seedance-2.5': 'seedance-2.5' }
        }],
        channels: [{ id: 1, name: '视频中转', status: 'active', groupId: 2 }],
        pricing: [{
            id: 97, channelId: 1, models: ['seedance-2.5'], billingMode: 'video',
            perRequestPrice: null, videoBillingUnit: 'request', intervals: [{ tier: '720P', price: '2.90' }]
        }]
    };

    const instance = await createConfigServer({
        host: '127.0.0.1',
        port: 0,
        dataDir,
        seedPath,
        templatesPath,
        mode: 'enterprise',
        basePath: '/canvas-config',
        sub2apiHost: 'vids.example.com',
        sub2apiGroupIds: [2],
        passwordRecord: hashPassword('enterprise-pw-123'),
        enterpriseQuery: async () => snapshot,
        logger: silentLogger
    });
    t.after(() => instance.close());

    const base = `http://127.0.0.1:${instance.port}`;
    assert.equal((await fetch(`${base}/canvas-config/admin/enterprise-source`, { headers: { Accept: 'application/json' } })).status, 401);

    const loginRes = await fetch(`${base}/canvas-config/admin/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'admin', password: 'enterprise-pw-123' }),
        redirect: 'manual'
    });
    assert.equal(loginRes.status, 303);
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    const adminRes = await fetch(`${base}/canvas-config/admin`, { headers: { cookie } });
    assert.equal(adminRes.status, 200);
    const adminHtml = await adminRes.text();
    assert.match(adminHtml, /data-admin-nav="enterprise"/);
    assert.doesNotMatch(adminHtml, /data-admin-nav="sites"/);
    assert.doesNotMatch(adminHtml, /data-admin-nav="diagnostics"/);
    assert.match(adminHtml, /src="\/canvas-config\/admin\/assets\/admin-enterprise-client\.mjs"/);
    const csrf = adminHtml.match(/name="csrf" value="([^"]+)"/)[1];

    const noCsrfSync = await fetch(`${base}/canvas-config/admin/enterprise-source/sync`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', Accept: 'application/json' },
        body: '{}'
    });
    assert.equal(noCsrfSync.status, 403);

    const siteSyncBlocked = await fetch(`${base}/canvas-config/admin/site-sources/sync`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, Accept: 'application/json' },
        body: JSON.stringify({ baseUrl: 'https://xingapi.top' })
    });
    assert.equal(siteSyncBlocked.status, 400);
    assert.match((await siteSyncBlocked.json()).error, /企业 CONFIG 只能从企业站 Sub2API 同步/);

    const syncRes = await fetch(`${base}/canvas-config/admin/enterprise-source/sync`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, Accept: 'application/json' },
        body: '{}'
    });
    assert.equal(syncRes.status, 200);
    const synced = await syncRes.json();
    assert.equal(synced.changed, true);

    const cfgRes = await fetch(`${base}/config?capabilities=relay-ai`);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.ok(cfg.models.some(m => m.catalog?.model === 'seedance-2.5'));
});

test('personal mode returns 404 for enterprise-source endpoints', async t => {
    const dataDir = makeTempDir(t);
    const instance = await createConfigServer({
        host: '127.0.0.1',
        port: 0,
        dataDir,
        passwordRecord: hashPassword('personal-pw-123'),
        logger: silentLogger
    });
    t.after(() => instance.close());
    const res = await fetch(`http://127.0.0.1:${instance.port}/admin/enterprise-source`);
    assert.equal(res.status, 404);
});

test('enterprise source auto-extracts 5 live Sub2API video specs in CNY and passes schema validation', async t => {
    const dataDir = makeTempDir(t);
    const seedPath = path.join(dataDir, 'enterprise-seed.json');
    const templatesPath = path.join(dataDir, 'enterprise-templates.json');
    const baseSeed = JSON.parse(fs.readFileSync(DEFAULT_SEED_PATH, 'utf8'));
    const { seed, templates } = buildEnterpriseSeedAndTemplates({ baseConfig: baseSeed, host: 'vids.ravenhash.org' });
    fs.writeFileSync(seedPath, JSON.stringify(seed, null, 2), 'utf8');
    fs.writeFileSync(templatesPath, JSON.stringify(templates, null, 2), 'utf8');

    const store = createConfigStore({ dataDir: path.join(dataDir, 'store'), seedPath, logger: silentLogger });
    store.ensureSeed();
    const validator = await createValidator({ schemaPath: SCHEMA_PATH });

    const liveLikeSnapshot = {
        generatedAt: '2026-11-30T00:00:00.000Z',
        groups: [{ id: 2, name: '视频中转', platform: 'openai', status: 'active' }],
        accounts: [{
            id: 1,
            name: '视频源',
            platform: 'openai',
            status: 'active',
            schedulable: true,
            groupId: 2,
            priority: 1,
            modelMapping: {
                'seedance-2.5': 'seedance-2.5',
                'seedance2.5-V': 'seedance2.5-V',
                'seedance-933': 'seedance-933',
                'seedance2.0-933-C': 'seedance2.0-933-C',
                'seedance2.0-fast': 'seedance2.0-fast'
            }
        }],
        channels: [{ id: 1, name: '视频中转', status: 'active', groupId: 2 }],
        pricing: [
            { id: 94, channelId: 1, models: ['seedance-933'], billingMode: 'video', intervals: [{ tier: '720P', price: '2.70' }] },
            { id: 95, channelId: 1, models: ['seedance2.0-933-C'], billingMode: 'video', intervals: [{ tier: '720P', price: '3.00' }] },
            { id: 96, channelId: 1, models: ['seedance2.5-V'], billingMode: 'video', intervals: [{ tier: '720P', price: '4.90' }] },
            { id: 97, channelId: 1, models: ['seedance-2.5'], billingMode: 'video', intervals: [{ tier: '720P', price: '2.90' }] },
            { id: 98, channelId: 1, models: ['seedance2.0-fast'], billingMode: 'video', intervals: [{ tier: '720P', price: '1.00' }] }
        ],
        descriptions: {
            'seedance-933': '官转2.0 主推 ！返官链（直传）  满血2.0，参考9图片 0视频 3音频  720P ，原生过真人，可生成4-15秒',
            'seedance2.0-933-c': 'C渠道 满血2.0 参考9图片 3视频 3音频  720P ，过真人，可生成4-15秒 按条收费',
            'seedance2.0-fast': '参考9图片 3视频 3音频  720P ，原生过真人，可生成4-15秒，15000字符上限，按条收费',
            'seedance2.5-v': 'V渠道- 返扣子官链，参考：30图片 10 视频 10 音频 720P 原生过真人  支持4-30秒 支持全比例'
        }
    };

    const source = createEnterpriseSource({
        dataDir,
        host: 'vids.ravenhash.org',
        groupIds: [2],
        siteName: '企业站',
        templatesPath,
        queryImpl: async () => liveLikeSnapshot
    });

    const synced = await source.sync({ store, validator, actor: 'test' });
    assert.equal(synced.changed, true);
    assert.deepEqual(synced.unmatched, []);

    const cfg = store.current('stable').config;
    const byModel = new Map(cfg.models.map(m => [m.catalog.model, m]));

    const v25 = byModel.get('seedance2.5-V');
    assert.equal(v25.catalog.enabled, true);
    assert.equal(v25.pricing.currency, 'CNY');
    assert.equal(v25.pricing.amount, 4.9);
    assert.equal(v25.options.resolutionTier.value, '720p');
    assert.equal(v25.options.duration.min, 4);
    assert.equal(v25.options.duration.max, 30);
    assert.equal(v25.capabilities.referenceImages.max, 30);
    assert.equal(v25.capabilities.referenceVideos.supported, true);
    assert.equal(v25.capabilities.referenceVideos.max, 10);
    assert.equal(v25.capabilities.referenceAudios.max, 10);

    const sd25 = byModel.get('seedance-2.5');
    assert.equal(sd25.pricing.currency, 'CNY');
    assert.equal(sd25.pricing.amount, 2.9);
    assert.equal(sd25.options.duration.min, 5);
    assert.equal(sd25.options.duration.max, 30);
    assert.equal(sd25.capabilities.referenceImages.max, 30);
    assert.equal(sd25.capabilities.referenceVideos.supported, false);
    assert.equal(sd25.capabilities.referenceAudios.max, 10);

    const m933 = byModel.get('seedance-933');
    assert.equal(m933.options.duration.max, 15);
    assert.equal(m933.capabilities.referenceImages.max, 9);
    assert.equal(m933.capabilities.referenceVideos.supported, false);
    assert.equal(m933.capabilities.referenceAudios.max, 3);

    const fast = byModel.get('seedance2.0-fast');
    assert.equal(fast.capabilities.referenceImages.max, 9);
    assert.equal(fast.capabilities.referenceVideos.supported, false);
    assert.equal(fast.capabilities.referenceVideos.max, 0);
    assert.equal(fast.capabilities.referenceAudios.max, 3);
    assert.match(fast.presentation.description, /0视频/);
});
