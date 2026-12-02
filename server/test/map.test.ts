import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The generated code map (docs/map.md and docs/map/, decisions/0311, owner's go 2026-11-10) must match
 * the code, or it would send the next developer to the wrong file. The check regenerates it in memory and
 * compares; the fix is always `npm run map` and committing the result, never editing the map by hand.
 */
const REPO = path.resolve(import.meta.dirname, '../..');

describe('the code map', () => {
    it('is up to date with the code (run `npm run map` when this fails)', () => {
        const r = spawnSync(process.execPath, [path.join(REPO, 'scripts/map.mjs'), '--check'], { encoding: 'utf8' });
        expect(r.stderr).toBe('');
        expect(r.status).toBe(0);
    });

    // Every module says what it is responsible for (docs/DEVELOPING.md, owner's request 2026-12-01): the list of
    // modules without a header block stays empty, so a new file without one fails here.
    it('has a header block for every module', () => {
        const map = fs.readFileSync(path.join(REPO, 'docs/map.md'), 'utf8');
        const section = map.slice(map.indexOf('## Missing headers'));
        expect(section.split('\n').filter((l) => l.startsWith('- '))).toEqual([]);
    });
});
