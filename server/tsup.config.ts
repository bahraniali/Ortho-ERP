import { defineConfig } from 'tsup';

export default defineConfig({
    entry: ['src/main.ts', 'src/cli.ts'],
    format: 'esm',
    target: 'node22',
    platform: 'node',
    outDir: 'dist',
    clean: true,
    sourcemap: true,
    // Runtime dependencies come from node_modules; only our own code (and ../shared) is bundled.
    skipNodeModulesBundle: true,
    // The plugin SDK is our own workspace package, shipped as TypeScript source: bundled like our code (decisions/0373).
    // It is a devDependency for that reason: the release installs its libraries from npm, where the SDK is not.
    noExternal: ['@ortho/clinic-plugin-sdk'],
});
