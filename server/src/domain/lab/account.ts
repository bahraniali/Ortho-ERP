/**
 * The doctor's account with ORTHO Lab, in the clinic (phase 3, decisions/0034): case packages held
 * and on sale, buying one, paying an invoice by card transfer with a receipt, spending unused credit,
 * delivery addresses, standing preferences and support requests. Live from the lab's `/lab` API
 * (docs/lab-api.md «account»).
 *
 * Guarantees: amounts arrive in the lab's tomans and leave here in rials; money (buying, paying,
 * credit) and the doctor's standing preferences are for a clinician or the owner (`assertMayOrder`,
 * and the lab checks the role again); every money step is audited here without amounts' details
 * beyond the invoice id.
 * Never: confirm a payment (the lab's finance does) or keep the lab's records here.
 */
import { HttpError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import type { AppActor } from '../app/actor.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { lab } from './client.js';
import { assertMayOrder, viaLab } from './orders.js';

const rials = (toman: unknown): number => Math.round(Number(toman ?? 0)) * 10;

type Obj = Record<string, any>;

/** Packages held and on sale, built packages, credit and the lab's card details, in rials. */
export async function labAccount(actor: AppActor) {
    const r = await viaLab(() => lab(actor).get<Obj>('/lab/account'));
    return {
        packages: (r.packages as Obj[]).map((p) => ({ id: p.id, name: p.name, service: p.service, quantity: p.quantity, remaining: p.remaining, status: p.status, expires_on: p.expires_on ?? null, days_left: p.days_left ?? null, invoice_id: p.invoice_id ?? null })),
        on_sale: (r.on_sale as Obj[]).map((p) => ({ id: p.id, name: p.name, service: p.service, quantity: p.quantity, price_rials: rials(p.price), unit_price_rials: rials(p.unit_price), validity_days: p.validity_days, description: p.description ?? null })),
        // The tiered price is the lab's to compute; the invoice it issues carries the real amount.
        custom_on_sale: (r.custom_on_sale as Obj[]).map((c) => ({ service_id: c.service_id, service: c.service, min_quantity: c.min_quantity ?? 1, max_quantity: c.max_quantity ?? 1000, base_price_rials: rials(c.base_price) })),
        credit_rials: rials(r.credit),
        card: r.options?.card ?? null,
        online: !!r.options?.zarinpal,
    };
}

const buySchema = z.union([
    z.object({ package_id: z.number().int().positive(), accept_terms: z.literal(true, { errorMap: () => ({ message: 'شرط سوختن مانده پس از پایان مدت را تأیید کنید.' }) }) }),
    z.object({ service_id: z.number().int().positive(), quantity: z.number().int().min(1).max(1000), months: z.number().int().min(1).max(12), accept_terms: z.literal(true, { errorMap: () => ({ message: 'شرط سوختن مانده پس از پایان مدت را تأیید کنید.' }) }) }),
]);

/** Buy a ready or a built package: the lab issues an invoice, paid like any other. Result: its id. Audit. */
export async function buyPackage(user: AuthUser, actor: AppActor, input: unknown): Promise<number> {
    assertMayOrder(user);
    const v = parse(buySchema, input);
    const r = await viaLab(() => lab(actor).post<{ invoice_id: number }>('/lab/packages/buy', v));
    await audit('lab.package_bought', null, { invoice: r.invoice_id });
    return r.invoice_id;
}

const cardSchema = z.object({
    reference: z.string().trim().min(1, 'کد پیگیری یا شماره مرجع را وارد کنید.').max(80),
    paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاریخ واریز را انتخاب کنید.'),
    note: z.string().trim().max(500).nullable().optional(),
});

const MAX_RECEIPT_BYTES = 15 * 1024 * 1024;

/**
 * Report a card transfer for what is due now on a lab invoice, with the receipt file (image or PDF,
 * checked by the lab). It waits for the lab's finance. Errors: 403 staff who cannot pay, 422.
 */
export async function payByCard(user: AuthUser, actor: AppActor, invoiceId: number, input: unknown, receipt: { name: string; data: Buffer } | null): Promise<void> {
    assertMayOrder(user);
    const v = parse(cardSchema, input);
    if (receipt && receipt.data.length > MAX_RECEIPT_BYTES) throw new HttpError(422, 'حجم رسید باید کمتر از ۱۵ مگابایت باشد.');
    await viaLab(() => lab(actor).post(`/lab/invoices/${invoiceId}/card`, { ...v, note: v.note || null, receipt: receipt?.data.length ? { name: receipt.name, base64: receipt.data.toString('base64') } : null }));
    await audit('lab.invoice_card_reported', null, { invoice: invoiceId });
}

/** Pay one installment from unused credit. Result: what was applied, in rials. */
export async function useCredit(user: AuthUser, actor: AppActor, installmentId: number): Promise<number> {
    assertMayOrder(user);
    const r = await viaLab(() => lab(actor).post<{ applied: number }>(`/lab/installments/${installmentId}/credit`));
    await audit('lab.credit_used', null, { installment: installmentId });
    return rials(r.applied);
}

/** Delivery addresses, the doctor's standing preferences and support topics with past requests. */
export async function labSettings(actor: AppActor) {
    const [a, p, s] = await Promise.all([
        viaLab(() => lab(actor).get<{ addresses: Obj[] }>('/lab/addresses')),
        viaLab(() => lab(actor).get<{ general: { designer_note: string | null; payment: 'cash' | 'installments' | null } }>('/lab/preferences')),
        viaLab(() => lab(actor).get<{ topics: Array<{ key: string; label: string; hours: number }>; requests: Obj[] }>('/lab/support')),
    ]);
    return { addresses: a.addresses, preferences: p.general, topics: s.topics, requests: s.requests };
}

const addressSchema = z.object({
    title: z.string().trim().min(1, 'عنوان را بنویسید.').max(80),
    province: z.string().trim().max(60).nullable().optional(),
    city: z.string().trim().max(60).nullable().optional(),
    address: z.string().trim().min(1, 'نشانی را بنویسید.').max(400),
    postal_code: z.string().trim().max(20).nullable().optional(),
    phone: z.string().trim().max(20).nullable().optional(),
    recipient: z.string().trim().max(120).nullable().optional(),
    is_default: z.boolean().optional(),
});

/** Add (`id` null) or change a delivery address. */
export async function saveAddress(actor: AppActor, id: number | null, input: unknown): Promise<void> {
    const v = parse(addressSchema, input);
    const clean = { ...v, postal_code: v.postal_code || null, province: v.province || null, city: v.city || null, phone: v.phone || null, recipient: v.recipient || null };
    await viaLab(() => (id ? lab(actor).put(`/lab/addresses/${id}`, clean) : lab(actor).post('/lab/addresses', clean)));
}

/** Remove a delivery address; sent orders keep their copy. */
export async function deleteAddress(actor: AppActor, id: number): Promise<void> {
    await viaLab(() => lab(actor).del(`/lab/addresses/${id}`));
}

/** The doctor's standing note for the designer and how they like to pay. Clinician or owner. */
export async function savePreferences(user: AuthUser, actor: AppActor, input: unknown): Promise<void> {
    assertMayOrder(user);
    const v = parse(z.object({ designer_note: z.string().trim().max(2000).nullable().optional(), payment: z.enum(['cash', 'installments']).nullable().optional() }), input);
    await viaLab(() => lab(actor).put('/lab/preferences', { designer_note: v.designer_note || null, payment: v.payment ?? null }));
}

/** A support request to the lab, optionally about one case. Result: when the lab promises to answer. */
export async function askSupport(actor: AppActor, input: unknown): Promise<string | null> {
    const v = parse(z.object({ topic: z.string().min(1, 'موضوع را انتخاب کنید.').max(40), body: z.string().trim().max(2000).nullable().optional(), case_id: z.number().int().positive().nullable().optional() }), input);
    const r = await viaLab(() => lab(actor).post<{ respond_by: string | null }>('/lab/support', { topic: v.topic, body: v.body || null, case_id: v.case_id ?? null }));
    return r.respond_by;
}
