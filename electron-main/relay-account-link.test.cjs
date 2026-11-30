const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { listRelayAccounts, resolveRelayAccounts, createRelayAccount, requestAccountJson, RelayAccountDelivery } = require('./relay-account-link.cjs');

const token = (id, patch = {}) => ({ id, user_id: 'user1', name: `Key ${id}`, token_key: `sk-fixtureOnly${id}123`, is_active: 1, ...patch });
function fixture(tokens = [token(1), token(2)]) {
    const calls = [];
    const options = { site: 'art', origin: 'https://art.ravenhash.org', auth: 'login-fixture', stillCurrent: async () => true,
        session: { fetch: async (url, init) => {
            calls.push({ url, ...init });
            assert.equal(init.redirect, 'error');
            assert.equal(init.headers.Authorization, 'Bearer login-fixture');
            assert.equal(init.method, 'GET', 'Listing and importing existing art keys must never create a key');
            if (url.endsWith('/user/profile')) return Response.json({ id: 'user1', username: 'Fixture', is_active: 1 });
            return Response.json({ data: tokens });
        } } };
    return { options, calls, tokens };
}

test('list returns existing key metadata only, excludes foreign keys and labels unavailable keys', async () => {
    const h = fixture([token(1), token(2, { is_active: 0 }), token(3, { only_playground: 1 }),
        token(4, { expires_at: '2000-01-01 00:00:00' }), token(5, { user_id: 'other' })]);
    const result = await listRelayAccounts(h.options);
    assert.deepEqual(result.tokens.map(value => [value.id, value.enabled]), [['1', true], ['2', false], ['3', false], ['4', false]]);
    assert.doesNotMatch(JSON.stringify(result), /fixtureOnly|login-fixture|token_key|apiKey/);
    assert.deepEqual((await listRelayAccounts(fixture([]).options)).tokens, []);
});

test('only explicitly selected keys are returned and no new key is ever created', async () => {
    const h = fixture();
    const accounts = await resolveRelayAccounts(h.options, { userId: 'user1', tokenIds: ['2'] });
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].tokenId, '2');
    assert.equal(accounts[0].apiKey, 'sk-fixtureOnly2123');
    assert.equal(accounts[0].tokenName, 'Key 2');
    assert.equal(h.calls.some(call => call.method === 'POST'), false);
});

test('large key lists read every page before presenting the selection', async () => {
    const h = fixture();
    const base = h.options.session.fetch;
    const pages = [];
    h.options.session.fetch = async (url, init) => {
        if (url.endsWith('/user/profile')) return base(url, init);
        const page = Number(new URL(url).searchParams.get('page'));
        pages.push(page);
        return Response.json({ total: 205, data: Array.from({ length: page === 3 ? 5 : 100 }, (_, index) => token((page - 1) * 100 + index + 1)) });
    };
    const catalog = await listRelayAccounts(h.options);
    assert.deepEqual(pages, [1, 2, 3]);
    assert.equal(catalog.tokens.length, 205);
});

test('selection is revalidated for deletion, revocation, user changes and forged IDs before delivery', async () => {
    const h = fixture();
    await listRelayAccounts(h.options);
    h.tokens[1].is_active = 0;
    for (const selection of [{ userId: 'user1', tokenIds: ['2'] }, { userId: 'other', tokenIds: ['1'] },
        { userId: 'user1', tokenIds: ['999'] }, { userId: 'user1', tokenIds: ['1', '1'] }, { userId: 'user1', tokenIds: [] }]) {
        await assert.rejects(resolveRelayAccounts(h.options, selection));
    }
    await assert.rejects(resolveRelayAccounts({ ...h.options, stillCurrent: async () => false }, { userId: 'user1', tokenIds: ['1'] }));
});

