import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicGaps, myGaps } from '../src/domain/completion/gaps.js';
import { createLetter, sendLetter, updateDraft } from '../src/domain/letters/letters.js';
import { closeLetter } from '../src/domain/letters/replies.js';
import { patientTimeline } from '../src/domain/patients/timeline.js';
import { World } from './world.js';

/** A letter's lifecycle on the patient's timeline, and an unanswered one as a completion gap (decisions/0090). */
describe('letter lifecycle on the timeline and as a gap', () => {
    let w: World;
    let patient: number;
    const all = { payments: true, lab: true, sessionLinks: true, letters: true };
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
    });

    const sent = async (template: string, daysAgo: number) => {
        const owner = await w.user(w.owner);
        const id = await createLetter(owner, patient, { template });
        await updateDraft(owner, id, { recipient_name: 'دکتر رضا نوری', subject: `نامهٔ ${template}`, body: 'متن نامه برای آزمون چرخه.' });
        await sendLetter(owner, id, { method: 'print' });
        await db().updateTable('letters').set({ sent_at: new Date(Date.now() - daysAgo * 86_400_000) }).where('id', '=', id).execute();
        return id;
    };

    it('shows each step of a sent letter, never a draft, and only to those who see letters', async () => {
        const id = await sent('opinion', 1);
        await createLetter(await w.user(w.owner), patient, { template: 'opinion' });
        const now = new Date();
        await db().updateTable('letters').set({ opened_at: now, replied_at: now, replied_name: 'دکتر رضا نوری', reply: null, status: 'answered' }).where('id', '=', id).execute();
        const keys = (await patientTimeline(w.clinicId, patient, all)).filter((e) => e.kind === 'letter').map((e) => e.key);
        expect(keys.sort()).toEqual([`letter:${id}:answered`, `letter:${id}:opened`, `letter:${id}:sent`]);
        expect((await patientTimeline(w.clinicId, patient, { ...all, letters: false })).some((e) => e.kind === 'letter')).toBe(false);
    });

    it('counts a letter waiting over 14 days as its doctor’s gap until it is answered or closed with a reason', async () => {
        const fresh = await sent('opinion', 3);
        const old = await sent('opinion', 20);
        const none = await sent('information', 20);
        const keys = (await clinicGaps(w.clinicId)).filter((g) => g.type === 'letter_unanswered').map((g) => g.ref.letter_id);
        expect(keys).toContain(old);
        expect(keys).not.toContain(fresh);
        expect(keys).not.toContain(none);
        expect((await myGaps(await w.user(w.owner))).counts.letter_unanswered).toBeGreaterThan(0);
        expect((await myGaps(await w.user(w.reception))).counts.letter_unanswered).toBe(0);
        await closeLetter(await w.user(w.owner), old, { reason: 'بیمار به پزشک دیگری رفت' });
        expect((await clinicGaps(w.clinicId)).some((g) => g.ref.letter_id === old)).toBe(false);
        const closed = (await patientTimeline(w.clinicId, patient, all)).find((e) => e.key === `letter:${old}:closed`)!;
        expect(closed).toMatchObject({ warn: true, detail: 'بیمار به پزشک دیگری رفت' });
    });
});
