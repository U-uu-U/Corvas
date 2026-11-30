import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createValidator } from './lib/validate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_FIELDS = ['salePrices', 'generationHealth', 'generationHealthTimings'];

export function buildEnterpriseSeedAndTemplates({ baseConfig, host, now = () => new Date().toISOString() } = {}) {
    const cleanHost = String(host || '').trim().toLowerCase();
    if (!cleanHost) throw new Error('--host 不能为空');
    const source = structuredClone(baseConfig && typeof baseConfig === 'object' ? baseConfig : {});
    const timestamp = now();
    const seed = {
        ...source,
        schemaVersion: Number(source.schemaVersion) || 1,
        revision: 0,
        updatedAt: timestamp,
        source: 'enterprise-seed',
        catalogMode: 'remote',
        catalogScope: { hosts: [cleanHost], kinds: ['text', 'image', 'video'] },
        catalogScopes: [{ hosts: [cleanHost], kinds: ['text', 'image', 'video'] }],
        catalogGroups: [],
        sites: [],
        models: []
    };
    delete seed.defaultModels;
    delete seed.defaults;

    const templates = (Array.isArray(source.models) ? source.models : [])
        .filter(entry => entry && typeof entry === 'object' && entry.kind !== 'text'
            && entry.options && typeof entry.options === 'object' && Object.keys(entry.options).length > 0)
        .map(entry => {
            const copy = structuredClone(entry);
            for (const field of RUNTIME_FIELDS) delete copy[field];
            return copy;
        });

    return { seed, templates: { models: templates } };
}

function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i++) {
        const key = argv[i];
        if (!key.startsWith('--')) continue;
        args[key.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : '';
    }
    return args;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const basePath = args.base;
    const host = args.host;
    const outSeed = args['out-seed'];
    const outTemplates = args['out-templates'];
    if (!basePath || !host || !outSeed || !outTemplates) {
        console.error('用法：node make-enterprise-seed.mjs --base <config.json> --host <host> --out-seed <path> --out-templates <path>');
        process.exit(1);
    }
    const baseConfig = JSON.parse(fs.readFileSync(path.resolve(basePath), 'utf8'));
    const { seed, templates } = buildEnterpriseSeedAndTemplates({ baseConfig, host });
    const validator = await createValidator({ schemaPath: path.join(HERE, 'schema', 'model-config.schema.json') });
    const result = validator.validate(seed);
    if (!result.ok) {
        console.error(`企业种子配置未通过 Schema 校验（${result.mode}）：${result.errors.join('；')}`);
        process.exit(1);
    }
    fs.mkdirSync(path.dirname(path.resolve(outSeed)), { recursive: true });
    fs.mkdirSync(path.dirname(path.resolve(outTemplates)), { recursive: true });
    fs.writeFileSync(path.resolve(outSeed), `${JSON.stringify(seed, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.resolve(outTemplates), `${JSON.stringify(templates, null, 2)}\n`, 'utf8');
    console.log(`已生成企业种子 ${outSeed} 与模板集 ${outTemplates}（${templates.models.length} 个媒体模板，校验模式 ${validator.mode}）`);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
    main().catch(error => {
        console.error(`生成企业种子失败：${error.message}`);
        process.exit(1);
    });
}
