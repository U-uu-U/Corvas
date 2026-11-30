import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfigStore } from './lib/store.mjs';
import { createValidator } from './lib/validate.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.CONFIG_DATA_DIR || '/var/lib/flow-config';
const store = createConfigStore({ dataDir });
const before = store.current();
const original = JSON.parse(fs.readFileSync(path.join(dataDir, 'operations/newapi-sites-1792408177506/before.json'), 'utf8'));
assert.equal(original.revision, 73, 'Expected the verified pre-migration receipt');
assert.deepEqual(original.catalogScope.kinds, ['video']);
assert.equal(before.config.revision, 74, 'Review newer catalog changes before applying this one-time repair');
assert.equal(before.config.catalogScopes, undefined);
const config = structuredClone(before.config);
config.catalogScope.kinds = original.catalogScope.kinds.slice();
config.catalogScopes = [
    { hosts: config.catalogScope.hosts.filter(host => host !== 'ai.ravenhash.org'), kinds: ['video'] },
    { hosts: ['ai.ravenhash.org'], kinds: ['image', 'video', 'text'] }
];
const validator = await createValidator({ schemaPath: path.join(root, 'schema/model-config.schema.json') });
const validation = validator.validate(config);
assert.ok(validation.ok, validation.errors.join('; '));
assert.deepEqual(config.models, before.config.models);
let saved;
if (process.argv.includes('--apply')) {
    assert.ok(validator.mode === 'schema' || process.env.ALLOW_DEGRADED_VALIDATOR === '1',
        'Refusing to publish with degraded validator; install ajv or set ALLOW_DEGRADED_VALIDATOR=1');
    assert.equal(store.current().name, before.name, 'Catalog changed while preparing repair');
    const receipt = path.join(dataDir, 'operations', `catalog-scope-repair-${Date.now()}`);
    fs.mkdirSync(receipt, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(receipt, 'before.json'), before.text, { mode: 0o600 });
    saved = store.save(config, { actor: 'codex', note: 'Limit New API all-kind management to its own host; retain legacy video-only scope' });
}
console.log(JSON.stringify({ applied: Boolean(saved), revision: saved?.revision || before.config.revision,
    scopes: config.catalogScopes, modelsUnchanged: true }));
