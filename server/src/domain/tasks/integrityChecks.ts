/**
 * The reconciliation (decisions/0265): read-only checks that the modules agree with each other. The two that are
 * the clinic's work (a stopped treatment's plan, a won lead with no treatment) run with the data checks
 * (fromData.ts) as tasks for the person whose work it is; the ones about the software's own bookkeeping are
 * listed for the manager on «سلامت داده» (system/dataHealth.ts, decisions/0300; three more of decisions/0303: a
 * visit left at «حاضر در مطب», a plan row doubled by a single start, a lead «نوبت گرفت» with no visit). A finding goes away, and its
 * task closes by itself, once the records agree again.
 *
 * Rules: every check only reads; it names a patient and a stable key per finding (the plan's, the treatment's,
 * the task's id) so a finding is one task, ever.
 * Never: fix anything itself (cancel a plan, close a task, start a process): a person decides, because each
 * finding can have a reason the code does not know.
 */
import { db } from '../../db/index.js';
import { jalaliLabel, localDate, type IsoDate } from '../../lib/time.js';
import { UPCOMING } from '../scheduling/types.js';
import { sameTeeth, storedTeeth } from '../treatments/planRows.js';
import type { Wanted } from './fromData.js';

const name = (r: { first_name: string; last_name: string }) => `${r.first_name} ${r.last_name}`.trim();

/**
 * A plan still running (active or waiting for its contract) for a treatment that was stopped: finance decides to
 * cancel it, forgive the rest or keep collecting (owner's decision 2026-11-08: a task for finance, no automatic
 * cancellation).
 */
export async function plansOfStoppedTreatments(clinicId: number, today: IsoDate, _days: number | null = null, onlyTreatmentId: number | null = null): Promise<Wanted[]> {
    const rows = await db()
        .selectFrom('payment_plans as pl')
        .innerJoin('patient_treatments as t', 't.id', 'pl.treatment_id')
        .innerJoin('patients as p', 'p.id', 'pl.patient_id')
        .select(['pl.id', 'pl.title', 'pl.patient_id', 'p.first_name', 'p.last_name'])
        .where('pl.clinic_id', '=', clinicId)
        .where('pl.status', 'in', ['active', 'awaiting_contract'])
        .where('t.status', '=', 'stopped')
        .$if(onlyTreatmentId !== null, (q) => q.where('t.id', '=', onlyTreatmentId!))
        .execute();
    return rows.map((r) => ({
        key: String(r.id),
        title: `برنامهٔ اقساط درمان متوقف‌شدهٔ ${name(r)}`,
        body: `درمان متوقف شده ولی برنامهٔ «${r.title}» هنوز فعال است. لغو، بخشودن باقی‌مانده یا ادامهٔ دریافت را تصمیم بگیرید.`,
        category: 'collection',
        patientId: r.patient_id,
        link: `/patients/${r.patient_id}`,
        dueOn: today,
    }));
}

/** An active plan whose total never reached the ledger (`plan:<id>`): the patient's balance is too low. */
export async function plansWithoutCharge(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const rows = await db()
        .selectFrom('payment_plans as pl')
        .innerJoin('patients as p', 'p.id', 'pl.patient_id')
        .select(['pl.id', 'pl.title', 'pl.patient_id', 'p.first_name', 'p.last_name'])
        .where('pl.clinic_id', '=', clinicId)
        .where('pl.status', '=', 'active')
        .where((eb) => eb.not(eb.exists(eb.selectFrom('patient_ledger as l').select('l.id').whereRef('l.plan_id', '=', 'pl.id').where('l.kind', '=', 'charge'))))
        .execute();
    return rows.map((r) => ({
        key: String(r.id),
        title: `${name(r)}: «${r.title}»`,
        body: `برنامهٔ «${r.title}» فعال است ولی مبلغش در دفتر بیمار ثبت نشده؛ مانده کمتر از واقع نشان داده می‌شود.`,
        category: 'collection',
        patientId: r.patient_id,
        link: `/patients/${r.patient_id}`,
        dueOn: today,
    }));
}

