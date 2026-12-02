/**
 * «بیعانهٔ مشاوره» (decisions/0308, owner's decision 2026-11-10): money taken when a consultation is booked, as the
 * clinic's policy `consult.deposit` says (off, optional, required for the desk's bookings). The booking form shows
 * the consultation's fee and asks «دریافت اکنون / لینک پرداخت / بدون بیعانه».
 *
 * Rules it guarantees:
 * - a deposit is a payment on the appointment, so it is a credit until the visit is done; the fee itself is owed
 *   only then (ledger.ts `chargeVisit`), whatever was paid before; a cancelled visit's deposit goes to finance as a
 *   refund or credit (gate.ts `onPatientCancel`), a missed one stays as the clinic's «تشویق و جریمه» rules decide;
 * - the amount is the policy's percent of the fee quoted for this patient (a treatment's own fee, consultation.ts),
 *   rounded to whole tomans;
 * - «لینک پرداخت» is a signed link to /d/<token> on the clinic's own address: it names one appointment and nothing
 *   about the patient, pays only what is still due of the deposit, and only while the visit is upcoming.
 * Never: take money online without the clinic's gateway, block a booking for an unpaid link, or charge the fee.
 */
import { db } from '../../db/index.js';
import { config } from '../../config.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { linkSignatureValid, signLink } from '../../lib/crypto.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { consultQuote } from '../crm/consultation.js';
import type { AuthUser } from '../identity/users.js';
import { visitTimeLabel, recipientOf } from '../messaging/visitText.js';
import { policy } from '../policies/policies.js';
import { UPCOMING, type Status } from '../scheduling/types.js';
import { balance } from './gate.js';
import { clinicPaymentMethods, openGatewayPayment } from './payments.js';
import { recordPayment } from './receive.js';

/** What the desk chose: take it at the desk now, send the patient a payment link, or none. */
export type DepositChoice = 'now' | 'link' | 'none';

/** The deposit a consultation booking may take. */
export interface DepositOffer {
    mode: 'off' | 'optional' | 'required';
    /** Rials. */
    amount: number;
    /** Whether the clinic can take it online (its gateway), so «لینک پرداخت» works. */
    link: boolean;
}

const toman = (rial: number) => `${Math.round(rial / 10).toLocaleString('fa-IR')} تومان`;

/** The policy's percent of a fee, in whole tomans (rials ending in 0). */
export const depositAmount = (fee: number, percent: number): number => Math.round((fee * percent) / 1000) * 10;

/** The deposit offered for a consultation of this fee: off when it is no consultation or costs nothing. No side effects. */
export async function depositOffer(clinicId: number, quote: { consultation: boolean; fee: number }): Promise<DepositOffer> {
    const rule = await policy(clinicId, 'consult.deposit');
    const amount = depositAmount(quote.fee, rule.percent);
    if (!quote.consultation || amount <= 0 || rule.mode === 'off') return { mode: 'off', amount: 0, link: false };
    return { mode: rule.mode, amount, link: !!(await clinicPaymentMethods(clinicId)).zarinpal };
}

const visitSchema = z.object({ patient_id: z.coerce.number().int().positive(), appointment_type_id: z.coerce.number().int().positive() });
const choiceSchema = z.object({
    deposit: z.enum(['now', 'link', 'none']).nullish().transform((v) => v ?? null),
    deposit_method: z.enum(['cash', 'pos']).nullish().transform((v) => v ?? 'cash'),
});

/** The deposit the desk asked for with a booking, checked before the visit is placed. */
export interface DepositPlan {
    choice: DepositChoice;
    method: 'cash' | 'pos';
    amount: number;
}

/**
 * Check the deposit chosen in the booking form against the clinic's policy, before the booking is placed. Result:
 * null when no deposit applies (no consultation, no fee, policy off). Errors: 422 `deposit` when the policy
 * requires one and none was chosen, «دریافت اکنون» without `payments.record`, or a link without online payment.
 * A form without patient or type gets null: the booking's own checks answer it. No side effects.
 */