test('New API fetches full secrets only for selected keys and does not call key creation', async () => {
    const calls = [];
    const options = { site: 'ai', origin: 'https://ai.ravenhash.org', auth: 'image-login', userId: '7', stillCurrent: async () => true,
        session: { fetch: async (url, init) => {
            calls.push({ url, ...init });
            assert.equal(init.headers['New-Api-User'], '7');
            if (url.endsWith('/user/self')) return Response.json({ success: true, data: { id: 7, username: 'Image', status: 1 } });
            if (url.endsWith('/token/2/key')) return Response.json({ success: true, data: { key: 'selectedFixture123' } });
            assert.equal(init.method, 'GET');
            assert.equal(new URL(url).searchParams.get('page_size'), '100');
            return Response.json({ success: true, data: { items: [1, 2].map(id => ({ id, user_id: 7, name: `Image ${id}`,
                group: id === 1 ? 'text' : 'image', status: 1, expired_time: -1, key: 'masked***' })), total: 2 } });
        } } };
    const listed = await listRelayAccounts(options);
    assert.deepEqual(listed.tokens.map(item => item.group), ['text', 'image']);
    assert.equal(calls.some(call => call.method === 'POST'), false);
    const selected = await resolveRelayAccounts(options, { userId: listed.userId, tokenIds: ['2'] });
    assert.equal(selected[0].apiKey, 'sk-selectedFixture123');
    assert.equal(selected[0].group, 'image');
    assert.deepEqual(calls.filter(call => call.method === 'POST').map(call => new URL(call.url).pathname), ['/api/token/2/key']);
});

test('HTTP failures retain auth-expiry classification without revealing server response bodies', async () => {
    const session = { fetch: async () => new Response('secret-key upstream-price', { status: 401 }) };
    await assert.rejects(requestAccountJson(session, 'https://art.ravenhash.org', 'secret', '/api/v1/tokens'), error => {
        assert.equal(error.code, 'RELAY_AUTH_EXPIRED'); assert.doesNotMatch(error.message, /secret|upstream/); return true;
    });
    session.fetch = async () => new Response('x'.repeat(1024 * 1024 + 1));
    await assert.rejects(requestAccountJson(session, 'https://art.ravenhash.org', 'secret', '/api/v1/tokens'));
});

test('account sync reports allowlisted causes without echoing renderer errors or credentials', async () => {
    const web = new EventEmitter(); web.isDestroyed = () => false;
    let id; web.send = (_channel, payload) => { id = payload.id; };
    const delivery = new RelayAccountDelivery();
    const known = delivery.send(web, []);
    const rejected = assert.rejects(known, /权限核验失败/);
    delivery.complete(web, id, { success: false, code: 'RELAY_PERMISSION_CHECK_FAILED', message: 'sk-private-fixture' });
    await rejected;
    const unknown = delivery.send(web, []);
    const hidden = assert.rejects(unknown, error => !error.message.includes('private') && /导入未完成/.test(error.message));
    delivery.complete(web, id, { success: false, code: 'sk-private-fixture', message: 'private response' });
    await hidden;
});

test('selection and persistence replies are scoped to the initiating canvas', async () => {
    const web = new EventEmitter(); web.isDestroyed = () => false;
    let sent; web.send = (channel, payload) => { sent = { channel, ...payload }; };
    const delivery = new RelayAccountDelivery();
    const pending = delivery.select(web, { tokens: [{ id: '2', name: 'Key 2' }] });
    assert.equal(sent.channel, 'relay-account:select');
    assert.equal(delivery.complete({}, sent.id, { tokenIds: ['2'] }), false);
    delivery.complete(web, sent.id, { tokenIds: ['2'] });
    assert.deepEqual(await pending, ['2']);
    const canceled = delivery.select(web, {});
    delivery.complete(web, sent.id, { canceled: true });
    assert.equal(await canceled, null);
    const saving = delivery.send(web, { apiKey: 'fixture' });
    delivery.complete(web, sent.id, { success: true });
    await saving;
    assert.equal(delivery.pending.size, 0);
    assert.equal(web.listenerCount('destroyed'), 0);
});

test('missing save replies and closing the selection window release pending requests', async () => {
    const web = new EventEmitter(); web.isDestroyed = () => false; web.send = () => {};
    const delivery = new RelayAccountDelivery({ timeout: 10 });
    await assert.rejects(delivery.send(web, {}));
    const selecting = delivery.select(web, {});
    web.emit('destroyed');
    await assert.rejects(selecting);
    assert.equal(delivery.pending.size, 0);
});

