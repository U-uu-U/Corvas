/* global __dirname */
const { execFile } = require('node:child_process');
const path = require('node:path');
const { aggregateGenerationHealth, policyFrom } = require('../../shared/generation-health-core.cjs');

function createGenerationHealthReader({ site, readRecords, getPolicy = () => ({}), getRules = () => [], now = Date.now } = {}) {
    let cache = null, pending = null, attemptedAt = 0;
    const read = readRecords || (() => new Promise((resolve, reject) => {
        if (!['art', 'cart'].includes(site)) return reject(new Error('Unknown site'));
        execFile('python3', [path.join(__dirname, 'read-generation-records.py'), '--site', site],
            { timeout: 16000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
                if (error) return reject(new Error('Generation records unavailable'));
                try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Invalid generation records')); }
            });
    }));
    return { async get() {
        if (pending) return pending;
        if (now() - attemptedAt < 60000) {
            if (cache) return cache;
            throw new Error('Generation records unavailable');
        }
        attemptedAt = now();
        pending = Promise.resolve().then(read).then(input => {
            cache = aggregateGenerationHealth(input, { now: now(), policy: getPolicy(), rules: getRules() });
            return cache;
        }).finally(() => { pending = null; });
        return pending;
    } };
}

module.exports = { aggregateGenerationHealth, createGenerationHealthReader, policyFrom };
