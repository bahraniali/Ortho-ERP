import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * The installer's library layers (deploy/install-clinic.sh, decisions/0222), run on their own in a
 * scratch folder: the marked functions are cut out of the installer and called as it calls them
 * (the whole installer needs root, systemd and a database). A release's libraries move once per
 * hash into $BASE/deps/<hash>/node_modules, every release links to them, and a layer no kept
 * release links to goes away.
 */
const INSTALLER = path.resolve(import.meta.dirname, '../../deploy/install-clinic.sh');
const H1 = '1'.repeat(64);
const H2 = '2'.repeat(64);
let base: string;

/** The installer's layer functions, from its first marker to the end of its own part. */
function layerFunctions(): string {
    const text = fs.readFileSync(INSTALLER, 'utf8');
    const start = text.indexOf('# --- library layers (');
    const end = text.indexOf('# --- end of library layers: install ---');
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    return text.slice(start, end);
}

function sh(script: string) {
    const owner = `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`;
    const r = spawnSync('bash', ['-c', `set -euo pipefail\nBASE='${base}'\nAPP_USER=nobody\nLAYER_OWNER='${owner}'\n${layerFunctions()}\n${script}`], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
}

/** An unpacked release in releases/<name>, with its own libraries unless `light`. */
function unpacked(name: string, light = false): string {
    const dir = path.join(base, 'releases', name);
    fs.mkdirSync(path.join(dir, 'server'), { recursive: true });
    if (!light) {
        fs.mkdirSync(path.join(dir, 'server/node_modules/zod'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'server/node_modules/zod/index.js'), `// ${name}\n`);
    }
    return dir;
}

const linkOf = (release: string) => fs.readlinkSync(path.join(release, 'server/node_modules'));

beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-layers-'));
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

describe('library layers in the installer', () => {
    it('moves the first release’s libraries into the layer and links the release to it', () => {
        const a = unpacked('0.11.0');
        expect(sh(`link_layer '${a}' ${H1}`).code).toBe(0);
        expect(linkOf(a)).toBe(path.join(base, 'deps', H1, 'node_modules'));
        expect(fs.readFileSync(path.join(a, 'server/node_modules/zod/index.js'), 'utf8')).toBe('// 0.11.0\n');
    });

    it('drops a later copy of the same libraries and links a light release to the layer', () => {
        const a = unpacked('0.11.0');
        const b = unpacked('0.11.1');
        const c = unpacked('0.12.0', true);
        expect(sh(`link_layer '${a}' ${H1} && link_layer '${b}' ${H1} && link_layer '${c}' ${H1}`).code).toBe(0);
        for (const r of [a, b, c]) expect(linkOf(r)).toBe(path.join(base, 'deps', H1, 'node_modules'));
        // The first copy stays: the layer is never replaced while releases link to it.
        expect(fs.readFileSync(path.join(c, 'server/node_modules/zod/index.js'), 'utf8')).toBe('// 0.11.0\n');
    });

    it('fails for a light release whose layer is not here', () => {
        const c = unpacked('0.12.0', true);
        expect(sh(`link_layer '${c}' ${H1}`).code).toBe(1);
        expect(fs.existsSync(path.join(c, 'server/node_modules'))).toBe(false);
    });

    it('removes the layers no kept release links to, and nothing else', () => {
        const a = unpacked('0.11.0');
        const b = unpacked('0.13.0');
        expect(sh(`link_layer '${a}' ${H1} && link_layer '${b}' ${H2}`).code).toBe(0);
        fs.rmSync(a, { recursive: true });
        fs.mkdirSync(path.join(base, 'deps', `${H1}.tmp`));
        expect(sh('drop_unused_layers').code).toBe(0);
        expect(fs.readdirSync(path.join(base, 'deps'))).toEqual([H2]);
    });
});
