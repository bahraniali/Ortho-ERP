/**
 * Installment notifications (phase 8.2, decisions/0102): the worker tells the patient (and whoever the
 * clinic's rule names) a few days before an unpaid installment's day, and once after it.
 *
 * Rules:
 * - only active plans and installments with money left; each installment once per event, through the
 *   engine's key `installment:<id>`, so the worker's every-minute run never repeats it;
 * - the number of days is the clinic's rule (`installment.due` before, `installment.overdue` after);
 *   an installment found late (the worker was down) is still told, up to WINDOW_DAYS late;
 * - they are queued at any hour; the clinic's quiet hours hold the messages back (delivery.ts,
 *   decisions/0103).
 * Never: name anything but the first name, the plan's title and the amount; change a plan.
 */
import { db } from '../../db/index.js';
import { addDays, jalaliLabel, localDate, type IsoDate } from '../../lib/time.js';
import { notificationRule, notify } from '../notifications/notify.js';
import { installmentsCovered } from './plans.js';

/** How long after its moment an installment is still told about. */
const WINDOW_DAYS = 14;

const fa = (n: number) => n.toLocaleString('fa-IR');
const toman = (rial: number) => `${fa(Math.round(rial / 10))} تومان`;

/** Unpaid installments of a clinic's active plans due between two days, with what is left. */
async function unpaid(clinicId: number, from: IsoDate, to: IsoDate) {
    const rows = await db()
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .innerJoin('patients as pt', 'pt.id', 'p.patient_id')
        .leftJoin(installmentsCovered(), (j) => j.onRef('pay.installment_id', '=', 'i.id'))
        .select(['i.id', 'i.seq', 'i.due_on', 'i.amount', 'pay.paid', 'p.title', 'p.patient_id', 'pt.first_name', 'pt.last_name'])
        .where('i.clinic_id', '=', clinicId)
        .where('p.status', '=', 'active')
        .where('i.due_on', '>=', from)
        .where('i.due_on', '<=', to)
        .execute();
    return rows.map((r) => ({ ...r, left: r.amount - Number(r.paid ?? 0) })).filter((r) => r.left > 0);
}

/**
 * The worker's step for every active clinic. Result: how many notification rows were written.
 * Side effects: notifications (queued messages are sent by delivery.ts).
 */
export async function notifyInstallments(now = new Date()): Promise<number> {
    const today = localDate(now);
    const clinics = await db().selectFrom('clinics').select('id').where('is_active', '=', 1).execute();
    let made = 0;
    for (const { id } of clinics) {
        const [due, overdue] = await Promise.all([notificationRule(id, 'installment.due'), notificationRule(id, 'installment.overdue')]);
        const sets: Array<{ event: 'installment.due' | 'installment.overdue'; from: IsoDate; to: IsoDate }> = [];
        if (due.enabled) sets.push({ event: 'installment.due', from: today, to: addDays(today, due.param ?? 0) });
        if (overdue.enabled) sets.push({ event: 'installment.overdue', from: addDays(today, -(overdue.param ?? 1) - WINDOW_DAYS), to: addDays(today, -(overdue.param ?? 1)) });
        for (const s of sets) {
            for (const r of await unpaid(id, s.from, s.to)) {
                const words = { first_name: r.first_name, name: `${r.first_name} ${r.last_name}`.trim(), seq: fa(r.seq), plan: r.title, due: jalaliLabel(r.due_on), amount: toman(r.left) };
                made += await notify({ clinicId: id, event: s.event, words, patientId: r.patient_id, url: `/patients/${r.patient_id}`, key: `installment:${r.id}` });
            }
        }
    }
    return made;
}
