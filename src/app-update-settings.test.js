import assert from 'node:assert/strict';
import test from 'node:test';
import { mountConfigSync } from './config-update-sync.js';

function createNode(attrs = {}) {
    const listeners = new Map();
    const classes = new Set();
    return {
        dataset: { ...attrs },
        value: '',
        textContent: '',
        disabled: false,
        classList: {
            toggle(name, force) {
                if (force) classes.add(name);
                else classes.delete(name);
            },
            contains(name) { return classes.has(name); }
        },
        setAttribute(k, v) { this[k] = v; },
        addEventListener(type, fn) { listeners.set(type, fn); },
        async click() { return listeners.get('click')?.(); },
        querySelector() { return this._span || (this._span = { textContent: '' }); }
    };
}

test('mountConfigSync preset and input save update store URL and trigger refresh', async () => {
    const version = createNode();
    const auto = createNode();
    const status = createNode();
    const checkedAt = createNode();
    const actionBtn = createNode();
    const urlInput = createNode();
    const saveUrlBtn = createNode();
    const presetPersonal = createNode({ configUrlPreset: 'https://artconfig.ravenhash.org/config' });
    const presetEnterprise = createNode({ configUrlPreset: 'https://vids.ravenhash.org/config' });

    const bySelector = new Map([
        ['#configUpdateAction', actionBtn],
        ['#configUpdateUrlInput', urlInput],
        ['#configUpdateSaveUrlBtn', saveUrlBtn],
        ['#configUpdateVersion', version],
        ['#configUpdateAuto', auto],
        ['#configUpdateStatus', status],
        ['#configUpdateCheckedAt', checkedAt]
    ]);
    const pane = {
        querySelector: sel => bySelector.get(sel) || null,
        querySelectorAll: sel => (sel === '[data-config-url-preset]' ? [presetPersonal, presetEnterprise] : [])
    };

    let currentUrl = 'https://artconfig.ravenhash.org/config';
    const refreshes = [];
    const subscribers = new Set();
    const notify = () => subscribers.forEach(fn => fn(null, store.getStatus()));
    const store = {
        getStatus: () => ({
            url: currentUrl,
            urlConfigured: Boolean(currentUrl),
            fetchedAt: 1,
            revision: 79,
            modelCount: 5,
            refreshIntervalMs: 10000,
            refreshing: false,
            lastError: null
        }),
        subscribe: fn => { subscribers.add(fn); return () => subscribers.delete(fn); },
        setUrl: val => {
            if (val && !/^https?:\/\//.test(val)) return { ok: false, error: '地址必须是 http:// 或 https:// 开头的 URL' };
            currentUrl = val;
            notify();
            return { ok: true, url: currentUrl };
        },
        refresh: async opts => {
            refreshes.push({ url: currentUrl, ...opts });
            return { ok: true };
        }
    };

    mountConfigSync(pane, store);
    assert.equal(urlInput.value, 'https://artconfig.ravenhash.org/config');
    assert.equal(presetPersonal.classList.contains('active'), true);

    await presetEnterprise.click();
    assert.equal(currentUrl, 'https://vids.ravenhash.org/config');
    assert.equal(urlInput.value, 'https://vids.ravenhash.org/config');
    assert.equal(presetEnterprise.classList.contains('active'), true);
    assert.equal(refreshes.at(-1).url, 'https://vids.ravenhash.org/config');

    urlInput.value = 'ftp://invalid';
    await saveUrlBtn.click();
    assert.match(status.textContent, /http:\/\/ 或 https:\/\//);

    urlInput.value = 'https://custom.example/config';
    await saveUrlBtn.click();
    assert.equal(currentUrl, 'https://custom.example/config');
    assert.equal(refreshes.at(-1).url, 'https://custom.example/config');
});