function creationFixture() {
    const h = { calls: [], tokens: [], records: new Map(), userId: 7, group: 'members', groups: { auto: {}, members: {} },
        defaultAuto: true, responseStatus: 200, result: { success: true }, inserted: true, throwAfterInsert: false, malformed: false };
    h.options = { site: 'ai', origin: 'https://ai.ravenhash.org', auth: '', userId: '7', stillCurrent: async () => true,
        creationState: { get: id => h.records.get(id), set: (id, value) => { if (value) h.records.set(id, value); else h.records.delete(id); } },
        session: { fetch: async (url, init) => {
            h.calls.push({ url, ...init });
            assert.equal(init.redirect, 'error');
            assert.equal(init.headers['New-Api-User'], '7');
            assert.equal(init.headers.Authorization, undefined);
            const address = new URL(url);
            if (address.pathname === '/api/user/self') return Response.json({ success: true, data: { id: h.userId, username: 'Fixture', status: 1, group: h.group } });
            if (address.pathname === '/api/status') return Response.json({ success: true, data: { default_use_auto_group: h.defaultAuto } });
            if (address.pathname === '/api/user/self/groups') return Response.json({ success: true, data: h.groups });
            if (/^\/api\/token\/\d+\/key$/.test(address.pathname)) return Response.json({ success: true, data: { key: 'canvasFixtureOnly123' } });
            if (address.pathname === '/api/token/' && init.method === 'POST') {
                assert.equal(h.records.get('7')?.pending, true, 'Creation intent must be durable before the request');
                const body = JSON.parse(init.body);
                if (h.inserted) h.tokens.push({ id: 1, user_id: 7, status: 1, expired_time: -1, name: body.name, group: body.group });
                if (h.throwAfterInsert) throw new Error('private transport response');
                return h.malformed ? new Response('<html>private</html>', { status: h.responseStatus }) : Response.json(h.result, { status: h.responseStatus });
            }
            assert.equal(address.pathname, '/api/token/');
            assert.equal(address.searchParams.get('size'), '100');
            return Response.json({ success: true, data: { items: h.tokens, total: h.tokens.length } });
        } } };
    h.creations = () => h.calls.filter(call => new URL(call.url).pathname === '/api/token/' && call.method === 'POST');
    return h;
}

test('confirmed empty New API account creates one Corvas key with website defaults and a permitted auto group', async () => {
    const h = creationFixture();
    const account = await createRelayAccount(h.options);
    assert.equal(h.creations().length, 1);
    assert.deepEqual(JSON.parse(h.creations()[0].body), { name: 'Corvas', remain_quota: 0, expired_time: -1, unlimited_quota: true,
        model_limits_enabled: false, model_limits: '', allow_ips: '', allow_user_quota_query: true,
        group: 'auto', auto_groups: [], cross_group_retry: true });
    assert.equal(account.tokenName, 'Corvas');
    assert.equal(account.apiKey, 'sk-canvasFixtureOnly123');
    assert.equal(account.userId, '7');
    assert.equal(account.group, 'auto');
    assert.equal(h.records.size, 0);
});

test('creation uses the verified user group when auto is unavailable and never guesses another group', async () => {
    for (const override of [{ defaultAuto: false }, { groups: { members: {} } }]) {
        const h = Object.assign(creationFixture(), override);
        const account = await createRelayAccount(h.options);
        assert.equal(account.group, 'members');
        assert.equal(JSON.parse(h.creations()[0].body).cross_group_retry, false);
    }
    const h = creationFixture(); h.groups = { expensiveProvider: {} };
    await assert.rejects(createRelayAccount(h.options), /网页选择分组/);
    assert.equal(h.creations().length, 0);
    assert.equal(h.records.size, 0);
});

