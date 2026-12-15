import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * scripts/publish-release.sh runs the typecheck and the tests of the clean checkout before it
 * builds (decisions/0048). Running the whole publish here would run this suite inside itself, so
 * this reads the script: the gate is there, before the build, and nothing skips it.
 */
describe('publish-release.sh test gate', () => {
    const script = fs.readFileSync(path.resolve(__dirname, '../../scripts/publish-release.sh'), 'utf8');

    it('typechecks and tests the clean checkout before building, with no way around it', () => {
        const gate = script.indexOf('npm run typecheck && npm test');
        const build = script.indexOf('bash scripts/build-release.sh --version');
        expect(gate).toBeGreaterThan(0);
        expect(build).toBeGreaterThan(gate);
        expect(script).not.toMatch(/--no-tests|--skip-tests|SKIP_TESTS/);
    });

    // 0.28.0's installer folder lacked the blue-green script install-clinic.sh asks for, so a first install on a
    // fresh server stopped at "Missing …/ortho-clinic-bluegreen.sh" (seen on our own server, 2026-12-14).
    it('copies into installer/ every file install-clinic.sh requires', () => {
        const installer = fs.readFileSync(path.resolve(__dirname, '../../deploy/install-clinic.sh'), 'utf8');
        const check = installer.split('\n').find((line) => line.startsWith('for f in "$HERE/ortho-clinic-update.sh"')) ?? '';
        const required = [...check.matchAll(/\$HERE\/([^"/]+)/g)].map((m) => m[1]);
        expect(required).toContain('ortho-clinic-bluegreen.sh');
        const copy = script.slice(script.indexOf('mkdir -p "$d/installer"'), script.indexOf('$d/installer/README.md'));
        for (const file of required) expect(copy).toContain(`$src/deploy/${file}`);
    });
});
