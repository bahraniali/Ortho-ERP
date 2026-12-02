/**
 * The worker's watch for notifications nothing else announces (phase 8.4, decisions/0104): letters
 * still unanswered after the clinic's days, stock whose order-by day has come, and patients who
 * dropped out of the schedule (patients/followUp.ts, decisions/0107), and retainer checks coming up
 * (clinical/retention.ts, decisions/0108), surveys after visits (crm/surveys.ts, decisions/0112); and, on the
 * same tick, the follow-up tasks of leads whose day has come (crm/leadFollow.ts, decisions/0300) and the lost
 * patients' call tasks, which replaced their notifications.
 *
 * Rules:
 * - each thing is told once: an unanswered letter once (`letter:<id>`), a reorder once per item and
 *   the day it runs low (`stock:<item>:<day>`), so a new shortage later is told again;
 * - a letter is unanswered by the same test as the completion engine's gap (sent, waits for a reply,
 *   none yet), with the rule's days instead of the gap's;
 * - stock comes from «فهرست خرید» (inventory/shopping.ts): order-by day today or earlier, not on a
 *   draft invoice yet.
 * Never: change a letter, an item or an invoice.
 */
import { db } from '../../db/index.js';
import { addDays, jalaliLabel, localDate, zonedInstant } from '../../lib/time.js';
import { shoppingList } from '../inventory/shopping.js';
import { notifyBehind } from '../patients/followUp.js';
import { remindRetention } from '../clinical/retention.js';
import { runLeadFollowUps } from '../crm/leads.js';
import { sendSurveys } from '../crm/surveys.js';
import { notificationRule, notify } from './notify.js';

const fa = (n: number) => n.toLocaleString('fa-IR');

/** Letters waiting for a reply longer than the rule's days, to the doctor who wrote them. */
async function unansweredLetters(clinicId: number, now: Date): Promise<number> {
    const rule = await notificationRule(clinicId, 'letter.unanswered');
    if (!rule.enabled) return 0;
    const days = rule.param ?? 14;
    const rows = await db()
        .selectFrom('letters as l')
        .innerJoin('patients as p', 'p.id', 'l.patient_id')
        .select(['l.id', 'l.subject', 'l.clinician_id', 'l.recipient_name', 'l.recipient_specialty', 'p.id as patient_id', 'p.first_name', 'p.last_name'])
        .where('l.clinic_id', '=', clinicId)
        .where('l.status', 'in', ['sent', 'opened', 'acknowledged'])
        .where('l.reply_kind', '!=', 'none')
        .where('l.sent_at', '<', zonedInstant(addDays(localDate(now), -days), 0))
        .execute();
    let made = 0;
    for (const r of rows) {
        const words = { name: `${r.first_name} ${r.last_name}`.trim(), subject: r.subject, to: r.recipient_name || r.recipient_specialty || 'گیرنده', days: fa(days) };
        made += await notify({ clinicId, event: 'letter.unanswered', words, doctorStaffId: r.clinician_id, url: `/letters/${r.id}`, key: `letter:${r.id}` });
    }
    return made;
}

/** Items whose order-by day has come and that are on no draft invoice. */
async function reorders(clinicId: number, today: string): Promise<number> {
    const rule = await notificationRule(clinicId, 'stock.reorder');
    if (!rule.enabled) return 0;
    let made = 0;
    for (const group of await shoppingList(clinicId)) {
        for (const l of group.lines) {
            if (l.in_draft || l.order_by > today) continue;
            const words = { item: l.item.name, low_on: jalaliLabel(l.low_on), packs: `${fa(l.packs)} ${l.item.purchase_unit}` };
            made += await notify({ clinicId, event: 'stock.reorder', words, url: '/inventory/shopping', key: `stock:${l.item.id}:${l.low_on}` });
        }
    }
    return made;
}

/**
 * The worker's step for every active clinic. Result: how many notification rows and tasks were written.
 * Side effects: notifications, tasks.
 */
export async function runNotificationWatch(now = new Date()): Promise<number> {
    const today = localDate(now);
    const clinics = await db().selectFrom('clinics').select('id').where('is_active', '=', 1).execute();
    let made = 0;
    for (const { id } of clinics) made += (await unansweredLetters(id, now)) + (await reorders(id, today)) + (await notifyBehind(id, today)) + (await remindRetention(id, today)) + (await sendSurveys(id, today)) + (await runLeadFollowUps(id, today));
    return made;
}
