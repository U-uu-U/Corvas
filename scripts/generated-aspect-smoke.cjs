const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { _electron: electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'flow-generated-aspect-'));
    let app;
    try {
        const mediaRoot = path.join(profile, 'data', 'captured');
        await fs.mkdir(mediaRoot, { recursive: true });
        const filePath = path.join(mediaRoot, 'landscape.png');
        if (process.env.FLOW_ASPECT_FIXTURE_FILE) await fs.copyFile(process.env.FLOW_ASPECT_FIXTURE_FILE, filePath);
        else await sharp({ create: { width: 3840, height: 2160, channels: 3, background: '#527c83' } }).png().toFile(filePath);
        const actual = await sharp(filePath).metadata();
        const items = [{ id: 'legacy-result', kind: 'media', mediaType: 'image', filePath, x: 80, y: 80,
            width: 211, height: 264, generation: { nodeType: 'image', replacedGenerator: true } }];
        await fs.writeFile(path.join(profile, 'data/board.json'), JSON.stringify({ version: 1, activeGroupId: 'aspect', items,
            connections: [], folderGroups: [{ id: 'aspect', name: 'Aspect QA', folders: [mediaRoot], savedItems: items,
                connections: [], viewport: { x: 0, y: 0, scale: 1 } }],
            viewport: { x: 0, y: 0, scale: 1 }, mcp: { enabled: false } }));
        await fs.writeFile(path.join(profile, 'fixture-api.json'), JSON.stringify({ version: 1, revision: 1,
            providers: [{ id: 'fixture', capability: 'image', model: 'gpt-image-2', apiKey: 'fixture-only', endpoint: 'http://127.0.0.1:9/v1' }], globalConfig: {} }));
        const env = { ...process.env, FLOW_CANVAS_SMOKE_PROFILE: profile, FLOW_CANVAS_SMOKE_ASAR: path.resolve(__dirname, '..') };
        delete env.ELECTRON_RUN_AS_NODE;
        delete env.FLOW_CANVAS_SMOKE_LIVE;
        app = await electron.launch({ executablePath: require('electron'), args: ['--disable-gpu', path.join(__dirname, 'agent-smoke-entry.cjs')], env });
        let page;
        for (let attempt = 0; attempt < 120; attempt++) {
            page = app.windows().find(window => /dist[\\/]index\.html/.test(window.url()));
            if (page) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.ok(page);
        const check = async () => {
            await page.waitForFunction(() => Boolean(window.Konva?.stages[0]?.findOne('#legacy-result')?.findOne('.displayNode')?.image()));
            const size = await page.evaluate(() => {
                const node = window.Konva.stages[0].findOne('#legacy-result').findOne('.displayNode');
                return { width: node.width(), height: node.height() };
            });
            assert.ok(Math.abs(size.width / size.height - actual.width / actual.height) < 0.000001, JSON.stringify(size));
            assert.ok(Math.abs(Math.max(size.width, size.height) - 264) < 0.01);
            return size;
        };
        await check();
        const notice = page.locator('#mcpStartupNotice [data-action=close]');
        await notice.waitFor({ state: 'visible', timeout: 5000 });
        await notice.click();
        await page.locator('#mcpStartupNotice').waitFor({ state: 'hidden' });
        const artifacts = path.join(__dirname, '../output/playwright');
        await fs.mkdir(artifacts, { recursive: true });
        for (const [label, width, height] of [['desktop', 1440, 900], ['compact', 900, 760]]) {
            await page.setViewportSize({ width, height });
            await check();
            await page.screenshot({ path: path.join(artifacts, `generated-image-aspect-${label}.png`) });
        }
        await page.reload();
        await check();
        console.log('PASS: generated image uses its decoded pixel ratio; legacy portrait dimensions are corrected at desktop/compact sizes and after reload. No generation submitted.');
    } finally {
        await app?.close();
        assert.ok(profile.startsWith(path.join(os.tmpdir(), 'flow-generated-aspect-')));
        await fs.rm(profile, { recursive: true, force: true });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
