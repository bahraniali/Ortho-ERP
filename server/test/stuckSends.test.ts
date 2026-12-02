import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { requeueStuckSends, STUCK_AFTER_MS } from '../src/domain/system/stuckSends.js';
import { startWorker } from '../src/domain/system/worker.js';
import { World } from './world.js';

/**
 * Review 2026-11-15: a process stopped while a message was claimed (queued → sending) left it `sending` forever.
 * The worker now puts such rows back in the queue, and stopping the worker waits for the tick it is running.
 */
describe('messages left in sending', () => {
    let w: World;
    let patient: number;
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
    });

    const ago = (ms: number) => new Date(Date.now() - ms);
    const notice = async (key: string, createdAt: Date, status = 'sending') =>
        Number((await db().insertInto('patient_notices').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'advice', notice_key: key, channel: 'sms', text: 'متن', status, created_at: createdAt }).executeTakeFirstOrThrow()).insertId);
    const crm = async (key: string, createdAt: Date) =>
        Number((await db().insertInto('crm_messages').values({ clinic_id: w.clinicId, mobile: '09120000000', text: 'متن', source: 'manual', message_key: key, status: 'sending', created_at: createdAt }).executeTakeFirstOrThrow()).insertId);
    const notification = async (createdAt: Date) =>
        Number((await db().insertInto('notifications').values({ clinic_id: w.clinicId, patient_id: patient, recipient: 'patient', event: 'test', channel: 'sms', title: 'آزمون', status: 'sending', created_at: createdAt }).executeTakeFirstOrThrow()).insertId);
    const statusOf = async (table: 'patient_notices' | 'crm_messages' | 'notifications', id: number) => (await db().selectFrom(table).select('status').where('id', '=', id).executeTakeFirstOrThrow()).status;

    it('requeues rows claimed long ago in the three queues, and leaves a send in flight and other states alone', async () => {
        const old = STUCK_AFTER_MS + 60_000;
        const stuck = { notice: await notice('stuck-1', ago(old)), crm: await crm('stuck-1', ago(old)), notification: await notification(ago(old)) };
        const fresh = { notice: await notice('fresh-1', ago(5_000)), crm: await crm('fresh-1', ago(5_000)), notification: await notification(ago(5_000)) };
        const sent = await notice('sent-1', ago(old), 'sent');
        expect(await requeueStuckSends()).toBe(3);
        expect([await statusOf('patient_notices', stuck.notice), await statusOf('crm_messages', stuck.crm), await statusOf('notifications', stuck.notification)]).toEqual(['queued', 'queued', 'queued']);
        expect([await statusOf('patient_notices', fresh.notice), await statusOf('crm_messages', fresh.crm), await statusOf('notifications', fresh.notification)]).toEqual(['sending', 'sending', 'sending']);
        expect(await statusOf('patient_notices', sent)).toBe('sent');
        expect(await requeueStuckSends()).toBe(0);
    });

    it('stopping the worker waits for the tick it is running', async () => {
        let started!: () => void;
        const running = new Promise<void>((r) => (started = r));
        let finish!: () => void;
        const held = new Promise<void>((r) => (finish = r));
        let ticks = 0;
        const stop = startWorker(5, async () => {
            ticks++;
            started();
            await held;
        });
        await running;
        let stopped = false;
        const stopping = stop().then(() => (stopped = true));
        await new Promise((r) => setTimeout(r, 30));
        expect(stopped).toBe(false);
        finish();
        await stopping;
        expect(stopped).toBe(true);
        expect(ticks).toBe(1);
    });
});
