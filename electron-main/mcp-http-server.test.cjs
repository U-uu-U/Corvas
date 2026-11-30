const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const FlowCanvasBridge = require('./mcp-bridge');
const { DEFAULT_MCP_CONFIG } = require('../shared/plan-service-core.cjs');
const { ACCOUNT_TOOL_DEFINITIONS } = require('../shared/account-tools.cjs');

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(error => error ? reject(error) : resolve(port));
        });
    });
}

async function startBridge(t, config = {}) {
    const port = await freePort();
    const bridge = new FlowCanvasBridge({
        store: { load: () => ({ folderGroups: [], activeGroupId: 'group-1', mcp: {} }), save: () => true },
        getMainWindow: () => null
    });
    bridge.start({ ...DEFAULT_MCP_CONFIG, host: '127.0.0.1', port, ...config });
    if (!bridge.server.listening) await new Promise(resolve => bridge.server.once('listening', resolve));
    t.after(() => bridge.stop());
    return { bridge, port, url: new URL(`http://127.0.0.1:${port}/mcp`) };
}

async function connect(t, url) {
    const client = new Client({ name: 'corvas-http-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(url));
    t.after(() => client.close());
    return client;
}

test('Streamable HTTP MCP endpoint lists the same tools and calls through the bridge', async t => {
    const { port, url } = await startBridge(t);
    const client = await connect(t, url);

    assert.equal(client.getServerVersion().name, 'flow-canvas-mcp');
    const { tools } = await client.listTools();
    const names = tools.map(tool => tool.name);
    assert.ok(names.includes('flow_canvas.health'));
    assert.ok(names.includes('flow_canvas.board.get_snapshot'));
    assert.ok(names.includes('flow_canvas.handoff.call'));
    assert.deepEqual(tools.filter(tool => tool.name.startsWith('flow_canvas.account.')), ACCOUNT_TOOL_DEFINITIONS);

    const result = await client.callTool({ name: 'flow_canvas.health', arguments: {} });
    const health = JSON.parse(result.content[0].text);
    assert.equal(health.activeGroupId, 'group-1');
    assert.equal(health.mcp.url, `http://127.0.0.1:${port}/mcp`);
});

test('Streamable HTTP MCP endpoint still enforces the allowed tool list', async t => {
    const { url } = await startBridge(t, {
        allowedTools: DEFAULT_MCP_CONFIG.allowedTools.filter(name => name !== 'flow_canvas.context.get_active_group')
    });
    const client = await connect(t, url);
    await assert.rejects(client.callTool({ name: 'flow_canvas.context.get_active_group', arguments: {} }), /not allowed/);
});

test('HTTP account tools call the account executor without invoking the internal Agent or generation', async t => {
    const { bridge, url } = await startBridge(t);
    const calls = [];
    bridge.setAccountExecutor(async (name, body) => { calls.push({ name, body }); return { revision: 9, applied: name.endsWith('.select') }; });
    bridge.agentExecutor = () => { throw new Error('Internal Agent must not handle account tools'); };
    bridge._generateImage = () => { throw new Error('Account tools must not generate images'); };
    const client = await connect(t, url);
    const inputs = [{ kind: 'image' }, { accountId: 'saved-image-account', baseRevision: 8 },
        { accountId: 'saved-image-account', model: 'gpt-image-2', kind: 'image', baseRevision: 9 }];
    for (const [index, tool] of ACCOUNT_TOOL_DEFINITIONS.entries()) {
        const result = await client.callTool({ name: tool.name, arguments: inputs[index] });
        assert.deepEqual(JSON.parse(result.content[0].text), { revision: 9, applied: tool.name.endsWith('.select') });
    }
    assert.deepEqual(calls, ACCOUNT_TOOL_DEFINITIONS.map((tool, index) => ({ name: tool.name, body: inputs[index] })));
});

test('explicitly disabled HTTP account tools never reach the account executor', async t => {
    const { bridge, url } = await startBridge(t, {
        allowedTools: DEFAULT_MCP_CONFIG.allowedTools.filter(name => !name.startsWith('flow_canvas.account.'))
    });
    let calls = 0;
    bridge.setAccountExecutor(() => { calls++; throw new Error('must not run'); });
    const client = await connect(t, url);
    for (const tool of ACCOUNT_TOOL_DEFINITIONS) await assert.rejects(client.callTool({ name: tool.name, arguments: {} }), /not allowed/);
    assert.equal(calls, 0);
});

test('Streamable HTTP MCP endpoint rejects unknown tools as MCP errors', async t => {
    const { url } = await startBridge(t);
    const client = await connect(t, url);
    await assert.rejects(client.callTool({ name: 'flow_canvas.missing', arguments: {} }), /Unknown tool/);
});

test('HTTP image permission denial cannot fall back or write builtin output', async t => {
    const { bridge, url } = await startBridge(t, {
        allowedTools: DEFAULT_MCP_CONFIG.allowedTools.filter(name => name !== 'flow_canvas.image.generate')
    });
    let generationCalls = 0;
    let contextReads = 0;
    bridge._generateImage = () => { generationCalls++; throw new Error('must not generate'); };
    bridge._context = () => { contextReads++; throw new Error('must not read source files'); };
    const client = await connect(t, url);
    for (const provider of ['auto', 'builtin']) {
        await assert.rejects(client.callTool({ name: 'flow_canvas.image.generate',
            arguments: { provider, prompt: 'Permission test', addToCanvas: false } }), /not allowed/);
    }
    assert.equal(generationCalls, 0);
    assert.equal(contextReads, 0);
});

test('HTTP image failures retain the provider error without a second attempt or local output', async t => {
    const { bridge, url } = await startBridge(t);
    let calls = 0;
    bridge._generateImage = () => { calls++; throw new Error('Provider submission timed out'); };
    bridge._context = () => { throw new Error('Unexpected fallback'); };
    const client = await connect(t, url);
    await assert.rejects(client.callTool({ name: 'flow_canvas.image.generate', arguments: { prompt: 'Failure test' } }),
        /Provider submission timed out/);
    assert.equal(calls, 1);
});

test('closeServer stops listening, keeps renderer readiness, and start restarts it', async t => {
    const { bridge, port, url } = await startBridge(t);
    bridge.setBoardToolsReady(true);
    bridge.closeServer();
    assert.equal(bridge.server, null);
    assert.equal(bridge.boardToolsReady, true);
    await assert.rejects(fetch(`http://127.0.0.1:${port}/health`));

    bridge.start({ ...DEFAULT_MCP_CONFIG, host: '127.0.0.1', port });
    if (!bridge.server.listening) await new Promise(resolve => bridge.server.once('listening', resolve));
    const client = await connect(t, url);
    const result = await client.callTool({ name: 'flow_canvas.health', arguments: {} });
    assert.equal(JSON.parse(result.content[0].text).mcp.port, port);
});

test('a port already in use is reported and leaves the bridge restartable', async t => {
    const port = await freePort();
    const blocker = net.createServer();
    await new Promise(resolve => blocker.listen(port, '127.0.0.1', resolve));
    t.after(() => blocker.close());
    const bridge = new FlowCanvasBridge({
        store: { load: () => ({ folderGroups: [], mcp: {} }), save: () => true },
        getMainWindow: () => null
    });
    t.after(() => bridge.stop());
    bridge.start({ ...DEFAULT_MCP_CONFIG, host: '127.0.0.1', port });
    await new Promise(resolve => bridge.server.once('error', () => setImmediate(resolve)));
    assert.equal(bridge.server, null);
    assert.equal(bridge.lastListenError, `端口 ${port} 已被占用`);
});

test('Streamable HTTP MCP endpoint rejects foreign Host and Origin headers', async t => {
    const { port } = await startBridge(t);
    const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
    const post = headers => new Promise((resolve, reject) => {
        const req = require('node:http').request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: {
            'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } }, res => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', reject);
        req.end(init);
    });
    assert.equal(await post({ Host: 'evil.example' }), 403);
    assert.equal(await post({ Origin: 'http://evil.example' }), 403);
    assert.equal(await post({}), 200);
});

test('legacy REST routes reject DNS rebinding, cross-site and non-JSON requests', async t => {
    const { port } = await startBridge(t);
    const request = (method, path, headers, body) => new Promise((resolve, reject) => {
        const req = require('node:http').request({ host: '127.0.0.1', port, path, method, headers }, res => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', reject);
        req.end(body);
    });
    const body = JSON.stringify({ prompt: 'x' });
    assert.equal(await request('GET', '/health', { Host: `rebind.example:${port}` }), 403);
    assert.equal(await request('GET', '/health', { Origin: 'https://evil.example' }), 403);
    assert.equal(await request('POST', '/images/generate', { 'Content-Type': 'text/plain' }, body), 403);
    assert.equal(await request('POST', '/images/generate', { Origin: 'null', 'Content-Type': 'application/json' }, body), 403);
    assert.equal(await request('GET', '/health', {}), 200);
    assert.equal(await request('GET', '/health', { Host: `localhost:${port}` }), 200);
    assert.equal(await request('GET', '/health', { Origin: `http://127.0.0.1:${port}` }), 200);
});

test('selectable permission modes enforce standard protection and allow open mode or bearer token auth', async t => {
    const { bridge, port, url } = await startBridge(t);
    const httpReq = (method, path, headers = {}, body = undefined) => new Promise((resolve, reject) => {
        const req = require('node:http').request({ host: '127.0.0.1', port, path, method, headers: {
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers } }, res => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') }));
        });
        req.on('error', reject);
        req.end(body);
    });

    const deniedPatch = await httpReq('PATCH', '/config', {}, JSON.stringify({ port }));
    assert.equal(deniedPatch.status, 403);
    assert.equal(deniedPatch.json.code, 'MCP_PERMISSION_DENIED');

    const deniedEndpoint = await httpReq('POST', '/videos/generate', {}, JSON.stringify({
        prompt: 'x',
        providerConfig: { endpoint: 'https://custom.example/v1', apiKey: 'sk-test' }
    }));
    assert.equal(deniedEndpoint.status, 403);
    assert.equal(deniedEndpoint.json.code, 'MCP_PERMISSION_DENIED');

    assert.equal((await httpReq('POST', '/agent/tools/flow_canvas.account.list', {}, '{}')).status, 404);

    bridge.setSecurityPolicy({ accessMode: 'open' });
    const allowedPatch = await httpReq('PATCH', '/config', {}, JSON.stringify({ port }));
    assert.equal(allowedPatch.status, 200);

    bridge.setSecurityPolicy({ accessMode: 'standard', permissions: { requireAuthToken: true }, authToken: 'secret-token-for-test-123456' });
    assert.equal((await httpReq('GET', '/health')).status, 200);
    assert.equal((await httpReq('GET', '/config')).status, 401);
    assert.equal((await httpReq('GET', '/config', { Authorization: 'Bearer secret-token-for-test-123456' })).status, 200);

    await assert.rejects(connect(t, url), /401|Unauthorized|HTTP/i);
    const authedClient = new Client({ name: 'corvas-authed-test', version: '1.0.0' });
    await authedClient.connect(new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: 'Bearer secret-token-for-test-123456' } }
    }));
    t.after(() => authedClient.close());
    const contextResult = await authedClient.callTool({ name: 'flow_canvas.context.get_active_group', arguments: {} });
    assert.ok(JSON.parse(contextResult.content[0].text).context);
});
