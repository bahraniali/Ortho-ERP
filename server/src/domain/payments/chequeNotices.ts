/**
 * Cheque due-date notices (decisions/0330, step 4 of «مدیریت چک»): the worker tells a patient a few days before the
 * day of a cheque they gave (and finance, to take it to the bank), and finance and the owner before the day of a
 * cheque the clinic wrote (to fund the account).
 *
 * Rules:
 * - only cheques still open: a received one in the safe, at the bank or passed on; an issued one not yet passed;
 * - each cheque once per due date, through the engine's key `cheque:<id>:<event>:<due_on>`, so the worker's
 *   every-minute run never repeats it and an extended cheque is told again for its new date;
 * - the number of days is the clinic's rule (`cheque.due`, `cheque.issued_due`); a cheque found inside the window late
 *   (the worker was down) is still told until its day.
 * Never: name anything but the patient's first name, the amount, the bank and the day; change a cheque.
 */
import { db } from '../../db/index.js';
import { addDays, jalaliLabel, localDate, type IsoDate } from '../../lib/time.js';
import { notificationRule, notify } from '../notifications/notify.js';

const toman = (rial: number) => `${Math.round(rial / 10).toLocaleString('fa-IR')} تومان`;

/** Received cheques of a clinic still open and due between two days. */
async function receivedDue(clinicId: number, from: IsoDate, to: IsoDate) {
    return db()
        .selectFrom('cheques as c')
        .innerJoin('patients as p', 'p.id', 'c.patient_id')
        .select(['c.id', 'c.amount', 'c.bank', 'c.due_on', 'c.patient_id', 'p.first_name', 'p.last_name'])
        .where('c.clinic_id', '=', clinicId)
        .where('c.direction', '=', 'in')
        .where('c.status', 'in', ['in_hand', 'deposited', 'transferred'])
        .where('c.due_on', '>=', from)
        .where('c.due_on', '<=', to)
        .execute();
}

/** The clinic's own cheques not yet passed and due between two days. */
async function issuedDue(clinicId: number, from: IsoDate, to: IsoDate) {
    return db()
        .selectFrom('cheques')
        .select(['id', 'amount', 'due_on', 'payee_name', 'drawer'])
        .where('clinic_id', '=', clinicId)
        .where('direction', '=', 'out')
        .where('status', '=', 'issued')
        .where('due_on', '>=', from)
        .where('due_on', '<=', to)
        .execute();
}

/**
 * The worker's step for every active clinic. Result: how many notification rows were written. Side effects:
 * notifications (queued messages are sent by delivery.ts).
 */
export async function notifyCheques(now = new Date()): Promise<number> {
    const today = localDate(now);
    const clinics = await db().selectFrom('clinics').select('id').where('is_active', '=', 1).execute();
    let made = 0;
    for (const { id } of clinics) {
        const [received, issued] = await Promise.all([notificationRule(id, 'cheque.due'), notificationRule(id, 'cheque.issued_due')]);
        if (received.enabled) {
            for (const c of await receivedDue(id, today, addDays(today, received.param ?? 0))) {
                const words = { first_name: c.first_name, name: `${c.first_name} ${c.last_name}`.trim(), amount: toman(Number(c.amount)), bank: c.bank, due: jalaliLabel(c.due_on) };
                made += await notify({ clinicId: id, event: 'cheque.due', words, patientId: c.patient_id!, url: `/cheques?patient=${c.patient_id}`, key: `cheque:${c.id}:due:${c.due_on}` });
            }
        }
        if (issued.enabled) {
            for (const c of await issuedDue(id, today, addDays(today, issued.param ?? 0))) {
                const words = { payee: c.payee_name ?? '—', amount: toman(Number(c.amount)), account: c.drawer ?? 'حساب مطب', due: jalaliLabel(c.due_on) };
                made += await notify({ clinicId: id, event: 'cheque.issued_due', words, url: '/cheques/issued', key: `cheque:${c.id}:issued_due:${c.due_on}` });
            }
        }
    }
    return made;
}
