import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * The operator's command for releases taken from git (deploy/ortho-clinic-git-update.sh,
 * decisions/0040), run in a scratch folder against a local bare repository with a `releases`
 * branch. It hands releases to the real root updater (deploy/ortho-clinic-update.sh), which runs
 * a stand-in installer: what it accepts, what it refuses before anything reaches the updater, and
 * the keys it makes. The real installer is not run here (it needs root and systemd).
 */
const DEPLOY = path.resolve(import.meta.dirname, '../../deploy');
const GIT_UPDATE = path.join(DEPLOY, 'ortho-clinic-git-update.sh');
const UPDATER = path.join(DEPLOY, 'ortho-clinic-update.sh');

// Plays install-clinic.sh for both callers: the root updater (kept copy) and --installer (the
// fetched one). It switches `current` to the new release and, as the real one does since library
// layers (decisions/0222, the marker the command looks for), moves a release's libraries into
// $BASE/deps/<hash> and stops on a light package whose layer is missing.
const FAKE_INSTALLER = `#!/usr/bin/env bash
# --- library layers (stand-in)
set -euo pipefail
echo "$(basename "$(dirname "$0")") $1 $2 $(basename "$3") sig=$([[ -f "$3.sig" ]] && echo yes)" >> "$FAKE_LOG"
d="$BASE/releases/$(basename "$3" .tar.gz)"; mkdir -p "$d"; tar -xzf "$3" -C "$d" --strip-components=1
if [[ -f "$d/server/deps.json" ]]; then
  h="$(sed -n 's/.*"hash":"\\([0-9a-f]*\\)".*/\\1/p' "$d/server/deps.json")"
  if [[ -d "$d/server/node_modules" ]]; then mkdir -p "$BASE/deps/$h"; mv -T "$d/server/node_modules" "$BASE/deps/$h/node_modules"; fi
  [[ -d "$BASE/deps/$h/node_modules" ]] || exit 1
fi
ln -sfn "$d" "$BASE/current"
`;
/** A light package's libraries (decisions/0222). */
const LAYER = 'b'.repeat(64);

let tmp: string;
let env: Record<string, string>;

