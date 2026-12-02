/**
 * «کار باز این بیمار» (phase 7.3, decisions/0191): one bar at the top of the patient's record listing
 * what is still waiting for someone, so the desk sees it before scrolling: open tasks, the stage each
 * running treatment waits at, extras waiting for confirmation, offers waiting for a choice or an
 * approval, pages sent for signing and not signed. Overdue installments are not repeated here: the
 * booking-lock notice above the record already says them (decisions/0078).
 *
 * Rules:
 * - read from the same rows as the record's sections, never a separate list, so closing the work in
 *   its section clears it here;
 * - a part the viewer may not see in its section is left out (tasks without `tasks.view`, money
 *   without `payments.record`, offers without `offers.manage` or `payments.record`).
 * Never: write anything, or read another clinic's or patient's rows.
 */
import { db } from '../../db/index.js';
import { versionGraph } from '../bpms/engine.js';
import { stageByKey } from '../bpms/graph.js';
import { pendingExtraCharges } from '../payments/extraCharges.js';
import { patientTasks } from '../tasks/patientTasks.js';
import { localDate } from '../../lib/time.js';

/** What a piece of open work is; the bar picks its icon from it. */
export type OpenWorkKind = 'task' | 'stage' | 'extra' | 'offer' | 'signature';

/** One piece of open work. */
export interface OpenWork {
    key: string;
    kind: OpenWorkKind;
    title: string;
    detail: string | null;
    /** Late or overdue. */
    warn: boolean;
    /** Where doing it starts, as a route name and id; null when it is done in a section of this page. */
    link: { route: string; id: number } | null;
}

/** Which parts the viewer may see, by the same rights as the record's sections. */
export interface OpenWorkScope { tasks: boolean; payments: boolean; offers: boolean }

const fa = (n: number) => n.toLocaleString('fa-IR');

/**
 * The patient's open work, late items first. Inputs: the clinic, the patient (this clinic's: the page
 * checked it), what the viewer may see. No side effects.
 */
export async function openWork(clinicId: number, patientId: number, scope: OpenWorkScope): Promise<OpenWork[]> {
    const parts = await Promise.all([
        scope.tasks ? openTasks(clinicId, patientId) : [],
        openStages(clinicId, patientId, scope.tasks),
        scope.payments ? waitingExtras(clinicId, patientId) : [],
        scope.offers ? waitingOffers(clinicId, patientId) : [],
        unsignedPages(clinicId, patientId),
    ]);
    return parts.flat().sort((a, b) => Number(b.warn) - Number(a.warn));
}

async function openTasks(clinicId: number, patientId: number): Promise<OpenWork[]> {
    const rows = await db()
        .selectFrom(patientTasks(clinicId, patientId).as('t'))
        .select(['t.id', 't.title', 't.due_at', 't.late_at'])
        .where('t.status', '=', 'open')
        .orderBy('t.due_at')
        .limit(20)
        .execute();
    return rows.map((t) => ({ key: `task:${t.id}`, kind: 'task', title: t.title, detail: t.late_at ? 'دیرشده' : null, warn: !!t.late_at, link: { route: 'tasks.show', id: t.id } }));
}

/**
 * The stage each running treatment of the patient waits at, in its process version's words. A stage with its own
 * open task is already in the list as that task, so it is left out for a viewer who sees tasks (decisions/0267).
 */
async function openStages(clinicId: number, patientId: number, tasksShown: boolean): Promise<OpenWork[]> {
    const rows = await db()
        .selectFrom('stage_instances as si')
        .innerJoin('process_instances as pi', 'pi.id', 'si.instance_id')
        .leftJoin('patient_treatments as t', 't.id', 'pi.treatment_id')
        .leftJoin('services as s', 's.id', 't.service_id')
        .select(['si.id', 'si.stage_key', 'si.due_at', 'pi.process_version_id', 's.name as service'])
        .where('si.clinic_id', '=', clinicId)
        .where('pi.patient_id', '=', patientId)
        .where('si.status', '=', 'active')
        .where('pi.status', '=', 'active')
        .$if(tasksShown, (q) => q.where(({ not, exists, selectFrom }) => not(exists(selectFrom('tasks as tk').select('tk.id').where('tk.clinic_id', '=', clinicId).where('tk.status', '=', 'open').whereRef('tk.stage_instance_id', '=', 'si.id').where('tk.source_ref', 'like', 'stage:%').where('tk.source_ref', 'not like', 'stage:%:%')))))
        .execute();
    const now = new Date();
    return Promise.all(
        rows.map(async (r) => {
            const stage = stageByKey(await versionGraph(r.process_version_id), r.stage_key);
            const late = !!r.due_at && r.due_at < now;
            return { key: `stage:${r.id}`, kind: 'stage' as const, title: stage?.label ?? r.stage_key, detail: [r.service, late ? 'از مهلت گذشته' : null].filter(Boolean).join(' · ') || null, warn: late, link: null };
        }),
    );
}

async function waitingExtras(clinicId: number, patientId: number): Promise<OpenWork[]> {
    const extras = await pendingExtraCharges(clinicId, patientId);
    return extras.length ? [{ key: 'extras', kind: 'extra', title: `${fa(extras.length)} هزینهٔ جانبی در انتظار تأیید`, detail: null, warn: false, link: null }] : [];
}

/** Offers that wait for a discount approval, or for the patient's level (still valid). */
async function waitingOffers(clinicId: number, patientId: number): Promise<OpenWork[]> {
    const rows = await db()
        .selectFrom('treatment_offers as o')
        .innerJoin('services as s', 's.id', 'o.service_id')
        .select(['o.id', 'o.status', 's.name as service'])
        .where('o.clinic_id', '=', clinicId)
        .where('o.patient_id', '=', patientId)
        .where('o.status', 'in', ['open', 'awaiting_approval'])
        .where('o.valid_until', '>=', localDate())
        .execute();
    return rows.map((o) => ({ key: `offer:${o.id}`, kind: 'offer', title: `پیشنهاد ${o.service}`, detail: o.status === 'awaiting_approval' ? 'منتظر تأیید تخفیف' : 'منتظر تصمیم بیمار و شروع درمان', warn: false, link: null }));
}

/** Pages sent for an SMS signature and not yet signed. */
async function unsignedPages(clinicId: number, patientId: number): Promise<OpenWork[]> {
    const rows = await db().selectFrom('signature_requests').select(['id', 'template', 'signer_name']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('status', 'in', ['sent', 'signing']).execute();
    return rows.map((r) => ({ key: `signature:${r.id}`, kind: 'signature', title: `امضای ${r.signer_name} در انتظار`, detail: null, warn: false, link: null }));
}
