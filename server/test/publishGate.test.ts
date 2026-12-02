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
});
