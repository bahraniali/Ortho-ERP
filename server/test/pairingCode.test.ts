import { describe, expect, it } from 'vitest';
import { isPairingCode, newPairingCode, normalisePairingCode, openPairingBox, pairingCodeHash, sealPairingBox } from '../src/domain/sync/pairingCode.js';

/** The one-time pairing code and the boxes it locks (decisions/0366, contract §11.1). */
describe('pairing code', () => {
    it('is 12 Crockford base32 characters shown in three groups', () => {
        for (let i = 0; i < 50; i++) {
            const code = newPairingCode();
            expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
            expect(isPairingCode(normalisePairingCode(code))).toBe(true);
        }
    });

    it('normalises what a person types: case, dashes, spaces and look-alike letters', () => {
        expect(normalisePairingCode(' abcd-efgh-jkmn ')).toBe('ABCDEFGHJKMN');
        expect(normalisePairingCode('o0il-1234 5678')).toBe('001112345678');
        expect(isPairingCode(normalisePairingCode('ABCD-EFGH-JKMU'))).toBe(false);
        expect(isPairingCode(normalisePairingCode('ABCD-EFGH-JKM'))).toBe(false);
    });

    it('hashes the normalised code as sha256 hex', () => {
        expect(pairingCodeHash('ABCDEFGHJKMN')).toMatch(/^[0-9a-f]{64}$/);
        expect(pairingCodeHash(normalisePairingCode('abcd-efgh-jkmn'))).toBe(pairingCodeHash('ABCDEFGHJKMN'));
    });

    it('opens a box only with the same code and purpose', () => {
        const box = sealPairingBox('ABCD-EFGH-JKMN', 'app-key', 'the clinic key');
        expect(Buffer.from(box, 'base64').length).toBe(12 + 16 + Buffer.byteLength('the clinic key'));
        expect(openPairingBox('abcdefghjkmn', 'app-key', box)).toBe('the clinic key');
        expect(() => openPairingBox('ABCD-EFGH-JKMP', 'app-key', box)).toThrow();
        expect(() => openPairingBox('ABCD-EFGH-JKMN', 'sync-secret', box)).toThrow();
    });
});
