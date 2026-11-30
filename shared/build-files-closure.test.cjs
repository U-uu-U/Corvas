const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function walkFiles(dir, result = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkFiles(full, result);
        else if (/\.(?:js|cjs|mjs)$/.test(entry.name) && !/\.(?:test|spec)\.(?:js|cjs|mjs)$/.test(entry.name)) {
            result.push(full);
        }
    }
    return result;
}

function extractRelativeSpecifiers(source) {
    const specs = [];
    const patterns = [
        /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g,
        /(?:require|import)\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g
    ];
    for (const pattern of patterns) {
        for (const match of source.matchAll(pattern)) specs.push(match[1]);
    }
    return specs;
}

function expandBracePattern(pattern) {
    const match = /^(.*)\{([^}]+)\}(.*)$/.exec(pattern);
    if (!match) return [pattern];
    return match[2].split(',').map(item => `${match[1]}${item.trim()}${match[3]}`);
}

test('package.json build.files excludes internal model-channels.source.csv and covers all main/shared/mcp src imports', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const buildFiles = pkg.build?.files || [];
    assert.ok(buildFiles.includes('!shared/model-channels.source.csv'), 'model-channels.source.csv must be excluded from app.asar');

    const packagedSrcFiles = new Set(
        buildFiles
            .filter(item => typeof item === 'string' && item.startsWith('src/'))
            .flatMap(expandBracePattern)
            .map(item => item.replace(/\\/g, '/'))
    );

    const queue = [
        ...walkFiles(path.join(root, 'electron-main')),
        ...walkFiles(path.join(root, 'shared')),
        ...walkFiles(path.join(root, 'mcp'))
    ];
    const visited = new Set(queue.map(item => path.resolve(item)));
    const referencedSrc = new Set();

    while (queue.length) {
        const file = queue.shift();
        const source = fs.readFileSync(file, 'utf8');
        for (const spec of extractRelativeSpecifiers(source)) {
            const base = path.resolve(path.dirname(file), spec);
            const candidates = [base, `${base}.js`, `${base}.cjs`, `${base}.mjs`, path.join(base, 'index.js')];
            const target = candidates.find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
            if (!target) continue;
            const rel = path.relative(root, target).replace(/\\/g, '/');
            if (rel.startsWith('src/')) referencedSrc.add(rel);
            if (!visited.has(target)) {
                visited.add(target);
                queue.push(target);
            }
        }
    }

    const missing = [...referencedSrc].filter(rel => !packagedSrcFiles.has(rel)).sort();
    assert.deepEqual(missing, [], `Referenced src files missing from package.json build.files: ${missing.join(', ')}`);
});