function sh(cmd: string, args: string[], cwd = tmp) {
    const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr}`);
    return r.stdout;
}

/**
 * A version folder as scripts/publish-release.sh writes it; `tamper` changes it after the sums.
 * `deps` gives the package a server/deps.json (decisions/0222), with libraries unless it is light.
 */
function publish(version: string, tamper?: (dir: string) => void, deps?: { base: string }): void {
    const rel = path.join(tmp, 'rel');
    const dir = path.join(rel, version);
    const stage = path.join(tmp, 'stage');
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(path.join(stage, `ortho-clinic-${version}/server`), { recursive: true });
    fs.writeFileSync(path.join(stage, `ortho-clinic-${version}/server/package.json`), JSON.stringify({ version }, null, 2));
    if (deps) {
        fs.writeFileSync(path.join(stage, `ortho-clinic-${version}/server/deps.json`), JSON.stringify({ format: 1, hash: LAYER, base: deps.base }));
        if (deps.base === version) fs.mkdirSync(path.join(stage, `ortho-clinic-${version}/server/node_modules/zod`), { recursive: true });
    }
    fs.mkdirSync(path.join(dir, 'installer'), { recursive: true });
    const pkg = `ortho-clinic-${version}.tar.gz`;
    sh('tar', ['-C', stage, '-czf', path.join(dir, pkg), `ortho-clinic-${version}`]);
    const hash = createHash('sha256').update(fs.readFileSync(path.join(dir, pkg))).digest('hex');
    fs.writeFileSync(path.join(dir, `${pkg}.sha256`), `${hash}  ${pkg}\n`);
    fs.writeFileSync(path.join(dir, 'installer/install-clinic.sh'), FAKE_INSTALLER);
    fs.writeFileSync(path.join(dir, 'NOTES.md'), `# ${version}\n`);
    sh('bash', ['-c', 'find . -type f ! -name SHA256SUMS | sed "s|^\\./||" | LC_ALL=C sort | xargs sha256sum > SHA256SUMS'], dir);
    tamper?.(dir);
    sh('git', ['-C', rel, 'add', '-A']);
    sh('git', ['-C', rel, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', version]);
    sh('git', ['-C', rel, 'push', '-q', 'origin', 'releases']);
}

function run(...args: string[]) {
    const r = spawnSync('bash', [UPDATER, ...args], { env: { ...process.env, ...env }, encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
}

const installerLog = () => (fs.existsSync(env.FAKE_LOG) ? fs.readFileSync(env.FAKE_LOG, 'utf8').trim().split('\n') : []);
const running = () => JSON.parse(fs.readFileSync(path.join(env.BASE, 'current/server/package.json'), 'utf8')).version;

beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-git-update-'));
    const base = path.join(tmp, 'base');
    for (const d of ['base/releases/old/server', 'base/shared/update-request', 'base/shared/update-status', 'kept']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
    fs.writeFileSync(path.join(base, 'releases/old/server/package.json'), JSON.stringify({ version: '0.4.1' }, null, 2));
    fs.symlinkSync(path.join(base, 'releases/old'), path.join(base, 'current'));
    fs.writeFileSync(path.join(tmp, 'install.env'), "DOMAIN=clinic.example.com\nEMAIL=ops@example.com\nHESTIA_USER=''\nPORT=3300\n");
    fs.writeFileSync(path.join(tmp, 'kept/install-clinic.sh'), FAKE_INSTALLER);
    fs.writeFileSync(path.join(tmp, 'deploy-key'), 'not a real key\n');
    fs.writeFileSync(path.join(tmp, 'deploy-key.pub'), 'ssh-ed25519 AAAA test\n');
    sh('git', ['init', '-q', '--bare', 'repo.git']);
    sh('git', ['-C', 'repo.git', 'config', 'uploadpack.allowFilter', 'true']);
    sh('git', ['init', '-q', '-b', 'releases', 'rel']);
    sh('git', ['-C', 'rel', 'remote', 'add', 'origin', path.join(tmp, 'repo.git')]);
    env = {
        UPDATER_TEST: '1',
        GIT_UPDATE,
        REPO_URL: `file://${path.join(tmp, 'repo.git')}`,
        BASE: base,
        REQUEST_DIR: path.join(base, 'shared/update-request'),
        STATUS_FILE: path.join(base, 'shared/update-status/result.json'),
        WORK_ROOT: path.join(tmp, 'work'),
        KEYS: path.join(tmp, 'etc/release-keys.pem'),
        BUNDLED_KEYS: path.join(tmp, 'none.pem'),
        SIGNING_KEY: path.join(tmp, 'signing/release-key.pem'),
        DEPLOY_KEY: path.join(tmp, 'deploy-key'),
        KNOWN_HOSTS: path.join(tmp, 'etc/github_known_hosts'),
        INSTALL_ENV: path.join(tmp, 'install.env'),
        INSTALLER: path.join(tmp, 'kept/install-clinic.sh'),
        START_UPDATER: `bash ${UPDATER} --request`,
        APP_GROUP: 'nogroup-that-does-not-exist',
        FAKE_LOG: path.join(tmp, 'installer.log'),
    };
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('releases from git', () => {
    it('fetches a version, signs it with the server key and installs it through the root updater', () => {
        publish('0.5.0');
        const r = run('0.5.0');
        expect(r.code, r.out).toBe(0);
        expect(r.out).toContain('Done: Ortho Clinic 0.5.0 is running.');
        expect(running()).toBe('0.5.0');
        // The kept installer ran, through the updater, with a signature it verified.
        expect(installerLog()).toEqual(['kept clinic.example.com ops@example.com ortho-clinic-0.5.0.tar.gz sig=yes']);
        const status = JSON.parse(fs.readFileSync(env.STATUS_FILE, 'utf8'));
        expect(status).toMatchObject({ status: 'installed', version: '0.5.0' });
        expect(status.id).toMatch(/^local-\d{14}$/);
        expect(fs.readFileSync(env.KEYS, 'utf8')).toContain('-----BEGIN PUBLIC KEY-----');
        expect(fs.readdirSync(env.REQUEST_DIR)).toEqual([]);
        expect(fs.readdirSync(env.WORK_ROOT).filter((f) => /^git\.[A-Za-z0-9]{6}$/.test(f))).toEqual([]);
    });

    it('never writes through a link the app planted in the request folder', () => {
        // The folder is writable by the app's group; root must replace such names, not follow them.
        const victim = path.join(tmp, 'victim');
        fs.writeFileSync(victim, 'keep\n');
        for (const name of ['.request.tmp', 'request.tmp', 'ortho-clinic-0.5.0.tar.gz', 'ortho-clinic-0.5.0.tar.gz.sig']) {
            fs.symlinkSync(victim, path.join(env.REQUEST_DIR, name));
        }
        publish('0.5.0');
        env.START_UPDATER = 'true';
        const r = run('0.5.0');
        expect(fs.readFileSync(victim, 'utf8')).toBe('keep\n');
        expect(fs.lstatSync(path.join(env.REQUEST_DIR, 'request')).isFile()).toBe(true);
        expect(fs.lstatSync(path.join(env.REQUEST_DIR, 'ortho-clinic-0.5.0.tar.gz')).isFile()).toBe(true);
        expect(r.out).toContain('Handed 0.5.0 to the root updater');
    });

    it('runs the fetched version’s own installer with --installer', () => {
        publish('0.5.0');
        const r = run('0.5.0', '--installer');
        expect(r.code, r.out).toBe(0);
        expect(installerLog()).toEqual(['installer clinic.example.com ops@example.com ortho-clinic-0.5.0.tar.gz sig=yes']);
        expect(running()).toBe('0.5.0');
    });

    it.each([
        ['a changed package', (d: string) => fs.appendFileSync(path.join(d, 'ortho-clinic-0.5.0.tar.gz'), 'x'), /does not match its SHA256SUMS/],
        ['a file SHA256SUMS does not list', (d: string) => fs.writeFileSync(path.join(d, 'installer/extra.sh'), 'echo hi\n'), /files that SHA256SUMS does not list/],
        ['no SHA256SUMS', (d: string) => fs.rmSync(path.join(d, 'SHA256SUMS')), /has no SHA256SUMS/],
    ])('refuses %s before anything reaches the updater', (_name, tamper, message) => {
        publish('0.5.0', tamper);
        const r = run('0.5.0');
        expect(r.code).toBe(1);
        expect(r.out).toMatch(message);
        expect(installerLog()).toEqual([]);
        expect(fs.existsSync(env.STATUS_FILE)).toBe(false);
        expect(running()).toBe('0.4.1');
    });

    it('refuses a version that is not published; does nothing for an older or the running one without --reinstall', () => {
        publish('0.5.0');
        expect(run('0.6.0').out).toMatch(/0\.6\.0 is not on the releases branch\. Available: 0\.5\.0/);
        expect(run('0.3.0')).toMatchObject({ code: 0, out: expect.stringContaining('0.3.0 is not newer. Nothing to do') });
        expect(run('0.4.1')).toMatchObject({ code: 0, out: expect.stringContaining('0.4.1 is not newer') });
        expect(installerLog()).toEqual([]);
    });

    it('installs the newest version when none is named', () => {
        publish('0.5.0');
        publish('0.5.1');
        expect(run().code).toBe(0);
        expect(running()).toBe('0.5.1');
    });

    it('reinstalls the running version through its own installer with --reinstall', () => {
        publish('0.5.0');
        expect(run('0.5.0').code).toBe(0);
        const r = run('0.5.0', '--reinstall');
        expect(r.code, r.out).toBe(0);
        expect(installerLog().at(-1)).toBe('installer clinic.example.com ops@example.com ortho-clinic-0.5.0.tar.gz sig=yes');
    });

    it('uses the fetched installer where the root updater is not set up, with --domain and --email on a first install', () => {
        publish('0.5.0');
        fs.rmSync(env.INSTALL_ENV);
        expect(run('0.5.0').out).toMatch(/give --domain clinic\.ortho\.ir --email you@example\.com/);
        const r = run('0.5.0', '--domain', 'new.example.com', '--email', 'me@example.com');
        expect(r.code, r.out).toBe(0);
        expect(installerLog()).toEqual(['installer new.example.com me@example.com ortho-clinic-0.5.0.tar.gz sig=yes']);
    });

    it('uses the fetched installer while the kept copy predates library layers (decisions/0222)', () => {
        fs.writeFileSync(env.INSTALLER, FAKE_INSTALLER.replace('# --- library layers (stand-in)\n', ''));
        publish('0.5.0');
        const r = run('0.5.0');
        expect(r.code, r.out).toBe(0);
        expect(installerLog()).toEqual(['installer clinic.example.com ops@example.com ortho-clinic-0.5.0.tar.gz sig=yes']);
    });

    describe('a light package (decisions/0222)', () => {
        it('installs its base first, through the base’s own installer, when the libraries are not here', () => {
            publish('0.5.0', undefined, { base: '0.5.0' });
            publish('0.5.1', undefined, { base: '0.5.0' });
            const r = run('0.5.1');
            expect(r.code, r.out).toBe(0);
            expect(r.out).toContain('0.5.1 reuses the libraries of 0.5.0, which are not on this server: 0.5.0 first');
            expect(installerLog()).toEqual([
                'installer clinic.example.com ops@example.com ortho-clinic-0.5.0.tar.gz sig=yes',
                'kept clinic.example.com ops@example.com ortho-clinic-0.5.1.tar.gz sig=yes',
            ]);
            expect(running()).toBe('0.5.1');
        });

        it('installs it alone when the base’s libraries are here', () => {
            fs.mkdirSync(path.join(env.BASE, 'deps', LAYER, 'node_modules'), { recursive: true });
            publish('0.5.0', undefined, { base: '0.5.0' });
            publish('0.5.1', undefined, { base: '0.5.0' });
            expect(run('0.5.1').code).toBe(0);
            expect(installerLog()).toEqual(['kept clinic.example.com ops@example.com ortho-clinic-0.5.1.tar.gz sig=yes']);
        });

        it('refuses when its base is older than the running version, so nothing older goes in', () => {
            fs.writeFileSync(path.join(env.BASE, 'releases/old/server/package.json'), JSON.stringify({ version: '0.5.5' }, null, 2));
            publish('0.5.0', undefined, { base: '0.5.0' });
            publish('0.6.0', undefined, { base: '0.5.0' });
            const r = run('0.6.0');
            expect(r.code).toBe(1);
            expect(r.out).toMatch(/0\.6\.0 reuses the libraries of 0\.5\.0, which is older than the running 0\.5\.5/);
            expect(installerLog()).toEqual([]);
        });
    });

    it('lists the published versions', () => {
        publish('0.5.0');
        publish('0.5.1');
        expect(run('--list').out).toContain('Running: 0.4.1\nOn the branch:\n  0.5.0\n  0.5.1');
    });

    it('makes the signing key once, pins it and prints only public keys', () => {
        env.REPO_URL = 'ssh://git@ssh.github.com:443/example/private.git';
        const first = run('--keys');
        expect(first.code, first.out).toBe(0);
        expect(first.out).toContain('ssh-ed25519 AAAA test');
        expect(first.out).toContain('-----BEGIN PUBLIC KEY-----');
        expect(first.out).not.toMatch(/PRIVATE KEY/);
        const pinned = fs.readFileSync(env.KEYS, 'utf8');
        expect(run('--keys').out).toBe(first.out);
        // Pinned once, however often it runs; --quiet (the installer) prints nothing when nothing is new.
        expect(fs.readFileSync(env.KEYS, 'utf8')).toBe(pinned);
        expect(run('--keys', '--quiet').out).toBe('');
        expect(fs.statSync(env.SIGNING_KEY).mode & 0o077).toBe(0);
    });

    it('makes no deploy key for a public repository over https (decisions/0376)', () => {
        env.REPO_URL = 'https://github.com/example/public.git';
        const r = run('--keys');
        expect(r.code, r.out).toBe(0);
        expect(r.out).not.toContain('Deploy key');
        expect(r.out).toContain('-----BEGIN PUBLIC KEY-----');
    });
});
