import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { pruneSpentRows } from '../src/domain/system/prune.js';
import { World } from './world.js';

/** The worker's pruning of rows nothing reads any more (debt review 2026-11-15). */
describe('pruneSpentRows', () => {
    let w: World;
    const now = new Date('2026-11-15T10:00:00Z');
    const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);

    beforeAll(async () => {
        w = await World.build();
        await db().deleteFrom('otp_codes').execute();
        await db().deleteFrom('login_links').execute();
        await db().deleteFrom('request_keys').execute();
        await db().deleteFrom('event_deliveries').execute();
        await db().deleteFrom('notifications').execute();
    });

    const otp = (createdAt: Date, mobile: string) =>
        db().insertInto('otp_codes').values({ mobile, code_hash: 'x', expires_at: new Date(createdAt.getTime() + 120_000), created_at: createdAt }).execute();
    const link = (expiresAt: Date, hash: string, usedAt: Date | null = null) =>
        db().insertInto('login_links').values({ user_id: w.owner.id, token_hash: hash.padEnd(64, '0'), expires_at: expiresAt, used_at: usedAt }).execute();
    const key = (createdAt: Date, k: string) =>
        db().insertInto('request_keys').values({ clinic_id: w.clinicId, scope: 'lead.convert', request_key: k.padEnd(36, '0'), result_id: 1, created_at: createdAt }).execute();
    const delivery = (eventId: number, status: 'pending' | 'done' | 'dead', doneAt: Date | null) =>
        db().insertInto('event_deliveries').values({ event_id: eventId, consumer: 'test', clinic_id: w.clinicId, status, done_at: doneAt }).execute();

    it('deletes spent codes, links, request keys and old delivered events, and keeps everything still read', async () => {
        await otp(ago(3), '09120000001');
        await otp(new Date(now.getTime() - 30 * 60_000), '09120000002');
        await link(ago(2), 'a', ago(2));
        await link(ago(2), 'b');
        await link(new Date(now.getTime() + 5 * 60_000), 'c');
        await key(ago(40), 'old');
        await key(ago(3), 'new');
        await delivery(1, 'done', ago(45));
        await delivery(2, 'done', ago(5));
        await delivery(3, 'dead', ago(90));
        await delivery(4, 'pending', null);

        const pruned = await pruneSpentRows(now);

        expect(pruned).toBe(5);
        // The resend limit reads the last hour of codes, so a recent code stays.
        expect((await db().selectFrom('otp_codes').select('mobile').execute()).map((r) => r.mobile)).toEqual(['09120000002']);
        expect((await db().selectFrom('login_links').select('token_hash').execute()).map((r) => r.token_hash[0])).toEqual(['c']);
        expect((await db().selectFrom('request_keys').select('request_key').execute()).map((r) => r.request_key.slice(0, 3))).toEqual(['new']);
        // A dead delivery is kept: data health counts it until someone looks.
        expect((await db().selectFrom('event_deliveries').select('event_id').orderBy('event_id').execute()).map((r) => r.event_id)).toEqual([2, 3, 4]);
    });

    it('deletes in batches until the backlog is gone', async () => {
        await db().insertInto('otp_codes').values(Array.from({ length: 25 }, (_, i) => ({ mobile: `0912000${String(i).padStart(4, '0')}`, code_hash: 'x', expires_at: ago(9), created_at: ago(9) }))).execute();
        expect(await pruneSpentRows(now, { batch: 10 })).toBe(25);
        expect(await db().selectFrom('otp_codes').select('id').where('created_at', '<', ago(1)).execute()).toEqual([]);
    });

    it('deletes notifications read over a year ago in the night run only, and never an unread one', async () => {
        const staff = await db().selectFrom('staff').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        const note = (readAt: Date | null, key: string) =>
            db().insertInto('notifications').values({ clinic_id: w.clinicId, staff_id: staff.id, recipient: `s:${staff.id}`, event: 'test', title: key, dedupe_key: key, created_at: ago(500), read_at: readAt }).execute();
        await note(ago(400), 'old-read');
        await note(ago(30), 'recent-read');
        await note(null, 'old-unread');
        const titles = async () => (await db().selectFrom('notifications').select('title').orderBy('title').execute()).map((r) => r.title);

        await pruneSpentRows(now);
        expect(await titles()).toEqual(['old-read', 'old-unread', 'recent-read']);

        await pruneSpentRows(new Date('2026-11-15T00:37:00Z'));
        expect(await titles()).toEqual(['old-unread', 'recent-read']);
    });
});
