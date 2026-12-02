import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { documentFile, uploadDocument } from '../src/domain/patients/documents.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

/** Patient files in Ortho Core's metered storage (decisions/0014), against a fake Core. */
describe('patient files in Ortho Core', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string; signIn: boolean };
    const by = () => ({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' as const });
    const pathOf = async (id: number) => (await db().selectFrom('documents').select('file_path').where('id', '=', id).executeTakeFirstOrThrow()).file_path!;

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    it('keeps files on disk while the clinic\'s wallet is not connected', async () => {
        const id = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
        expect(await pathOf(id)).toMatch(/^clinics\//);
        expect(core.api.files.size).toBe(0);
    });

    it('stores sealed bytes in Core once connected, and reads them back', async () => {
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
        const id = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
        expect(await pathOf(id)).toMatch(/^core:/);
        const [sent] = core.api.files.values();
        expect(sent.equals(PNG)).toBe(false);
        expect((await documentFile(w.clinicId, id)).body.equals(PNG)).toBe(true);
    });

    it('says so when the clinic\'s storage is full, and falls back to disk when Core is down', async () => {
        core.api.storageFull = true;
        await expect(uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG)).rejects.toMatchObject({ errors: { file: expect.stringContaining('پر است') } });
        core.api.storageFull = false;

        const url = settings.url;
        settings.url = 'http://127.0.0.1:1';
        try {
            const id = await uploadDocument(by(), await w.patient(), { kind: 'opg' }, PNG);
            expect(await pathOf(id)).toMatch(/^clinics\//);
        } finally {
            settings.url = url;
        }
    });
});
