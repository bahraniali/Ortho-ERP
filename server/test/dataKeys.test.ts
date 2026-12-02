import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { ACTIVATION_MS, loadDataKeys, resealData, rotateDataKey } from '../src/domain/system/dataKeys.js';
import { blindIndex, keyIdOf, open, seal, useDataKeys } from '../src/lib/crypto.js';
import { World } from './world.js';

describe('rotating the data key (decisions/0125)', () => {
    let w: World;
    const later = () => new Date(Date.now() + ACTIVATION_MS + 1000);
    beforeAll(async () => {
        w = await World.build();
    });
    afterAll(() => useDataKeys(new Map(), null));

    it('seals with APP_KEY’s key until a new key is active, then with it, and reads both', async () => {
        const as = await w.as(w.reception);
        await as.post('/patients', { first_name: 'نرگس', last_name: 'کیانی', mobile: '09121119911', national_code: '0012345679', notes: 'یادداشت قدیم' });
        const before = await db().selectFrom('patients').selectAll().where('mobile', '=', '09121119911').executeTakeFirstOrThrow();
        expect(keyIdOf(before.notes)).toBe('v1');

        const k = await rotateDataKey();
        // Not current yet: a process that has not reloaded must still read what others seal.
        expect(await loadDataKeys()).toBeNull();
        expect(keyIdOf(seal('x'))).toBe('v1');
        expect(await loadDataKeys(later())).toBe(k.id);
        const fresh = seal('تازه');
        expect(keyIdOf(fresh)).toBe(k.id);
        expect(open(fresh)).toBe('تازه');
        expect(open(before.notes)).toBe('یادداشت قدیم');

        // A process without the key cannot read it, and says which key it lacks.
        useDataKeys(new Map(), null);
        expect(() => open(fresh)).toThrow(k.id);
        await loadDataKeys(later());
        expect(open(fresh)).toBe('تازه');
    });

    it('re-seals old values with the current key, keeps the blind index, and leaves look-alike text alone', async () => {
        const lookAlike = 'v1: نسخهٔ اول طرح درمان';
        const patient = await db().selectFrom('patients').select(['id', 'national_code_hash']).where('mobile', '=', '09121119911').executeTakeFirstOrThrow();
        await db().updateTable('patients').set({ first_name: lookAlike }).where('id', '=', patient.id).execute();

        const r = await resealData();
        expect(r.resealed).toBeGreaterThan(0);
        expect(r.byColumn['patients.notes']).toBeGreaterThan(0);
        expect(r.skipped).toBeGreaterThanOrEqual(1);

        const row = await db().selectFrom('patients').selectAll().where('id', '=', patient.id).executeTakeFirstOrThrow();
        expect(keyIdOf(row.notes)).toBe(r.key);
        expect(keyIdOf(row.national_code)).toBe(r.key);
        expect(row.first_name).toBe(lookAlike);
        expect(row.national_code_hash).toBe(patient.national_code_hash);
        expect(row.national_code_hash).toBe(blindIndex('0012345679'));

        const page = await (await w.as(w.reception)).page(`/patients/${patient.id}`);
        expect(page.body.props.patient).toMatchObject({ national_code: '0012345679', notes: 'یادداشت قدیم' });
        expect((await resealData()).resealed).toBe(0);
    });

    it('refuses to re-seal before a key is current, and cannot unwrap the keys under another APP_KEY', async () => {
        useDataKeys(new Map(), null);
        await expect(resealData()).rejects.toThrow('key:rotate-data');
        const appKey = config.appKey;
        config.appKey = Buffer.alloc(32, 9).toString('base64');
        try {
            await expect(loadDataKeys()).rejects.toThrow();
        } finally {
            config.appKey = appKey;
        }
    });
});