test('an existing Corvas key is reused, unrelated or ambiguous keys never trigger another creation', async () => {
    const h = creationFixture();
    h.tokens = [{ id: 1, user_id: 7, name: 'Corvas', status: 1, expired_time: -1, group: 'members' }];
    h.records.set('7', { name: 'Corvas', pending: true });
    assert.equal((await createRelayAccount(h.options)).tokenId, '1');
    assert.equal(h.records.size, 0);
    assert.equal(h.creations().length, 0);
    h.tokens.push({ ...h.tokens[0], id: 2 });
    await assert.rejects(createRelayAccount(h.options), /多个 Corvas/);
    h.tokens = [{ ...h.tokens[0], name: 'Other' }];
    await assert.rejects(createRelayAccount(h.options), /账号已有 API Key/);
    assert.equal(h.creations().length, 0);
});

test('concurrent create confirmations share one mutation and revalidate the account before returning', async () => {
    const h = creationFixture();
    const results = await Promise.all([createRelayAccount(h.options), createRelayAccount(h.options), createRelayAccount(h.options)]);
    assert.equal(h.creations().length, 1);
    assert.deepEqual(results.map(account => account.tokenId), ['1', '1', '1']);
});

test('response loss or a malformed creation response recovers only an exact Corvas key', async () => {
    for (const override of [{ responseStatus: 503 }, { throwAfterInsert: true }, { malformed: true }]) {
        const h = Object.assign(creationFixture(), override);
        assert.equal((await createRelayAccount(h.options)).tokenId, '1');
        assert.equal(h.creations().length, 1);
        assert.equal(h.records.size, 0);
    }
});

test('unknown creation remains pending across a fresh session and cannot submit again', async () => {
    const h = creationFixture(); h.inserted = false; h.responseStatus = 503;
    await assert.rejects(createRelayAccount(h.options), { code: 'RELAY_KEY_CREATE_UNKNOWN' });
    assert.equal(h.creations().length, 1);
    assert.equal(h.records.get('7').pending, true);
    const restarted = { ...h.options, session: { fetch: h.options.session.fetch } };
    await assert.rejects(createRelayAccount(restarted), { code: 'RELAY_KEY_CREATE_UNKNOWN' });
    assert.equal(h.creations().length, 1);
    assert.doesNotMatch(JSON.stringify([...h.records]), /secret|apiKey|canvasFixtureOnly/);
});

test('definite rejection clears creation intent while ambiguous HTTP failures retain it', async () => {
    for (const status of [400, 401, 403, 429]) {
        const h = creationFixture(); h.inserted = false; h.responseStatus = status;
        await assert.rejects(createRelayAccount(h.options));
        assert.equal(h.records.size, 0);
        assert.equal(h.creations().length, 1);
    }
    const denied = creationFixture(); denied.inserted = false; denied.result = { success: false, message: 'private pricing/key' };
    await assert.rejects(createRelayAccount(denied.options), error => !/private/.test(error.publicMessage));
    assert.equal(denied.records.size, 0);
    for (const status of [408, 499, 500]) {
        const h = creationFixture(); h.inserted = false; h.responseStatus = status;
        await assert.rejects(createRelayAccount(h.options), { code: 'RELAY_KEY_CREATE_UNKNOWN' });
        assert.equal(h.records.get('7').pending, true);
    }
});

test('identity loss after persisting intent but before POST clears that unsent attempt', async () => {
    for (const throws of [false, true]) {
        const h = creationFixture();
        h.options.stillCurrent = async () => {
            if (!h.records.has('7')) return true;
            if (throws) throw new Error('Window destroyed');
            return false;
        };
        await assert.rejects(createRelayAccount(h.options), /登录账户已变化/);
        assert.equal(h.creations().length, 0);
        assert.equal(h.records.size, 0);
    }
});

test('creation requires a durable journal and only accepts the New API flow', async () => {
    const h = creationFixture();
    await assert.rejects(createRelayAccount({ ...h.options, creationState: null }));
    await assert.rejects(createRelayAccount({ ...h.options, site: 'art' }));
    assert.equal(h.calls.length, 0);
    h.options.creationState.set = () => { throw new Error('Disk unavailable'); };
    await assert.rejects(createRelayAccount(h.options));
    assert.equal(h.creations().length, 0);
});

