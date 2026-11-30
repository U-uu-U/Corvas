import { defineConfig, normalizePath, transformWithEsbuild } from 'vite';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(__dirname, 'src');
const sharedClientModules = new Set(['edition-profile', 'public-api-error', 'error-redaction', 'public-error-detail', 'customer-error-message', 'model-parameter-rules', 'sd2-fast-validation', 'error-report-contract', 'relay-sites', 'board-media-policy', 'nano-banana', 'application-catalog', 'workflow-graph']
    .map(name => normalizePath(resolve(__dirname, `shared/${name}.cjs`))));

export default defineConfig({
    root: srcRoot,
    base: './',
    plugins: [{
        name: 'shared-client-commonjs',
        apply: 'serve',
        enforce: 'pre',
        transform(code, id) {
            if (!sharedClientModules.has(normalizePath(id.split('?')[0]))) return null;
            if (code.includes("require('./edition-profile.cjs')")) {
                code = `import editionProfile from './edition-profile.cjs';\n${code.replace("require('./edition-profile.cjs')", 'editionProfile')}`;
            }
            if (code.includes("require('./public-error-detail.cjs')")) {
                code = `import publicErrorDetail from './public-error-detail.cjs';\n${code.replace("require('./public-error-detail.cjs')", 'publicErrorDetail')}`;
            }
            if (code.includes("require('./customer-error-message.cjs')")) {
                code = `import customerErrorMessage from './customer-error-message.cjs';\n${code.replace("require('./customer-error-message.cjs')", 'customerErrorMessage')}`;
            }
            return transformWithEsbuild(code, id, { loader: 'js', format: 'esm', sourcemap: true });
        }
    }],
    build: {
        commonjsOptions: { include: [/node_modules/, /shared[\\/](?:edition-profile|public-api-error|error-redaction|public-error-detail|customer-error-message|model-parameter-rules|sd2-fast-validation|error-report-contract|relay-sites|board-media-policy|nano-banana|application-catalog|workflow-graph)\.cjs$/] },
        outDir: resolve(__dirname, 'dist'),
        emptyOutDir: true,
        rollupOptions: {
            input: {
                index: resolve(srcRoot, 'index.html')
            },
            output: {
                entryFileNames: 'assets/[name]-[hash].js',
                chunkFileNames: 'assets/[name]-[hash].js',
                assetFileNames: 'assets/[name]-[hash][extname]'
            }
        }
    },
    server: {
        host: '127.0.0.1',
        port: 15321,
        strictPort: true,
        fs: { allow: [srcRoot, resolve(__dirname, 'shared'), resolve(__dirname, 'node_modules'), resolve(__dirname, 'electron-main/assets')] }
    }
});
