const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { _electron: electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'corvas-drop-'));
    let app;
    try {
        const media = path.join(profile, 'data', 'captured');
        await fs.mkdir(media, { recursive: true });
        const filePath = path.join(media, 'local.png');
        await sharp({ create: { width: 40, height: 30, channels: 3, background: '#7d9b91' } }).png().toFile(filePath);
        const memoryImage = await sharp({ create: { width: 30, height: 40, channels: 3, background: '#a18976' } }).png().toBuffer();
        const invalidPath = path.join(media, 'broken.png');
        await fs.writeFile(invalidPath, '<!DOCTYPE html><html>Not an image</html>');
        await fs.writeFile(path.join(profile, 'data/board.json'), JSON.stringify({
            items: [], connections: [], folderGroups: [], mcp: { enabled: false }, sidebarClosed: true
        }));
        await fs.writeFile(path.join(profile, 'data/relay-browser.json'), JSON.stringify({ onboardingSkipped: true }));
        const env = { ...process.env, FLOW_MCP_SMOKE_PROFILE: profile };
        delete env.ELECTRON_RUN_AS_NODE;
        app = await electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, 'canvas-drop-smoke-entry.cjs')], env });
        let page;
        for (let attempt = 0; attempt < 100; attempt++) {
            page = app.windows().find(window => /dist[\\/]index\.html/.test(window.url()));
            if (page) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.ok(page);
        await page.waitForFunction(() => window.Konva?.stages[0]);
        await page.waitForSelector('[data-login-skip]');
        await page.locator('[data-login-skip]').evaluate(button => button.click());
        const drop = async (kind) => page.evaluate(({ kind, filePath, invalidPath, bytes }) => {
            const transfer = new DataTransfer();
            if (kind !== 'unsupported') {
                const file = new File(['local'], 'local.png', { type: 'image/png' });
                Object.defineProperty(file, 'path', { value: filePath });
                transfer.items.add(file);
                if (kind === 'mixed') transfer.items.add(new File([new Uint8Array(bytes)], 'memory.png', { type: 'image/png' }));
                if (kind === 'mixed') {
                    const broken = new File(['invalid'], 'broken.png', { type: 'image/png' });
                    Object.defineProperty(broken, 'path', { value: invalidPath });
                    transfer.items.add(broken);
                }
            } else transfer.items.add(new File(['unsupported'], 'unknown.bin', { type: 'application/octet-stream' }));
            window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, clientX: 400, clientY: 300, bubbles: true, cancelable: true }));
        }, { kind, filePath, invalidPath, bytes: [...memoryImage] });
        for (const [kind, expected] of [['local', 1], ['mixed', 3]]) {
            await app.evaluate(() => { global.dropPreviewReady = false; });
            await drop(kind);
            await page.waitForFunction(expected => document.querySelector('.titlebar-status').textContent.includes(`${expected} 个素材已加入画板`), expected);
            assert.equal(await page.locator('.titlebar-status').evaluate(el => el.classList.contains('status-error')), false);
            if (kind === 'mixed') {
                await page.waitForFunction(() => document.querySelectorAll('.asset-import-row').length === 3
                    && document.querySelector('.asset-import-row[data-state="loading"]'));
                const output = path.join(__dirname, '../output/playwright');
                await fs.mkdir(output, { recursive: true });
                assert.equal(await page.locator('.asset-import-row[data-state="loading"] [role="progressbar"]').first().getAttribute('aria-valuenow'), null);
                await page.screenshot({ path: path.join(output, 'asset-import-loading.png') });
            }
            await app.evaluate(() => { global.dropPreviewReady = true; });
            await page.waitForFunction(expected => window.Konva.stages[0].find('.nodeGroup').length === expected, expected);
            await page.waitForFunction(() => !document.querySelector('.asset-import-row[data-state="loading"]'));
            if (kind === 'mixed') {
                assert.equal(await page.locator('.asset-import-row[data-state="error"] .asset-import-name').textContent(), 'broken.png');
                assert.match(await page.locator('.asset-import-error').textContent(), /网页|图片/);
                await page.screenshot({ path: path.join(__dirname, '../output/playwright/asset-import-result.png') });
            }
            await page.waitForFunction(() => !document.querySelector('.asset-import-row[data-state="done"]'));
        }
        await drop('unsupported');
        await page.waitForFunction(() => document.querySelectorAll('.asset-import-row[data-state="error"]').length === 2);
        assert.equal(await page.evaluate(() => window.Konva.stages[0].find('.nodeGroup').length), 3);
        await page.locator('.asset-import-dismiss').evaluateAll(buttons => buttons.forEach(button => button.click()));
        assert.equal(await page.locator('.asset-import-progress').isHidden(), true);
        assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(window => window.isVisible())), false);
        console.log('Hidden drop smoke passed: per-file loading, mixed files, preview completion, independent decode failure, duplicate import, auto-dismiss and manual dismissal.');
    } finally {
        await app?.close().catch(() => {});
        await fs.rm(profile, { recursive: true, force: true });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