test('New API pagination honors a server page-size cap before treating the Key list as complete', async () => {
    const h = creationFixture();
    const original = h.options.session.fetch;
    h.options.session.fetch = async (url, init) => {
        if (!url.includes('/api/token/?')) return original(url, init);
        const page = Number(new URL(url).searchParams.get('p'));
        return Response.json({ success: true, data: { total: 12, items: Array.from({ length: page === 1 ? 10 : 2 }, (_, index) => ({
            id: (page - 1) * 10 + index + 1, user_id: 7, name: 'Existing', status: 1, expired_time: -1
        })) } });
    };
    assert.equal((await listRelayAccounts(h.options)).tokens.length, 12);
});

test('an unexpectedly empty page cannot authorize creating a Key from an incomplete list', async () => {
    const h = creationFixture();
    const original = h.options.session.fetch;
    h.options.session.fetch = (url, init) => url.includes('/api/token/?')
        ? Response.json({ success: true, data: { total: 1, items: [] } }) : original(url, init);
    await assert.rejects(createRelayAccount(h.options), /列表不完整/);
    assert.equal(h.creations().length, 0);
});

test('create confirmation is delivered as an explicit action, without a credential or automatic import', async () => {
    const web = new EventEmitter(); web.isDestroyed = () => false;
    let id; web.send = (_channel, payload) => { id = payload.id; };
    const delivery = new RelayAccountDelivery();
    const selected = delivery.select(web, { site: 'ai', tokens: [] });
    delivery.complete(web, id, { create: true });
    assert.deepEqual(await selected, { create: true });
});

test('Sub2API empty enterprise account creates a Corvas key in the available OpenAI video group and resolves user rate multiplier', async () => {
    const records = new Map();
    const keys = [];
    const posts = [];
    const options = {
        site: 'vids',
        origin: 'https://vids.ravenhash.org',
        auth: 'sub2api-jwt-token',
        stillCurrent: async () => true,
        creationState: {
            get: id => records.get(id) || null,
            set: (id, val) => { if (val === null) records.delete(id); else records.set(id, val); }
        },
        session: {
            fetch: async (url, init) => {
                const pathname = new URL(url).pathname;
                if (pathname === '/api/v1/auth/me') {
                    return Response.json({ code: 0, data: { id: 9, email: 'partner@company.cn', status: 'active' } });
                }
                if (pathname === '/api/v1/groups/rates') {
                    return Response.json({ code: 0, data: { '2': 2.758621 } });
                }
                if (pathname === '/api/v1/groups/available') {
                    return Response.json({
                        code: 0,
                        data: [
                            { id: 1, name: 'default', platform: 'anthropic', status: 'active' },
                            { id: 2, name: '视频中转', platform: 'openai', status: 'active', rate_multiplier: 1 }
                        ]
                    });
                }
                if (pathname === '/api/v1/keys' && init.method === 'POST') {
                    const body = JSON.parse(init.body);
                    posts.push(body);
                    const created = {
                        id: 41,
                        user_id: 9,
                        name: body.name,
                        group_id: body.group_id,
                        group: { id: body.group_id, name: '视频中转', rate_multiplier: 1 },
                        key: 'sk-createdSub2ApiCorvasKey987654',
                        status: 'active',
                        quota: 0,
                        quota_used: 0
                    };
                    keys.push(created);
                    return Response.json({ code: 0, data: created });
                }
                if (pathname === '/api/v1/keys') {
                    return Response.json({ code: 0, data: { total: keys.length, items: [...keys] } });
                }
                throw new Error(`Unexpected URL ${url}`);
            }
        }
    };

    const account = await createRelayAccount(options);
    assert.deepEqual(posts, [{ name: 'Corvas', group_id: 2 }]);
    assert.equal(account.site, 'vids');
    assert.equal(account.userId, '9');
    assert.equal(account.username, 'partner@company.cn');
    assert.equal(account.tokenName, 'Corvas');
    assert.equal(account.group, '视频中转');
    assert.equal(account.rateMultiplier, 2.758621);
    assert.equal(account.apiKey, 'sk-createdSub2ApiCorvasKey987654');
    assert.equal(records.size, 0);
});
