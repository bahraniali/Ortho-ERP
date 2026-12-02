#!/usr/bin/env node
/**
 * Checks that the server compiles without Ortho Core's kit (decisions/0355) and without the multi-clinic package
 * (decisions/0372): copies server/src and shared/ to a scratch folder, deletes src/kit and the package's private files,
 * puts connector/open.ts and multiClinic/open.ts in place of their index.ts and runs tsc there.
 *
 * Rules it guarantees: the repository is never changed; the scratch folder is removed afterwards; exit code 0 only
 * when the build without the kit typechecks. Never: build or publish anything.
 * Usage: `npm run check:open` (about a minute; not part of `npm test`).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MULTI_CLINIC_DIR, MULTI_CLINIC_PRIVATE } from './private-parts.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-open-'));
try {
    fs.cpSync(path.join(root, 'shared'), path.join(scratch, 'shared'), { recursive: true });
    const server = path.join(scratch, 'server');
    fs.cpSync(path.join(root, 'server', 'src'), path.join(server, 'src'), { recursive: true });
    fs.symlinkSync(path.join(root, 'server', 'node_modules'), path.join(server, 'node_modules'));
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(scratch, 'node_modules'));
    fs.rmSync(path.join(server, 'src', 'kit'), { recursive: true });
    const connector = path.join(server, 'src', 'connector');
    fs.renameSync(path.join(connector, 'open.ts'), path.join(connector, 'index.ts'));
    for (const f of MULTI_CLINIC_PRIVATE) fs.rmSync(path.join(scratch, f));
    const multiClinic = path.join(scratch, MULTI_CLINIC_DIR);
    fs.renameSync(path.join(multiClinic, 'open.ts'), path.join(multiClinic, 'index.ts'));
    const tsconfig = JSON.parse(fs.readFileSync(path.join(root, 'server', 'tsconfig.json'), 'utf8'));
    tsconfig.compilerOptions.incremental = false;
    delete tsconfig.compilerOptions.tsBuildInfoFile;
    tsconfig.include = ['src', '../shared'];
    fs.writeFileSync(path.join(server, 'tsconfig.json'), JSON.stringify(tsconfig));
    const tsc = path.join(root, 'node_modules', '.bin', 'tsc');
    const run = spawnSync(tsc, ['--noEmit', '-p', server], { stdio: 'inherit' });
    if (run.status === 0) console.log('The server compiles without the kit and the multi-clinic package.');
    process.exitCode = run.status ?? 1;
} finally {
    fs.rmSync(scratch, { recursive: true, force: true });
}
