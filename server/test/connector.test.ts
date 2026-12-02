import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) return e.name === 'kit' && dir === SRC ? [] : sourceFiles(full);
        return e.name.endsWith('.ts') ? [full] : [];
    });
}

/** The kit is reached only through connector/index.ts (decisions/0355), so a build without it replaces one file. */
describe('the connector', () => {
    it('is the only module that imports the kit', () => {
        const door = path.join(SRC, 'connector', 'index.ts');
        const strays = sourceFiles(SRC)
            .filter((f) => f !== door && /from '(\.\.?\/)+kit\//.test(fs.readFileSync(f, 'utf8')))
            .map((f) => path.relative(SRC, f));
        expect(strays).toEqual([]);
    });

    it("offers, without the kit, every name the official door offers, and its build reads no page and corrects no picture", async () => {
        const official = await import('../src/connector/index.js');
        const open = await import('../src/connector/open.js');
        expect(Object.keys(open).sort()).toEqual(Object.keys(official).sort());
        expect(open.ocrReadable('image/jpeg')).toBe(false);
        expect(open.correctable('image/jpeg')).toBe(false);
        expect(open.compareVersions('1.2.0', '1.10.0')).toBe(official.compareVersions('1.2.0', '1.10.0'));
        await expect(open.createSignInClient({ coreUrl: 'x', clientId: 'x', clientSecret: 'x' }).byMobile('09120000000')).rejects.toBeInstanceOf(open.CoreUnreachableError);
    });
});
