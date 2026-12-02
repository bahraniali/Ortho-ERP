import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { createProcess } from '../src/domain/bpms/store.js';
import { World } from './world.js';

/** A clinic names a new process in Persian; the code is made up when none is given (decisions/0242). */
describe('making a process', () => {
    let w: World;
    const codeOf = async (id: number) => (await db().selectFrom('process_definitions').select('code').where('id', '=', id).executeTakeFirstOrThrow()).code;

    beforeAll(async () => {
        w = await World.build();
    });

    it('makes up a code the clinic has not used', async () => {
        const owner = await w.user(w.owner);
        const a = await createProcess(owner, { name: 'کاشت ایمپلنت' });
        const b = await createProcess(owner, { name: 'سفید کردن', code: '' });
        expect(await codeOf(a)).toMatch(/^process_\d+$/);
        expect(await codeOf(b)).toMatch(/^process_\d+$/);
        expect(await codeOf(a)).not.toBe(await codeOf(b));
    });

    it('still takes a code when one is given, and refuses one in use', async () => {
        const owner = await w.user(w.owner);
        expect(await codeOf(await createProcess(owner, { name: 'ارتودنسی کودک', code: 'kids' }))).toBe('kids');
        await expect(createProcess(owner, { name: 'دوباره', code: 'kids' })).rejects.toThrow();
    });
});