export async function depositPlan(user: AuthUser, input: unknown): Promise<DepositPlan | null> {
    const visit = visitSchema.safeParse(input);
    if (!visit.success) return null;
    const v = parse(choiceSchema, input);
    const clinicId = user.clinic!.clinicId;
    // Most clinics take no deposit: their bookings never read the consultation here.
    if ((await policy(clinicId, 'consult.deposit')).mode === 'off') return null;
    const offer = await depositOffer(clinicId, await consultQuote(db(), clinicId, visit.data.patient_id, visit.data.appointment_type_id));
    if (offer.mode === 'off') return null;
    const choice: DepositChoice = v.deposit ?? 'none';
    if (choice === 'none' && offer.mode === 'required') throw ValidationError.of('deposit', `بیعانهٔ این مشاوره (${toman(offer.amount)}) لازم است؛ «دریافت اکنون» یا «لینک پرداخت» را انتخاب کنید.`);
    if (choice === 'now' && !user.can('payments.record')) throw ValidationError.of('deposit', 'نقش شما اجازهٔ ثبت دریافت ندارد؛ «لینک پرداخت» را انتخاب کنید.');
    if (choice === 'link' && !offer.link) throw ValidationError.of('deposit', 'پرداخت آنلاین برای این مطب فعال نیست.');
    return { choice, method: v.deposit_method, amount: offer.amount };
}

/**
 * Take the deposit of a visit just booked: record it as paid at the desk, or send the payment link. Result: the
 * sentence the desk sees. Side effects: «دریافت اکنون» as receive.ts `recordPayment` (payment, ledger, audit);
 * «لینک پرداخت» a patient notice through the clinic's wallet (when one is connected) and audit `deposit.link`.
 */
export async function takeDeposit(user: AuthUser, appointmentId: number, plan: DepositPlan): Promise<string> {
    if (plan.choice === 'none') return '';
    if (plan.choice === 'now') {
        await recordPayment(user, appointmentId, { amount: plan.amount, method: plan.method, note: 'بیعانهٔ مشاوره' });
        return `بیعانهٔ ${toman(plan.amount)} دریافت شد.`;
    }
    const sent = await sendDepositLink(user.clinic!.clinicId, appointmentId, plan.amount);
    return sent.queued ? 'لینک پرداخت بیعانه برای بیمار فرستاده شد.' : `کیف پول پیام‌رسانی وصل نیست؛ این لینک را برای بیمار بفرستید: ${sent.link}`;
}

/** The signed token of a visit's deposit link: `<appointment id>.<signature>`. */
export function depositToken(appointmentId: number): string {
    return `${appointmentId}.${signLink(`deposit.${appointmentId}`)}`;
}

/** The appointment a deposit token names, or a 404 for a changed or foreign token. */
function appointmentOfToken(token: string): number {
    const [id, tag] = token.split('.');
    if (!/^\d+$/.test(id ?? '') || !tag || !linkSignatureValid(`deposit.${id}`, tag)) throw new HttpError(404);
    return Number(id);
}

/**
 * Queue «بیعانهٔ نوبت مشاوره» with its link, once per visit, through the clinic's wallet (the notices' channel of
 * `notices.events`). Result: the link and whether a message was queued (no wallet, notices off or no number: the
 * desk sends it by hand). Side effects: a `patient_notices` row; audit `deposit.link`.
 */
