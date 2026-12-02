import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { chunkFor } from './src/lib/chunks';

const root = path.dirname(fileURLToPath(import.meta.url));
const sideChannelShim = path.resolve(root, 'src/shims/side-channel.cjs');

// The Express server serves the build (dist/) and reads dist/.vite/manifest.json for asset tags;
// in development it mounts Vite as middleware, so there is no separate dev server port.
export default defineConfig({
    root,
    plugins: [react(), tailwindcss()],
    resolve: {
        alias: {
            '@': path.resolve(root, 'src'),
            // qs needs only a WeakMap-backed store; the real package brings ~15 packages, 7 KB of the first page
            // (frontend review, 2026-11-15). See the shim's header.
            'side-channel': sideChannelShim,
        },
    },
    build: {
        outDir: 'dist',
        manifest: true,
        emptyOutDir: true,
        chunkSizeWarningLimit: 900,
        // The side-channel shim is CommonJS like the package it replaces, so qs's require() gets the function.
        commonjsOptions: { include: [/node_modules/, /src\/shims\/side-channel\.cjs$/] },
        rollupOptions: {
            input: path.resolve(root, 'src/app.tsx'),
            // vendor, app and the background `setup` file: see src/lib/chunks.ts.
            output: { manualChunks: chunkFor },
        },
    },
});
