import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * The root updater (deploy/ortho-clinic-update.sh, decisions/0030), run in a scratch folder with a
 * stand-in installer: what it accepts from the web app's request folder, what it refuses, and the
 * status it writes for the agent. The real installer is not run here (it needs root and systemd).
 */
const SCRIPT = path.resolve(import.meta.dirname, '../../deploy/ortho-clinic-update.sh');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const stranger = generateKeyPairSync('ed25519');

// Plays install-clinic.sh: `ok` switches `current` to the new release, `rollback` says it rolled
// back, `fail` stops before switching. It notes what it was given, to check the hand-over.
const FAKE_INSTALLER = `#!/usr/bin/env bash
set -euo pipefail
echo "$1 $2 $(basename "$3") skip=\${SKIP_PACKAGES:-} sha=$([[ -f "$3.sha256" ]] && echo yes) sig=$([[ -f "$3.sig" ]] && echo yes)" > "$FAKE_LOG"
case "$FAKE_MODE" in
  ok) d="$BASE/releases/new"; mkdir -p "$d"; tar -xzf "$3" -C "$d" --strip-components=1; ln -sfn "$d" "$BASE/current" ;;
  rollback) touch "$ROLLBACK_MARKER"; exit 1 ;;
  *) exit 1 ;;
esac
`;

let tmp: string;
let env: Record<string, string>;

/** A light package's libraries (decisions/0222): their hash and the release that brought them. */
const LAYER = 'a'.repeat(64);

function release(version: string, inside = version, requires: { app: string; version: string } | null = { app: 'clinic', version }, deps?: { base: string; libs?: boolean }): Buffer {
    const stage = path.join(tmp, 'stage');
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(path.join(stage, `ortho-clinic-${version}/server`), { recursive: true });
    fs.writeFileSync(path.join(stage, `ortho-clinic-${version}/server/package.json`), JSON.stringify({ name: '@ortho-clinic/server', version: inside }, null, 2));
    if (deps) fs.writeFileSync(path.join(stage, `ortho-clinic-${version}/server/deps.json`), JSON.stringify({ format: 1, hash: LAYER, base: deps.base }));
    if (deps?.libs) fs.mkdirSync(path.join(stage, `ortho-clinic-${version}/server/node_modules/zod`), { recursive: true });
    if (requires) fs.writeFileSync(path.join(stage, `ortho-clinic-${version}/release-requires.json`), JSON.stringify({ format: 1, ...requires, requires: {} }, null, 2));
    const out = path.join(tmp, 'pkg.tar.gz');
    expect(spawnSync('tar', ['-C', stage, '-czf', out, `ortho-clinic-${version}`]).status).toBe(0);
    return fs.readFileSync(out);
}

function request(id: string, version: string, bytes: Buffer, key = privateKey): void {
    const dir = env.REQUEST_DIR;
    fs.writeFileSync(path.join(dir, `ortho-clinic-${version}.tar.gz`), bytes);
    fs.writeFileSync(path.join(dir, `ortho-clinic-${version}.tar.gz.sig`), sign(null, bytes, key));
    fs.writeFileSync(path.join(dir, 'request'), `id=${id}\nversion=${version}\n\n`);
}

function run(mode = 'ok') {
    const r = spawnSync('bash', [SCRIPT, '--request'], { env: { ...process.env, ...env, FAKE_MODE: mode }, encoding: 'utf8' });
    const status = fs.existsSync(env.STATUS_FILE) ? JSON.parse(fs.readFileSync(env.STATUS_FILE, 'utf8')) : null;
    return { code: r.status, status, stderr: r.stderr };
}

beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-updater-'));
    const base = path.join(tmp, 'base');
    for (const d of ['base/releases/old/server', 'base/shared/update-request', 'base/shared/update-status']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
    fs.writeFileSync(path.join(base, 'releases/old/server/package.json'), JSON.stringify({ version: '0.4.1' }, null, 2));
    fs.symlinkSync(path.join(base, 'releases/old'), path.join(base, 'current'));
    fs.writeFileSync(path.join(tmp, 'keys.pem'), `# pinned\n${publicKey.export({ type: 'spki', format: 'pem' })}`);
    fs.writeFileSync(path.join(tmp, 'install.env'), "DOMAIN=clinic.example.com\nEMAIL=ops@example.com\nHESTIA_USER=''\nPORT=3300\n");
    fs.writeFileSync(path.join(tmp, 'installer.sh'), FAKE_INSTALLER);
    env = {
        UPDATER_TEST: '1',
        BASE: base,
        REQUEST_DIR: path.join(base, 'shared/update-request'),
        STATUS_FILE: path.join(base, 'shared/update-status/result.json'),
        WORK_ROOT: path.join(tmp, 'work'),
        KEYS: path.join(tmp, 'keys.pem'),
        INSTALL_ENV: path.join(tmp, 'install.env'),
        INSTALLER: path.join(tmp, 'installer.sh'),
        APP_GROUP: 'nogroup-that-does-not-exist',
        FAKE_LOG: path.join(tmp, 'installer.log'),
        // Never the machine's real /etc/ortho-core file; the tests own their scratch files.
        CORE_UPDATES_KEY_FILE: path.join(tmp, 'core-updates-key.pem'),
        CORE_KEY_OWNER_UID: String(process.getuid?.() ?? 0),
    };
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('the root updater', () => {
    it('installs a signed, newer release through the installer and says «installed»', () => {
        request('41', '0.5.0', release('0.5.0'));
        const r = run('ok');
        expect(r.code).toBe(0);
        expect(r.status).toMatchObject({ id: '41', status: 'installed', version: '0.5.0' });
        expect(fs.readFileSync(env.FAKE_LOG, 'utf8').trim()).toBe('clinic.example.com ops@example.com ortho-clinic-0.5.0.tar.gz skip=yes sha=yes sig=yes');
        // The request is taken, so the path unit does not fire again.
        expect(fs.readdirSync(env.REQUEST_DIR)).toEqual([]);
        expect(fs.readdirSync(env.WORK_ROOT).filter((f) => f.startsWith('run.'))).toEqual([]);
    });

    it('says «rolled_back» with the version that runs again when the new one did not start', () => {
        request('42', '0.5.0', release('0.5.0'));
        const r = run('rollback');
        expect(r.code).toBe(1);
        expect(r.status).toMatchObject({ id: '42', status: 'rolled_back', version: '0.4.1' });
    });

    it('says «failed» when the installer stops before switching', () => {
        request('43', '0.5.0', release('0.5.0'));
        expect(run('fail').status).toMatchObject({ id: '43', status: 'failed' });
    });

    it.each([
        ['bad_signature', () => request('44', '0.5.0', release('0.5.0'), stranger.privateKey)],
        ['version_mismatch', () => request('45', '0.5.0', release('0.5.0', '0.3.0'))],
        ['downgrade', () => request('46', '0.3.0', release('0.3.0'))],
        ['same_version', () => request('47', '0.4.1', release('0.4.1'))],
    ])('refuses %s without running the installer', (code, make) => {
        make();
        const r = run('ok');
        expect(r.code).toBe(1);
        expect(r.status.status).toBe('failed');
        expect(r.status.message).toMatch(new RegExp(`^${code}:`));
        expect(fs.existsSync(env.FAKE_LOG)).toBe(false);
    });

    describe('a light package (decisions/0222)', () => {
        it('says needs_base, naming the base, when its libraries are not on this server', () => {
            request('49', '0.5.1', release('0.5.1', '0.5.1', { app: 'clinic', version: '0.5.1' }, { base: '0.5.0' }));
            const r = run('ok');
            expect(r.status).toMatchObject({ status: 'failed', message: 'needs_base: install clinic 0.5.0 first; 0.5.1 reuses its libraries' });
            expect(fs.existsSync(env.FAKE_LOG)).toBe(false);
        });

        it('installs a package that brings its own libraries, with no layer yet', () => {
            request('51', '0.5.0', release('0.5.0', '0.5.0', { app: 'clinic', version: '0.5.0' }, { base: '0.5.0', libs: true }));
            expect(run('ok').status).toMatchObject({ status: 'installed', version: '0.5.0' });
        });

        it('installs when the base’s libraries are here', () => {
            fs.mkdirSync(path.join(env.BASE, 'deps', LAYER, 'node_modules'), { recursive: true });
            request('50', '0.5.1', release('0.5.1', '0.5.1', { app: 'clinic', version: '0.5.1' }, { base: '0.5.0' }));
            expect(run('ok').status).toMatchObject({ status: 'installed', version: '0.5.1' });
        });
    });

    it('refuses without pinned keys', () => {
        fs.writeFileSync(env.KEYS, '# none yet\n');
        request('48', '0.5.0', release('0.5.0'));
        expect(run('ok').status.message).toMatch(/^no_trusted_key:/);
        expect(fs.existsSync(env.FAKE_LOG)).toBe(false);
    });

    describe('Ortho Core’s updates key (decisions/0041)', () => {
        const coreKey = generateKeyPairSync('ed25519');
        const writeCoreKey = (mode = 0o644, key = coreKey.publicKey) => {
            fs.writeFileSync(env.CORE_UPDATES_KEY_FILE, key.export({ type: 'spki', format: 'pem' }));
            fs.chmodSync(env.CORE_UPDATES_KEY_FILE, mode);
        };

        it('installs a release Core signed, with nothing pinned', () => {
            fs.writeFileSync(env.KEYS, '# none yet\n');
            writeCoreKey();
            request('51', '0.5.0', release('0.5.0'), coreKey.privateKey);
            expect(run('ok').status).toMatchObject({ id: '51', status: 'installed', version: '0.5.0' });
        });

        it('keeps trusting the pinned keys beside Core’s', () => {
            writeCoreKey();
            request('52', '0.5.0', release('0.5.0'));
            expect(run('ok').status).toMatchObject({ id: '52', status: 'installed' });
        });

        it.each([
            ['missing', () => undefined],
            ['group-writable', () => writeCoreKey(0o664)],
            ['world-writable', () => writeCoreKey(0o646)],
            ['holding another key', () => writeCoreKey(0o644, stranger.publicKey)],
            ['a link', () => {
                const real = path.join(tmp, 'elsewhere.pem');
                fs.writeFileSync(real, coreKey.publicKey.export({ type: 'spki', format: 'pem' }));
                fs.symlinkSync(real, env.CORE_UPDATES_KEY_FILE);
            }],
        ])('refuses a release Core signed when its key file is %s', (_name, make) => {
            make();
            request('53', '0.5.0', release('0.5.0'), coreKey.privateKey);
            const r = run('ok');
            expect(r.status.status).toBe('failed');
            expect(r.status.message).toMatch(/^bad_signature:/);
            expect(fs.existsSync(env.FAKE_LOG)).toBe(false);
        });

        it.runIf(process.getuid?.() === 0)('refuses Core’s key file when root does not own it', () => {
            writeCoreKey();
            fs.chownSync(env.CORE_UPDATES_KEY_FILE, 65534, 65534);
            request('54', '0.5.0', release('0.5.0'), coreKey.privateKey);
            const r = run('ok');
            expect(r.status.message).toMatch(/^bad_signature:/);
            expect(r.stderr).toMatch(/not trusted/);
        });

        it('installs a release only Core signed only when it says inside it is the clinic’s of that version (phase-7 review)', () => {
            writeCoreKey();
            for (const [id, requires] of [['56', { app: 'smile', version: '0.5.0' }], ['57', { app: 'clinic', version: '0.4.9' }], ['58', null]] as const) {
                request(id, '0.5.0', release('0.5.0', '0.5.0', requires), coreKey.privateKey);
                const r = run('ok');
                expect(r.status).toMatchObject({ id, status: 'failed', message: expect.stringMatching(/^not_clinic:/) });
            }
            expect(fs.existsSync(env.FAKE_LOG)).toBe(false);
            // A pinned key's signature is the release author's word: an older package without the file still installs.
            request('59', '0.5.0', release('0.5.0', '0.5.0', null));
            expect(run('ok').status).toMatchObject({ id: '59', status: 'installed' });
        });

        it('refuses Core’s key when others may write its folder (phase-7 review)', () => {
            const dir = path.join(tmp, 'open-etc');
            fs.mkdirSync(dir);
            fs.chmodSync(dir, 0o777);
            env.CORE_UPDATES_KEY_FILE = path.join(dir, 'updates-key.pem');
            writeCoreKey();
            request('60', '0.5.0', release('0.5.0'), coreKey.privateKey);
            const r = run('ok');
            expect(r.status.message).toMatch(/^bad_signature:/);
            expect(r.stderr).toMatch(/folder of .* not root's alone/);
        });

        it('says no_trusted_key when nothing is pinned and Core’s file is not trusted', () => {
            fs.writeFileSync(env.KEYS, '# none yet\n');
            writeCoreKey(0o666);
            request('55', '0.5.0', release('0.5.0'), coreKey.privateKey);
            expect(run('ok').status.message).toMatch(/^no_trusted_key:/);
        });
    });

    it('never follows a link the web app put in the request folder', () => {
        const secret = path.join(tmp, 'root-only.txt');
        fs.writeFileSync(secret, 'keep me');
        fs.symlinkSync(secret, path.join(env.REQUEST_DIR, 'ortho-clinic-0.5.0.tar.gz'));
        fs.writeFileSync(path.join(env.REQUEST_DIR, 'request'), 'id=49\nversion=0.5.0\n');
        const r = run('ok');
        expect(r.status.message).toMatch(/^missing_package:/);
        expect(fs.readFileSync(secret, 'utf8')).toBe('keep me');
        expect(fs.existsSync(env.FAKE_LOG)).toBe(false);
    });

    it('does nothing without a request, and drops a request with an unusable id', () => {
        expect(run('ok').code).toBe(0);
        fs.writeFileSync(path.join(env.REQUEST_DIR, 'request'), 'id=../../x\nversion=0.5.0\n');
        const r = run('ok');
        expect(r.code).toBe(1);
        expect(r.status).toBeNull();
        expect(fs.readdirSync(env.REQUEST_DIR)).toEqual([]);
    });
});

describe('Ortho Core’s updates key block (decisions/0041)', () => {
    /** The marked block of one script: each script runs on its own, so the two copies must stay one rule (phase-7 review). */
    const block = (file: string) => {
        const text = fs.readFileSync(path.resolve(import.meta.dirname, '../../deploy', file), 'utf8');
        const start = text.indexOf('# --- Core\'s updates key');
        const end = text.indexOf('# --- end of Core\'s updates key ---');
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        return text.slice(start, end);
    };

    it('is the same in the root updater and the installer', () => {
        expect(block('install-clinic.sh')).toBe(block('ortho-clinic-update.sh'));
    });
});

describe('the library layers block (decisions/0222)', () => {
    const block = (file: string) => {
        const text = fs.readFileSync(path.resolve(import.meta.dirname, '../../deploy', file), 'utf8');
        const start = text.indexOf('# --- library layers (');
        const end = text.indexOf('# --- end of library layers ---');
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        return text.slice(start, end);
    };

    it('is the same in the root updater, the installer and the command for releases from git', () => {
        expect(block('install-clinic.sh')).toBe(block('ortho-clinic-update.sh'));
        expect(block('ortho-clinic-git-update.sh')).toBe(block('ortho-clinic-update.sh'));
    });
});