export async function sendDepositLink(clinicId: number, appointmentId: number, amount: number): Promise<{ link: string; queued: boolean }> {
    const link = `${config.appUrl}/d/${depositToken(appointmentId)}`;
    const a = await db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .innerJoin('clinics as c', 'c.id', 'a.clinic_id')
        .select(['a.id', 'a.patient_id', 'a.starts_at', 'p.first_name', 'c.name', 'c.core_account_id'])
        .where('a.id', '=', appointmentId)
        .where('a.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!a) throw new HttpError(404);
    const rule = await policy(clinicId, 'notices.events');
    const queued = rule.mode !== 'off' && !!a.core_account_id && !!(await recipientOf(a.patient_id));
    if (queued) {
        const text = `${a.first_name} عزیز، بیعانهٔ نوبت مشاورهٔ ${visitTimeLabel(a.starts_at)} در ${a.name}: ${toman(amount)}. پرداخت از این لینک: ${link}`;
        await db().insertInto('patient_notices').ignore().values({ clinic_id: clinicId, patient_id: a.patient_id, appointment_id: a.id, kind: 'consult_deposit', notice_key: `consult_deposit-${a.id}`, channel: rule.mode, text }).execute();
    }
    await audit('deposit.link', { type: 'appointment', id: appointmentId }, { amount, queued });
    return { link, queued };
}

/** What is still due of a visit's deposit (rials): the policy's share of its fee less what was paid or sent for review. */
async function depositDue(clinicId: number, appointmentId: number): Promise<number> {
    const [b, rule] = await Promise.all([balance(db(), appointmentId), policy(clinicId, 'consult.deposit')]);
    return Math.max(depositAmount(b.fee, rule.percent) - b.paid - b.submitted, 0);
}

/**
 * The page a deposit link opens (/d/<token>): the clinic, the visit and what is still due, and whether it can be
 * paid now (an upcoming visit, something due, the clinic's gateway on). Errors: 404 for a bad token. No side effects.
 */
export async function depositView(token: string) {
    const id = appointmentOfToken(token);
    const a = await db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .innerJoin('clinics as c', 'c.id', 'a.clinic_id')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .select(['a.id', 'a.clinic_id', 'a.status', 'a.starts_at', 'p.first_name', 'c.name as clinic', 'c.phone', 't.name as type'])
        .where('a.id', '=', id)
        .executeTakeFirst();
    if (!a) throw new HttpError(404);
    const due = await depositDue(a.clinic_id, a.id);
    const upcoming = UPCOMING.includes(a.status as Status) && a.starts_at > new Date();
    const online = !!(await clinicPaymentMethods(a.clinic_id)).zarinpal;
    return { clinic: { name: a.clinic, phone: a.phone }, visit: { first_name: a.first_name, type: a.type, when: visitTimeLabel(a.starts_at) }, due, payable: upcoming && due > 0 && online, upcoming };
}

/**
 * «پرداخت بیعانه» on the deposit page: open the gateway for what is still due. Result: the gateway's address.
 * Errors: 404 bad token; 422 `payment` when nothing can be paid (visit gone, nothing due, gateway off) or the gateway
 * does not answer. Side effects: a pending payment on the appointment (payments.ts), audit `payment.started`.
 */
export async function startDepositPayment(token: string, callbackUrl: string): Promise<string> {
    const view = await depositView(token);
    if (!view.payable) throw ValidationError.of('payment', 'این بیعانه اکنون پرداختنی نیست؛ با مطب تماس بگیرید.');
    const id = appointmentOfToken(token);
    const a = await db().selectFrom('appointments as a').innerJoin('clinics as c', 'c.id', 'a.clinic_id').select(['a.clinic_id', 'a.patient_id', 'c.zarinpal_merchant']).where('a.id', '=', id).executeTakeFirstOrThrow();
    const { id: paymentId, url } = await openGatewayPayment(
        { clinic_id: a.clinic_id, patient_id: a.patient_id, appointment_id: id, amount: view.due, payer_mobile: (await recipientOf(a.patient_id)) ?? '', return_url: `${config.appUrl}/d/${token}` },
        { merchant: a.zarinpal_merchant ?? '', description: `بیعانهٔ مشاوره، ${view.visit.when}، ${view.clinic.name}`, callbackUrl },
    );
    await audit('payment.started', { type: 'appointment', id }, { payment: paymentId, amount: view.due, deposit: true });
    return url;
}
