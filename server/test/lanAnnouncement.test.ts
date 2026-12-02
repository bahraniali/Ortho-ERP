import { describe, expect, it } from 'vitest';
import { announcement } from '../src/domain/system/mdns.js';

describe('mDNS announcement (contract §13.2)', () => {
    it('announces _ortho-clinic._tcp with the TXT the shell reads', () => {
        const a = announcement({ instance: 'مطب دکتر نمونه', port: 8100, serverId: 'a'.repeat(32), fingerprint: 'b'.repeat(64), version: '0.11.2', mode: 'standalone' });
        expect(a).toEqual({
            name: 'مطب دکتر نمونه',
            type: 'ortho-clinic',
            protocol: 'tcp',
            port: 8100,
            disableIPv6: true,
            txt: { v: '1', id: 'a'.repeat(32), fp: 'b'.repeat(64), ver: '0.11.2', mode: 'standalone' },
        });
    });

    it('keeps the instance name within DNS\'s 63 bytes without cutting a letter in half', () => {
        const a = announcement({ instance: 'ع'.repeat(40), port: 8100, serverId: 'x', fingerprint: null, version: '1', mode: 'primary' });
        expect(Buffer.byteLength(a.name)).toBeLessThanOrEqual(63);
        expect(a.name).toBe('ع'.repeat(31));
        expect(a.txt.fp).toBe('');
    });

    it('falls back to the computer name when the clinic has none yet', () => {
        expect(announcement({ instance: '  ', port: 1, serverId: 'x', fingerprint: null, version: '1', mode: 'standalone' }).name).not.toBe('');
    });
});
