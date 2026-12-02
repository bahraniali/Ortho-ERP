import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * decisions/0379: deploy/ortho-clinic-bluegreen.sh with stand-ins for systemd and Nginx. The stand-in `systemctl`
 * starts a small HTTP server on the slot's port that answers /up with the slot's release name (or never answers when
 * the release holds a BROKEN file), so the script's real health checks, switch and rollback run against real sockets.
 */
const SCRIPT = path.resolve(import.meta.dirname, '../../deploy/ortho-clinic-bluegreen.sh');

const portFree = (port: number) =>
    new Promise<boolean>((resolve) => {
        const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true)));
        s.listen(port, '127.0.0.1');
    });

describe('blue-green switching', () => {
    let dir: string;
    let env: NodeJS.ProcessEnv;
    let usable = true;
    beforeAll(async () => {
        usable = (await portFree(3301)) && (await portFree(3302)) && spawnSync('sh', ['-c', 'command -v curl']).status === 0;
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bluegreen-'));
        const base = path.join(dir, 'srv');
        fs.mkdirSync(path.join(base, 'releases'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'nginx'));
        for (const r of ['1.0.0', '1.1.0', '1.2.0']) fs.mkdirSync(path.join(base, 'releases', r, 'server'), { recursive: true });
        fs.writeFileSync(path.join(base, 'releases', '1.2.0', 'BROKEN'), '');
        const server = path.join(dir, 'server.mjs');
        fs.writeFileSync(
            server,
            `import http from 'node:http'; import fs from 'node:fs';
const [port, release] = process.argv.slice(2);
if (fs.existsSync(release + '/BROKEN')) setInterval(() => {}, 1000);
else http.createServer((q, s) => s.end(release.split('/').pop())).listen(Number(port), '127.0.0.1');`,
        );
        const systemctl = path.join(dir, 'systemctl');
        fs.writeFileSync(
            systemctl,
            `#!/usr/bin/env bash
# stand-in: restart|stop|enable|disable [--quiet] ortho-clinic@<port>
cmd="$1"; unit="\${@: -1}"; port="\${unit#ortho-clinic@}"; pidf="${dir}/pid-$port"
echo "$cmd $unit" >> "${dir}/systemctl.log"
stop() { [[ -f "$pidf" ]] && kill "$(cat "$pidf")" 2>/dev/null; rm -f "$pidf"; sleep 0.2; }
case "$cmd" in
  restart) stop; nohup node "${server}" "$port" "$(readlink -f "${base}/slots/$port")" >/dev/null 2>&1 & echo $! > "$pidf" ;;
  stop) stop ;;
esac
exit 0
`,
        );
        fs.chmodSync(systemctl, 0o755);
        env = {
            ...process.env,
            BASE: base,
            UPSTREAM: path.join(dir, 'nginx', 'upstream.conf'),
            SYSTEMCTL: systemctl,
            NGINX_RELOAD: `echo reload >> ${dir}/nginx.log`,
            MIGRATE: `echo migrated >> ${dir}/migrate.log; true`,
            DRAIN_SECONDS: '0',
            HEALTH_SECONDS: '8',
        };
    });
    afterAll(() => {
        for (const f of fs.readdirSync(dir).filter((f) => f.startsWith('pid-'))) {
            try {
                process.kill(Number(fs.readFileSync(path.join(dir, f), 'utf8')));
            } catch {
                // already gone
            }
        }
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const run = (...args: string[]) => spawnSync('bash', [SCRIPT, ...args], { env, encoding: 'utf8', timeout: 120_000 });
    const serving = () => fs.readFileSync(env.UPSTREAM!, 'utf8').match(/127\.0\.0\.1:(\d+)/)![1];
    // curl, not fetch: a kept-alive socket the stand-in server closed meanwhile would fail a fetch for the wrong reason.
    const answer = async (port: string) => {
        const r = spawnSync('curl', ['-fsS', '-m', '3', `http://127.0.0.1:${port}/up`], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`nothing answers on ${port}`);
        return r.stdout;
    };
    const status = () => execFileSync('bash', [SCRIPT, 'status'], { env, encoding: 'utf8' }).trim();

    it('deploys the first release, then the next beside it, and switches only to an answering slot', async () => {
        if (!usable) return;
        const rel = (v: string) => path.join(env.BASE!, 'releases', v);
        expect(run('deploy', rel('1.0.0')).status).toBe(0);
        expect(status()).toBe('3301 1.0.0 -');
        expect(await answer(serving())).toBe('1.0.0');

        expect(run('deploy', rel('1.1.0')).status).toBe(0);
        expect(serving()).toBe('3302');
        expect(await answer('3302')).toBe('1.1.0');
        expect(status()).toBe('3302 1.1.0 1.0.0');
        expect(fs.readlinkSync(path.join(env.BASE!, 'current'))).toBe(rel('1.1.0'));
        // Migrations ran before each start, while the old slot served.
        expect(fs.readFileSync(path.join(dir, 'migrate.log'), 'utf8').trim().split('\n')).toHaveLength(2);
        // The old slot was stopped after its drain.
        await expect(answer('3301')).rejects.toThrow();

        // A release that never answers: nothing switches, the serving slot keeps serving.
        const broken = run('deploy', rel('1.2.0'));
        expect(broken.status, broken.stderr + fs.readFileSync(path.join(dir, 'systemctl.log'), 'utf8')).toBe(2);
        expect(serving()).toBe('3302');
        expect(await answer('3302')).toBe('1.1.0');
    }, 150_000);

    it('rolls back to the previous release in seconds, and refuses when there is none', async () => {
        if (!usable) return;
        // The broken 1.2.0 attempt left slot 3301 linked to it; put 1.0.0 back as the previous release.
        fs.rmSync(path.join(env.BASE!, 'slots', '3301'));
        fs.symlinkSync(path.join(env.BASE!, 'releases', '1.0.0'), path.join(env.BASE!, 'slots', '3301'));
        expect(run('rollback').status).toBe(0);
        expect(serving()).toBe('3301');
        expect(await answer('3301')).toBe('1.0.0');
        expect(status()).toBe('3301 1.0.0 1.1.0');
        const log = fs.readFileSync(path.join(dir, 'systemctl.log'), 'utf8');
        expect(log).toContain('enable ortho-clinic@3301');
        expect(log).toContain('disable ortho-clinic@3302');
        fs.rmSync(path.join(env.BASE!, 'slots', '3302'));
        expect(run('rollback').status).toBe(1);
    }, 150_000);
});
