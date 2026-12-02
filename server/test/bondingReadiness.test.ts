import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { evaluate, patientFacts } from '../src/domain/bpms/facts.js';
import { seal } from '../src/lib/crypto.js';
import { phraseCondition, readPhrase, type Phrase } from '../../client/src/Components/process/phrases.js';
import { World } from './world.js';

/** Bonding waits for hygiene and for prerequisite referrals; the doctor may pass (decisions/0174). */
describe('readiness for bonding', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const exam = async (patient: number, hygiene: string, signed: boolean, at: Date) => {
        const v = await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'walk_in', day: '2026-10-01', arrived_at: at }).executeTakeFirstOrThrow();
        const s = await db().insertInto('clinical_sessions').values({ clinic_id: w.clinicId, visit_id: Number(v.insertId), patient_id: patient, clinician_id: w.clinicianStaffId, status: signed ? 'signed' : 'draft', signed_at: signed ? at : null }).executeTakeFirstOrThrow();
        await db().insertInto('clinical_actions').values({ clinic_id: w.clinicId, session_id: Number(s.insertId), code: 'exam', details: seal(JSON.stringify({ hygiene })) }).execute();
    };
    const letter = (patient: number, status: string, request: string | null) =>
        db().insertInto('letters').values({ clinic_id: w.clinicId, patient_id: patient, template_code: 'x', template_version: 1, purpose: 'referral', recipient_kind: 'external', recipient_name: 'دکتر عمومی', subject: 'ترمیم', body: '-', attachments: '[]', request, reply_kind: 'report', status, clinician_id: w.clinicianStaffId, created_by: w.owner.id, sent_at: new Date() }).execute();
    const ready = (p: Phrase) => phraseCondition(p);

    it('reads the last signed exam\'s hygiene and the referrals still waiting', async () => {
        const patient = await w.patient(w.clinicId, 'رها');
        let f = await patientFacts(db(), w.clinicId, patient);
        expect(f.readiness).toEqual({ 'clinical:hygiene': null, 'referral:open': 0 });
        expect(evaluate(ready({ kind: 'hygiene_not_poor' }), f)).toBe(true); // never examined: not held back

        await exam(patient, 'poor', true, new Date(Date.now() - 86_400_000));
        await exam(patient, 'good', false, new Date()); // a draft does not count
        f = await patientFacts(db(), w.clinicId, patient);
        expect(f.readiness!['clinical:hygiene']).toBe('poor');
        expect(evaluate(ready({ kind: 'hygiene_poor' }), f)).toBe(true);
        expect(evaluate(ready({ kind: 'hygiene_not_poor' }), f)).toBe(false);

        await exam(patient, 'fair', true, new Date());
        await letter(patient, 'sent', JSON.stringify([{ code: 'restoration', details: { teeth: [16] } }]));
        await letter(patient, 'answered', JSON.stringify([{ code: 'scaling', details: { jaw: 'both' } }]));
        await letter(patient, 'sent', null); // a letter that asks for no work is no prerequisite
        f = await patientFacts(db(), w.clinicId, patient);
        expect(f.readiness).toEqual({ 'clinical:hygiene': 'fair', 'referral:open': 1 });
        expect(evaluate(ready({ kind: 'hygiene_not_poor' }), f)).toBe(true);
        expect(evaluate(ready({ kind: 'referrals_done' }), f)).toBe(false);
        expect(evaluate(ready({ kind: 'referrals_open' }), f)).toBe(true);
    });

    it('writes and reads each readiness sentence back as the same phrase', () => {
        for (const kind of ['hygiene_not_poor', 'hygiene_poor', 'referrals_done', 'referrals_open'] as const) expect(readPhrase(phraseCondition({ kind }))).toEqual({ kind });
    });
});
