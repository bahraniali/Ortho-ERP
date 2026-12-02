import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { fileCaptured } from '../src/domain/devices/capture.js';
import { World } from './world.js';
// The clinic's bridge, run against this server as a clinic would run it: a sensor's software saves into its folder.
import { folderOnce } from '../../bridge/bridge.mjs';

/** A plain grey picture, `shade` making each one different. */
async function xray(shade: number): Promise<Buffer> {
    const sharp = (await import('sharp')).default;
    return sharp({ create: { width: 120, height: 160, channels: 3, background: { r: shade, g: shade, b: shade } } }).png().toBuffer();
}

/** «عکس از سنسور» (decisions/0338): a capture files the sensor's next images in the patient's record; otherwise the inbox. */
describe('sensor capture', () => {
    let w: World;
    let server: ReturnType<World['app']['listen']>;
    let base: string;
    beforeAll(async () => {
        w = await World.build();
        server = w.app.listen(0);
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => server.close());

    it('files the images that arrive while a capture is open, then sends the rest to the inbox', async () => {
        const owner = await w.as(w.owner);
        const patient = await w.patient();
        const other = await w.patient();
        expect((await owner.post('/settings/devices', { name: 'یونیت ۱', abilities: ['folder'] })).status).toBe(303);
        const key = (await owner.page('/settings/devices')).body.props.flash.device_key as string;
        const device = (await db().selectFrom('clinic_devices').select('id').where('clinic_id', '=', w.clinicId).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
        expect((await owner.post('/settings/devices', { name: 'کارت‌خوان', abilities: ['pos'] })).status).toBe(303);
        const posOnly = (await db().selectFrom('clinic_devices').select('id').where('clinic_id', '=', w.clinicId).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;

        const options = (await owner.get(`/patients/${patient}/capture`)).body as { devices: Array<{ id: number }>; kinds: Array<{ code: string }> };
        expect(options.devices.map((d) => d.id)).toEqual([device]);
        expect(options.kinds[0]!.code).toBe('periapical');
        expect((await owner.post(`/patients/${patient}/capture`, { device_id: posOnly, kind: 'periapical' })).status).toBe(422);
        expect((await owner.post(`/patients/${patient}/capture`, { device_id: device, kind: 'photos' })).status).toBe(422);
        expect((await (await w.as(w.otherOwner)).post(`/patients/${patient}/capture`, { device_id: device, kind: 'periapical' })).status).toBe(404);

        // A capture for one patient, then for another on the same unit: the first closes.
        const first = (await owner.post(`/patients/${other}/capture`, { device_id: device, kind: 'periapical' })).body.id as number;
        const capture = (await owner.post(`/patients/${patient}/capture`, { device_id: device, kind: 'periapical' })).body.id as number;
        expect((await owner.get(`/captures/${first}`)).body.open).toBe(false);

        const dir = mkdtempSync(path.join(tmpdir(), 'sensor-'));
        const old = new Date(Date.now() - 60_000);
        const save = async (name: string, shade: number) => {
            writeFileSync(path.join(dir, name), await xray(shade));
            utimesSync(path.join(dir, name), old, old);
        };
        await save('IMG_0001.png', 40);
        await save('IMG_0002.png', 60);
        const sent = await folderOnce({ server: base, key, folder: { path: dir } });
        expect(sent.map((s) => [s.name, s.status, (s as { filed?: boolean }).filed])).toEqual([['IMG_0001.png', 'added', true], ['IMG_0002.png', 'added', true]]);
        const docs = await db().selectFrom('documents').select(['kind', 'patient_id', 'created_by']).where('clinic_id', '=', w.clinicId).where('patient_id', 'in', [patient, other]).execute();
        expect(docs).toEqual([{ kind: 'periapical', patient_id: patient, created_by: w.owner.id }, { kind: 'periapical', patient_id: patient, created_by: w.owner.id }]);
        const status = (await owner.get(`/captures/${capture}`)).body as { open: boolean; images: Array<{ document_id: number | null; error: string | null }> };
        expect(status.open).toBe(true);
        expect(status.images.every((i) => i.document_id && !i.error)).toBe(true);

        // A sensor's TIFF arrives as a PNG of the same picture.
        const sharp = (await import('sharp')).default;
        writeFileSync(path.join(dir, 'IMG_0004.tif'), await sharp({ create: { width: 90, height: 120, channels: 3, background: { r: 30, g: 30, b: 30 } } }).tiff().toBuffer());
        utimesSync(path.join(dir, 'IMG_0004.tif'), old, old);
        expect((await folderOnce({ server: base, key, folder: { path: dir } }))[0]).toMatchObject({ status: 'added', filed: true });
        expect(await db().selectFrom('documents').select(['title', 'mime']).where('patient_id', '=', patient).orderBy('id', 'desc').executeTakeFirstOrThrow()).toMatchObject({ mime: 'image/png' });

        // Closed: the next image waits in «مدارک بی‌پرونده».
        expect((await owner.post(`/captures/${capture}/close`, {})).status).toBe(200);
        await save('IMG_0003.png', 80);
        expect((await folderOnce({ server: base, key, folder: { path: dir } }))[0]).toMatchObject({ status: 'added' });
        expect((await db().selectFrom('inbox_files').select('status').where('name', '=', 'IMG_0003.png').executeTakeFirstOrThrow()).status).toBe('pending');
    });

    it('closes a capture after 15 quiet minutes, and leaves an image it cannot file in the inbox with the reason', async () => {
        const owner = await w.as(w.owner);
        const patient = await w.patient();
        const device = (await db().selectFrom('clinic_devices').select('id').where('clinic_id', '=', w.clinicId).where('name', '=', 'یونیت ۱').executeTakeFirstOrThrow()).id;
        const capture = (await owner.post(`/patients/${patient}/capture`, { device_id: device, kind: 'periapical' })).body.id as number;
        const later = new Date(Date.now() + 16 * 60_000);
        expect(await fileCaptured(w.clinicId, device, 0, later)).toBeNull();
        expect((await owner.get(`/captures/${capture}`)).body.open).toBe(true);

        // The inbox already filed this row elsewhere: the capture keeps the reason instead of failing the bridge.
        const row = (await db().selectFrom('inbox_files').select('id').where('name', '=', 'IMG_0003.png').executeTakeFirstOrThrow()).id;
        await db().updateTable('inbox_files').set({ status: 'set_aside' }).where('id', '=', row).execute();
        expect(await fileCaptured(w.clinicId, device, row)).toBeNull();
        expect((await db().selectFrom('inbox_files').select('capture_error').where('id', '=', row).executeTakeFirstOrThrow()).capture_error).toBeTruthy();
    });
});
