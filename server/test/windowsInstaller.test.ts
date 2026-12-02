/**
 * Guards for the Windows installer (decisions/0370, docs/desktop/contract.md §13): the files in
 * deploy/windows cannot run on Linux, so these checks catch the mistakes that would only show on a
 * clinic's PC: a `.env` key the contract pins but the installer forgets, a key the server never
 * reads, a PowerShell script Windows PowerShell 5.1 would read in the wrong encoding, and an NSIS
 * script that lost its Persian language or its hook for the WinUI shell.
 * Reads files only; never runs PowerShell or NSIS.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WINDOWS = path.join(ROOT, 'deploy/windows');
const read = (file: string) => fs.readFileSync(path.join(WINDOWS, file), 'utf8');

/** contract §13.1: what the installer writes into `.env`, read from the contract itself so the two cannot drift. */
function contractEnvKeys(): string[] {
    const contract = fs.readFileSync(path.join(ROOT, 'docs/desktop/contract.md'), 'utf8');
    // The paragraph under the folder tree: DB_ROOT_PASSWORD in its prose, then the list after "`.env` written by the installer:".
    const paragraph = contract.match(/\nServices: `OrthoClinicDB`([\s\S]*?)\n\n/);
    if (!paragraph) throw new Error('contract §13.1 lost its paragraph on services and .env');
    return [...paragraph[1].matchAll(/`([A-Z][A-Z_]+)[=`]/g)].map((m) => m[1]);
}

/**
 * Written beyond the contract's list, with the contract's own desktop defaults, so a build without edition
 * and windows-runtime never stores patients' files inside the install folder (decisions/0370).
 */
const DEFENSIVE_ENV_KEYS = ['HOST', 'STORAGE_DIR'];

/** Keys read by streams that may not be merged on this branch yet (edition, windows-runtime, windows-backup). */
const READ_BY_OTHER_STREAMS = new Set(['EDITION', 'DATA_DIR', 'MARIADB_BIN_DIR', 'DB_ROOT_PASSWORD']);

/** The keys of the `$envValues` block in install-server.ps1 (`KEY = ...` lines inside `[ordered]@{ ... }`). */
function installerEnvKeys(): string[] {
    const script = read('install-server.ps1');
    const block = script.match(/\$envValues = \[ordered\]@\{([\s\S]*?)\n\s*\}/);
    if (!block) throw new Error('install-server.ps1 has no $envValues block');
    return [...block[1].matchAll(/^\s*([A-Z_]+)\s*=/gm)].map((m) => m[1]);
}

describe('Windows installer', () => {
    it('writes every .env key the contract pins, and no other', () => {
        const contract = contractEnvKeys();
        expect(contract).toContain('APP_KEY');
        expect(installerEnvKeys().sort()).toEqual([...contract, ...DEFENSIVE_ENV_KEYS].sort());
    });

    it('writes only keys the server reads (or a stream that is not merged yet reads)', () => {
        const config = fs.readFileSync(path.join(ROOT, 'server/src/config.ts'), 'utf8');
        const unread = installerEnvKeys().filter((k) => !READ_BY_OTHER_STREAMS.has(k) && !config.includes(`'${k}'`));
        expect(unread).toEqual([]);
    });

    it('keeps every PowerShell script ASCII, since Windows PowerShell 5.1 reads a file without a BOM as ANSI', () => {
        const scripts = fs.readdirSync(WINDOWS).filter((f) => f.endsWith('.ps1'));
        expect(scripts).toEqual(expect.arrayContaining(['common.ps1', 'install-server.ps1', 'install-client.ps1', 'trust-server.ps1', 'uninstall.ps1']));
        for (const file of scripts) {
            const bytes = fs.readFileSync(path.join(WINDOWS, file));
            expect(bytes.findIndex((b) => b > 0x7f), file).toBe(-1);
        }
    });

    it('registers the update task from an XML with the install folder, and makes the update folders', () => {
        const script = read('install-server.ps1');
        // Windows PowerShell 5.1 splits a /TR value that has quotes inside at its spaces.
        expect(script).not.toMatch(/'\/TR'/);
        expect(script).toContain("'/XML'");
        expect(script).toMatch(/-File `"\$script`" -InstallDir/);
        for (const folder of ['UpdateRequest', 'UpdateStatus', 'Updates']) expect(script).toContain(`$P.${folder}`);
    });

    it('builds a Persian, 64-bit installer whose launcher prefers the WinUI shell, then Edge app mode', () => {
        const installer = read('installer.nsi');
        expect(installer.charCodeAt(0), 'UTF-8 BOM, so makensis reads the Persian text as Unicode').toBe(0xfeff);
        expect(installer).toContain('!insertmacro MUI_LANGUAGE "Farsi"');
        expect(installer).toContain('Target amd64-unicode');
        const launcher = read('launcher.nsi');
        expect(launcher).toContain('shell\\OrthoClinic.Desktop.exe');
        expect(launcher).toContain('--app=');
    });
});
