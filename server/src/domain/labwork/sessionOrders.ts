/**
 * Lab jobs ordered by a signed session (decisions/0290, owner's decision 2026-11-09): when the session of a
 * visit that orders a treatment's lab work is signed (e.g. the impression for a Hawley plate), the job is
 * made at once in «آماده ارسال» with that work's lab, price line, try-in rounds and days; staff confirm and
 * send it from «کار لابراتوار» as before, changing the lab or details when needed.
 *
 * Rules it guarantees:
 * - the works come from the version the treatment started with, like its price, path and links
 *   (decisions/0211), read with the patient's start answers (services/labWorks.ts `worksOrderedAfter`);
 * - one job per session and work (`lab_jobs.session_id` + `work_key`, unique): an amendment's new signature
 *   never makes it twice;
 * - a work without a lab, or whose lab is switched off, makes no job: there is nothing to send it to;
 * - the job's due day is the first round's days from the signature day, and is set again when it is sent;
 * - the job carries the doctor's order (decisions/0291), prefilled from the fields its form links to (decisions/0301),
 *   else from that visit's session form and the treatment's start answers by key, waiting for the doctor's signature (jobOrders.ts).
 * Never: send a job, owe the lab anything, or change a job staff already have.
 */
import type { Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { addDays, localDate } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { definitionSchema } from '../services/definition.js';
import { worksOrderedAfter, type LabWork } from '../services/labWorks.js';
import { roundDays } from './jobs.js';
import { createJobOrder, prefillOrder, sessionActionValues, sessionFormValues, type OrderLinks } from './jobOrders.js';

/**
 * Make the lab jobs a just-signed session orders (see the module's rules). Inputs: the signing transaction,
 * the signer and the session. Result: the new job ids (empty when none is due or all exist). Side effects:
 * `lab_jobs` rows with their «آماده ارسال» step, audited `lab_job.created` with the session.
 */
export async function orderLabWorkAfterSession(tx: Tx, user: AuthUser, sessionId: number): Promise<number[]> {
    const clinicId = user.clinic!.clinicId;
    const s = await tx
        .selectFrom('clinical_sessions as s')
        .innerJoin('visits as v', 'v.id', 's.visit_id')
        .innerJoin('appointments as a', 'a.id', 'v.appointment_id')
        .innerJoin('appointment_types as at', 'at.id', 'a.appointment_type_id')
        .innerJoin('patient_treatments as t', 't.id', 's.treatment_id')
        .innerJoin('service_versions as sv', 'sv.id', 't.service_version_id')
        .select(['s.id', 's.patient_id', 's.treatment_id', 's.clinician_id', 'at.code as visit', 'at.name as visit_name', 't.clinician_id as doctor', 't.form_data', 'sv.definition'])
        .where('s.id', '=', sessionId)
        .where('s.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!s) return [];
    const def = definitionSchema.safeParse(readJson(s.definition, null));
    if (!def.success) return [];
    const answers = readJson<Record<string, unknown>>(s.form_data, {});
    const works = worksOrderedAfter(def.data.lab, answers, s.visit).filter((w) => w.lab_id);
    if (!works.length) return [];
    // This visit's own form speaks for today, so it comes before the start answers (decisions/0291).
    const sources = [await sessionFormValues(tx, s.id), answers];
    // Fields linked on the treatment page read their question or action's field (decisions/0301).
    const links: OrderLinks = { start: answers, actions: await sessionActionValues(tx, s.id) };
    const made: number[] = [];
    for (const work of works) {
        const id = await orderOne(tx, user, { ...s, treatment_id: s.treatment_id! }, work, sources, links);
        if (id) made.push(id);
    }
    return made;
}

/** One work's job, unless the session already made it or its lab is gone. Result: the new id, or 0. */
async function orderOne(tx: Tx, user: AuthUser, s: { id: number; patient_id: number; treatment_id: number; clinician_id: number | null; doctor: number | null; visit_name: string }, work: LabWork, sources: Array<Record<string, unknown>>, links: OrderLinks): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const exists = await tx.selectFrom('lab_jobs').select('id').where('clinic_id', '=', clinicId).where('session_id', '=', s.id).where('work_key', '=', work.key).executeTakeFirst();
    if (exists) return 0;
    const lab = await tx.selectFrom('dental_labs').select(['id', 'is_active']).where('id', '=', work.lab_id!).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!lab?.is_active) return 0;
    const price = work.price_id ? await tx.selectFrom('dental_lab_prices').select(['id', 'price']).where('id', '=', work.price_id).where('lab_id', '=', lab.id).executeTakeFirst() : undefined;
    const plan = { steps: work.steps.length ? toJson(work.steps) : null, final_days: work.final_days, rounds: 0, price_id: price?.id ?? null };
    const r = await tx
        .insertInto('lab_jobs')
        .values({
            clinic_id: clinicId,
            patient_id: s.patient_id,
            treatment_id: s.treatment_id,
            lab_id: lab.id,
            ...plan,
            work_key: work.key,
            session_id: s.id,
            clinician_id: s.doctor ?? s.clinician_id,
            title: work.name,
            cost: Number(price?.price ?? 0),
            due_on: addDays(localDate(), await roundDays(tx, plan)),
            created_by: user.id,
        })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await createJobOrder(tx, clinicId, id, work.order_fields, prefillOrder(work.order_fields, sources, links));
    await tx.insertInto('lab_job_events').values({ clinic_id: clinicId, job_id: id, status: 'ready', note: `سفارش خودکار بعد از ویزیت «${s.visit_name}»`, created_by: user.id }).execute();
    await audit('lab_job.created', { type: 'patient', id: s.patient_id }, { job: id, lab: lab.id, session: s.id }, tx);
    return id;
}
