/**
 * The doctor's lab work in the clinic (owner's scenario S6, decisions/0021): what can be ordered,
 * the treatment plans ORTHO Lab published for the doctor's decision, and the lab's invoices and
 * payments, payable from here. Everything goes through the lab's `/lab` API (docs/lab-api.md).
 *
 * Guarantees: amounts arrive in the lab's tomans and leave here in rials (×10), like every amount in
 * this app; only a clinician or the owner decides on a plan or pays (`assertMayOrder`); a decision is
 * sent with an idempotency key so a double tap is one decision.
 * Never: keep the lab's invoices or plans here (the lab is the record), or audit the doctor's text.
 */
import { config } from '../../config.js';
import { HttpError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { route } from '../../http/routeTable.js';
import { labActorFor } from '../app/actor.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { lab } from './client.js';
import { assertMayOrder, ownOrder, refresh, viaLab } from './orders.js';

/** The lab's tomans in this app's rials. */
const rials = (toman: number | null | undefined): number | null => (toman === null || toman === undefined ? null : Math.round(Number(toman)) * 10);

export interface LabService { code: string; name: string; category: string; summary: string | null }

/** Services the doctor can order; empty when the lab cannot be reached (the order form then offers the aligner). */
export async function labServices(user: AuthUser): Promise<LabService[]> {
    try {
        return (await lab(await labActorFor(user)).get<{ services: LabService[] }>('/lab/services')).services;
    } catch {
        return [];
    }
}

export interface AwaitingPlan { proposal_id: number; version_no: number; case_id: number; code: string | null; clinic_patient_id: number | null; patient_name: string; price_rials: number | null; published_at: string | null }

/** Plans waiting for the doctor's decision, oldest first; empty for staff who cannot decide or when the lab is down. */
export async function awaitingPlans(user: AuthUser): Promise<AwaitingPlan[]> {
    const m = user.clinic;
    if (!m || !(m.isClinician || m.role === 'owner')) return [];
    try {
        const r = await lab(await labActorFor(user)).get<{ plans: Array<Omit<AwaitingPlan, 'price_rials'> & { price: number | null }> }>('/lab/plans/awaiting');
        return r.plans.map(({ price, ...p }) => ({ ...p, price_rials: rials(price) }));
    } catch {
        return [];
    }
}

interface LabPlan { id: number; version_no: number; status: string; treatment_summary: string | null; limitations: string | null; duration_weeks: number | null; upper_stages: number | null; lower_stages: number | null; animation_url: string | null; price: number | null; installments: Array<{ label?: string; amount?: number; due?: string; due_date?: string }>; doctor_note: string | null; published_at: string | null; decided_at: string | null }

function presentPlans(r: { awaiting: boolean; plans: LabPlan[] }) {
    return {
        awaiting: r.awaiting,
        plans: r.plans.map(({ price, installments, ...p }) => ({ ...p, price_rials: rials(price), installments: (installments ?? []).map((i) => ({ label: i.label ?? '', amount_rials: rials(i.amount), due: i.due_date ?? i.due ?? null })) })),
    };
}

/** The plans of one of this clinic's orders, newest first. Errors: 404 for an order not in the lab, 503 when the lab is down. */
export async function orderPlans(user: AuthUser, orderId: number) {
    const o = await ownOrder(user, orderId);
    const r = await viaLab(async () => lab(await labActorFor(user)).get<{ awaiting: boolean; plans: LabPlan[] }>(`/lab/cases/${o.lab_case_id}/plans`));
    return presentPlans(r);
}

const decisionSchema = z.object({
    decision: z.enum(['approve', 'question', 'revision', 'reject']),
    body: z.string().trim().max(4000).nullable().optional(),
    key: z.string().trim().min(8).max(64),
});

/**
 * The doctor's decision on a plan. A reason is needed unless approving (the lab says so too).
 * Approving moves the lab case on: to payment, or straight to production with an invoice.
 * Side effects: audit `lab.plan_decided` (decision only), the order's state refreshed from the lab.
 */
export async function decidePlan(user: AuthUser, orderId: number, planId: number, input: unknown) {
    assertMayOrder(user);
    const v = parse(decisionSchema, input);
    if (v.decision !== 'approve' && !v.body) throw new HttpError(422, 'توضیح خود را بنویسید.');
    const o = await ownOrder(user, orderId);
    const r = await viaLab(async () =>
        lab(await labActorFor(user)).post<{ awaiting: boolean; plans: LabPlan[] }>(`/lab/cases/${o.lab_case_id}/plans/${planId}/decision`, { decision: v.decision, body: v.body || null, idempotency_key: v.key }),
    );
    await audit('lab.plan_decided', { type: 'patient', id: o.patient_id }, { order: o.id, plan: planId, decision: v.decision });
    await refresh(user, o.id).catch(() => undefined);
    return presentPlans(r);
}

interface LabInvoice { id: number; number: string | null; title: string | null; status: string; total: number; paid: number; due: number; case_id: number | null; case_code: string | null; clinic_patient_id: number | null; issued_at: string | null; installments: Array<{ id?: number; seq: number; label: string; amount: number; paid: number; due_date: string; blocking: boolean; overdue: boolean }> }
interface LabPayment { id: number; amount: number; method: string; status: string; reference: string | null; paid_on?: string | null; created_at: string | null; confirmed_at?: string | null }

/**
 * The doctor's lab invoices (one patient's with `patientId`) and, for the whole practice, their
 * payments and unused credit, in rials. Errors: 503 when the lab is down.
 */
export async function labFinance(user: AuthUser, patientId: number | null = null) {
    assertMayOrder(user);
    const q = patientId ? `?clinic_patient_id=${patientId}` : '';
    const r = await viaLab(async () => lab(await labActorFor(user)).get<{ invoices: LabInvoice[]; payments: LabPayment[]; credit: number | null }>(`/lab/finance${q}`));
    return {
        invoices: r.invoices.map((i) => ({
            id: i.id,
            number: i.number,
            title: i.title,
            status: i.status,
            total_rials: rials(i.total)!,
            paid_rials: rials(i.paid)!,
            due_rials: rials(i.due)!,
            case_code: i.case_code,
            patient_id: i.clinic_patient_id,
            issued_at: i.issued_at,
            installments: (i.installments ?? []).map((n) => ({ id: n.id ?? null, label: n.label, amount_rials: rials(n.amount)!, paid_rials: rials(n.paid)!, due_date: n.due_date, blocking: n.blocking, overdue: n.overdue })),
        })),
        payments: r.payments.map((p) => ({ id: p.id, amount_rials: rials(p.amount)!, method: p.method, status: p.status, reference: p.reference, created_at: p.created_at })),
        credit_rials: rials(r.credit),
    };
}

/**
 * Start paying what is due on one lab invoice. Result: the gateway URL, or the lab's card-transfer
 * details when its online payment is off. The gateway returns the doctor to `lab.finance.return`.
 * Errors: 404 another doctor's invoice, 422 nothing left, 503 lab down.
 */
export async function payLabInvoice(user: AuthUser, invoiceId: number): Promise<{ url: string | null; card: Record<string, unknown> | null; amount_rials: number }> {
    assertMayOrder(user);
    const callback = config.appUrl + route('lab.finance.return');
    const r = await viaLab(async () => lab(await labActorFor(user)).post<{ amount: number; payment_url: string | null; card_transfer?: Record<string, unknown> }>(`/lab/invoices/${invoiceId}/pay`, { callback_url: callback }));
    await audit('lab.invoice_pay_started', null, { invoice: invoiceId, online: !!r.payment_url });
    return { url: r.payment_url, card: r.card_transfer ?? null, amount_rials: rials(r.amount)! };
}