/** An active treatment with no running process: nobody is told its next step. */
export async function treatmentsWithoutProcess(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .innerJoin('patients as p', 'p.id', 't.patient_id')
        .select(['t.id', 't.patient_id', 's.name', 'p.first_name', 'p.last_name'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.status', '=', 'active')
        .where((eb) => eb.not(eb.exists(eb.selectFrom('process_instances as i').select('i.id').whereRef('i.treatment_id', '=', 't.id').where('i.status', '=', 'active'))))
        .execute();
    return rows.map((r) => ({
        key: String(r.id),
        title: `${name(r)}: «${r.name}»`,
        body: 'درمان فعال است ولی فرایندش تمام یا لغو شده؛ درمان را تمام یا متوقف کنید، یا فرایند تازه‌ای شروع کنید.',
        category: 'records',
        patientId: r.patient_id,
        link: `/patients/${r.patient_id}`,
        dueOn: today,
    }));
}

/** An open process task whose stage visit is over: work nobody needs (from before decisions/0260, or a missed close). */
export async function tasksOfFinishedStages(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const rows = await db()
        .selectFrom('tasks as k')
        .innerJoin('stage_instances as si', 'si.id', 'k.stage_instance_id')
        .innerJoin('process_instances as i', 'i.id', 'si.instance_id')
        .select(['k.id', 'k.title', 'k.patient_id'])
        .where('k.clinic_id', '=', clinicId)
        .where('k.status', '=', 'open')
        .where('k.source', '=', 'process')
        .where('i.status', '=', 'cancelled')
        .execute();
    return rows.map((r) => ({
        key: String(r.id),
        title: `«${r.title}»`,
        body: 'فرایند این تسک لغو شده است. اگر کاری نمانده، تسک را ببندید.',
        category: 'records',
        patientId: r.patient_id,
        link: `/tasks/${r.id}`,
        dueOn: today,
    }));
}

/** A lead marked «شروع درمان» whose patient has no treatment: the funnel counts a start that did not happen. */
export async function wonLeadsWithoutTreatment(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const rows = await db()
        .selectFrom('leads as l')
        .select(['l.id', 'l.name', 'l.patient_id'])
        .where('l.clinic_id', '=', clinicId)
        .where('l.status', '=', 'won')
        .where((eb) => eb.or([eb('l.patient_id', 'is', null), eb.not(eb.exists(eb.selectFrom('patient_treatments as t').select('t.id').whereRef('t.patient_id', '=', 'l.patient_id')))]))
        .execute();
    return rows.map((r) => ({
        key: String(r.id),
        title: `متقاضی «${r.name}» شروع درمان خورده ولی درمانی ندارد`,
        body: 'وضعیت متقاضی را درست کنید یا درمان بیمار را ثبت کنید.',
        category: 'call',
        patientId: r.patient_id,
        link: `/leads/${r.id}`,
        dueOn: today,
    }));
}

/**
 * A visit left at «حاضر در مطب» after its day: nobody pressed «انجام شد» and no signature closed it, so its fee was
 * never charged and its lead never became «مشاوره شد» (owner's review 2026-11-10, decisions/0303). The desk closes
 * it on the calendar («انجام شد» charges the fee) or cancels it.
 */
export async function visitsLeftCheckedIn(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const rows = await db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .select(['a.id', 'a.day', 'a.patient_id', 't.name as type', 'p.first_name', 'p.last_name'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.status', '=', 'checked_in')
        .where('a.day', '<', today)
        .orderBy('a.day')
        .execute();
    return rows.map((r) => {
        const day = typeof r.day === 'string' ? (r.day as IsoDate) : localDate(r.day);
        return {
            key: String(r.id),
            title: `${name(r)}: «${r.type}» ${jalaliLabel(day)}`,
            body: 'ویزیت در «حاضر در مطب» مانده؛ در تقویم «انجام شد» یا لغو را بزنید.',
            category: 'records',
            patientId: r.patient_id,
            link: `/calendar?day=${day}`,
            dueOn: today,
        };
    });
}

/**
 * A treatment plan's row not started yet for a treatment the patient already started alone on the same teeth:
 * before decisions/0303 «درمان جدید» added a second row instead of taking the planned one, so the plan's total
 * counts it twice and «شروع طرح» would start it again. Never removed by itself (the row may be a second, real
 * treatment): the manager removes it on the plan page and saves, which is the confirmation.
 */
export async function duplicatePlanRows(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const rows = await db()
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('treatment_plan_rows as s', (j) => j.onRef('s.bundle_id', '=', 'r.bundle_id').onRef('s.service_id', '=', 'r.service_id'))
        .innerJoin('treatment_bundles as b', 'b.id', 'r.bundle_id')
        .innerJoin('patients as p', 'p.id', 'b.patient_id')
        .innerJoin('services as v', 'v.id', 'r.service_id')
        .select(['r.id', 'r.teeth', 's.teeth as started_teeth', 'b.patient_id', 'v.name as service', 'p.first_name', 'p.last_name'])
        .where('r.clinic_id', '=', clinicId)
        .where('b.status', '=', 'open')
        .where('r.treatment_id', 'is', null)
        .where('r.state', 'in', ['proposed', 'accepted'])
        .where('s.treatment_id', 'is not', null)
        .where('s.origin', '=', 'single')
        .execute();
    const found = rows.filter((r) => sameTeeth(storedTeeth(r.teeth), storedTeeth(r.started_teeth)));
    return [...new Map(found.map((r) => [r.id, r])).values()].map((r) => ({
        key: String(r.id),
        title: `${name(r)}: «${r.service}» دو بار در طرح درمان`,
        body: 'این درمان جدا شروع شده و ردیف شروع‌نشده‌اش هنوز در طرح است؛ اگر درمان دومی نیست، ردیف را از طرح بردارید.',
        category: 'records',
        patientId: r.patient_id,
        link: `/patients/${r.patient_id}/plan`,
        dueOn: today,
    }));
}

/**
 * A lead at «نوبت گرفت» with no consultation visit on the calendar: set by hand or by a call's result before
 * decisions/0303, so the funnel counts a booking that may not exist. Never moved back by itself (some have a visit
 * booked on Ortho.ir that is only a blocked time): reception books the visit from the lead page or moves it back.
 */
export async function bookedLeadsWithoutVisit(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const rows = await db()
        .selectFrom('leads as l')
        .select(['l.id', 'l.name', 'l.patient_id'])
        .where('l.clinic_id', '=', clinicId)
        .where('l.status', '=', 'booked')
        .where((eb) => eb.not(eb.exists(eb.selectFrom('appointments as a').select('a.id').whereRef('a.lead_id', '=', 'l.id').where('a.status', 'in', [...UPCOMING, 'checked_in']))))
        .execute();
    return rows.map((r) => ({
        key: String(r.id),
        title: `متقاضی «${r.name}»`,
        body: '«نوبت گرفت» است ولی نوبت مشاوره‌ای در تقویم ندارد؛ نوبت را ثبت کنید یا مرحله را برگردانید.',
        category: 'call',
        patientId: r.patient_id,
        link: `/leads/${r.id}`,
        dueOn: today,
    }));
}
