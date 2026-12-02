/**
 * The fake lab's case desk and doctor's account (docs/lab-api.md «case desk», «account»; phase 3,
 * decisions/0034): the case view, draft order, messages, files, plans and clinical-action decisions,
 * batches and parcels; packages, card transfers, credit, addresses, preferences and support. Same
 * role rules as the real lab: a secretary may write and ask, never decide, unapprove, revise or pay.
 * Tests reach the state with `fakeDesk()`; amounts are tomans as the lab's.
 */
import { LabError, type LabActor } from '../client.js';
import { fakeCases, type FakeCase } from './cases.js';
import { fakeLab } from './instance.js';

/** The fake case desk's state, for tests to seed and read. */
export interface FakeDeskState {
    messages: Array<{ case_id: number; body: string; author: string }>;
    orders: Record<number, Record<string, unknown>>;
    addresses: Array<{ id: number; doctor_mobile: string; title: string; address: string; is_default: boolean }>;
    preferences: Record<string, { designer_note: string | null; payment: string | null }>;
    support: Array<{ doctor_mobile: string; topic: string; body: string | null; case_id: number | null }>;
    cardPayments: Array<{ invoice_id: number; reference: string; receipt: boolean }>;
    decisions: Array<{ case_id: number; subject: string; id: number; decision: string }>;
    events: string[];
    seq: number;
}

export const fakeDesk = () =>
    fakeLab.state<FakeDeskState>('desk', () => ({ messages: [], orders: {}, addresses: [], preferences: {}, support: [], cardPayments: [], decisions: [], events: [], seq: 100 }));

const doctorOnly = (a: LabActor) => {
    if (a.role === 'secretary') throw new LabError(403, 'forbidden');
};

function own(a: LabActor, id: string): FakeCase {
    const c = fakeCases().rows.find((r) => r.id === Number(id) && r.doctor_mobile === a.doctor.mobile);
    if (!c) throw new LabError(404, 'not_found');
    return c;
}

const body = (b: unknown) => (b ?? {}) as Record<string, any>;

fakeLab.on('GET', '/cases/:id/view', ({ actor, params }) => {
    const c = own(actor, params.id);
    return {
        case: { id: c.id, code: c.code, status: c.status, patient: { name: c.patient.name }, service: { name: c.service }, submitted_at: null, due_date: null },
        clinic_patient_id: c.clinic_patient_id,
        steps: [{ type: 'intake', label: 'ثبت سفارش', status: c.status === 'draft' ? 'active' : 'done' }],
        documents: c.documents.map((d, i) => ({ id: i + 1, doc_label: d.name.split('-')[0], name: d.name, ext: 'png', size: 10, review_status: 'pending', created_at: c.updated_at })),
        documentRequirements: [{ key: 'scan', label: 'اسکن', required: true }],
        messages: fakeDesk().messages.filter((m) => m.case_id === c.id).map((m, i) => ({ id: i + 1, kind: 'message', body: m.body, author: m.author, from_doctor: true, created_at: c.updated_at })),
        treatment: { proposals: [], actionSets: [{ id: 7, version_no: 1, status: 'published', items: [{ id: 1, action_type: 'ipr', jaw: 'lower', stage_from: 3, stage_to: 3, teeth: [31, 41], doctor_instruction: 'IPR' }], decisions: [] }], actionTypes: { ipr: 'IPR' }, payOnApprove: { needed: true, package: false } },
        production: { batches: [{ id: 5, label: 'بسته ۱', status: 'queued', stage_from: 1, stage_to: 6, aligners: 12, needed_by: '2026-12-01' }], shipments: [{ id: 9, status: 'shipped', carrier: 'پیک', batches: ['بسته ۱'] }], awaiting_doctor: 5, can_refine: false },
        billing: { invoices: [{ id: 3, number: 'INV-3', title: 'الاینر', status: 'open', total: 1000, paid: 0, installments: [{ id: 31, label: 'پیش‌پرداخت', amount: 1000, paid: 0, due_date: '2026-11-01', blocking: true, overdue: false }] }], credit: 200, pending_targets: [] },
        order_form: c.status === 'draft' ? { fields: [{ key: 'chief_request', label: 'خواستهٔ اصلی', type: 'textarea', required: true, options: [] }], order_data: fakeDesk().orders[c.id] ?? {}, brackets: [], tooth_statuses: {}, addresses: [], shipping: null } : null,
        can: { decide: actor.role !== 'secretary' },
    };
});

fakeLab.on('PUT', '/cases/:id/order', ({ actor, params, body: b }) => {
    const c = own(actor, params.id);
    if (c.status !== 'draft') throw new LabError(422, 'validation', { case: 'sent' });
    fakeDesk().orders[c.id] = body(b).order_data ?? {};
    return { order_data: fakeDesk().orders[c.id] };
});

fakeLab.on('DELETE', '/cases/:id', ({ actor, params }) => {
    const c = own(actor, params.id);
    if (c.status !== 'draft') throw new LabError(422, 'validation', { case: 'sent' });
    fakeCases().rows = fakeCases().rows.filter((r) => r.id !== c.id);
    return { ok: true };
});

fakeLab.on('POST', '/cases/:id/messages', ({ actor, params, body: b }) => {
    const c = own(actor, params.id);
    fakeDesk().messages.push({ case_id: c.id, body: `${body(b).body}\n— ${actor.actorName} (Ortho Clinic)`, author: actor.doctor.name });
    return { message_id: fakeDesk().messages.length };
});

fakeLab.on('GET', '/cases/:id/documents/:doc/file', ({ actor, params }) => {
    const c = own(actor, params.id);
    const d = c.documents[Number(params.doc) - 1];
    if (!d) throw new LabError(404, 'not_found');
    return { file: { body: Buffer.from(d.base64 ?? '', 'base64'), mime: d.mime, name: d.name } };
});

fakeLab.on('DELETE', '/cases/:id/documents/:doc', ({ actor, params }) => {
    const c = own(actor, params.id);
    if (c.status !== 'draft') throw new LabError(422, 'validation', { document: 'sent' });
    c.documents.splice(Number(params.doc) - 1, 1);
    return { ok: true };
});

for (const [path, name, doctor] of [
    ['/cases/:id/records-supplied', 'records', false],
    ['/cases/:id/unapprove', 'unapprove', true],
    ['/cases/:id/batches/:batch/approve', 'batch', false],
    ['/cases/:id/batches/:batch/request-date', 'date', false],
    ['/cases/:id/shipments/:shipment/delivered', 'delivered', false],
] as const) {
    fakeLab.on('POST', path, (ctx) => {
        own(ctx.actor, ctx.params.id);
        if (doctor) doctorOnly(ctx.actor);
        fakeDesk().events.push(name);
        return { ok: true };
    });
}

fakeLab.on('POST', '/cases/:id/revise', ({ actor, params }) => {
    own(actor, params.id);
    doctorOnly(actor);
    throw new LabError(422, 'validation', { case: 'درخواست اصلاح فقط بعد از ارسال اولین بسته ممکن است.' });
});

fakeLab.on('POST', '/cases/:id/reorder', ({ actor, params }) => {
    const c = own(actor, params.id);
    const s = fakeCases();
    const copy: FakeCase = { ...c, id: ++s.seq, code: `AL-${String(s.seq).padStart(4, '0')}`, status: 'draft', step: 'draft', documents: [] };
    s.rows.push(copy);
    return { case_id: copy.id };
});

fakeLab.on('POST', '/cases/:id/action-sets/:set/decision', ({ actor, params, body: b }) => {
    const c = own(actor, params.id);
    if (body(b).decision !== 'question') doctorOnly(actor);
    fakeDesk().decisions.push({ case_id: c.id, subject: 'action_set', id: Number(params.set), decision: String(body(b).decision) });
    return { ok: true };
});

fakeLab.on('GET', '/cases/:id/plans/:plan/animation', ({ actor, params }) => {
    own(actor, params.id);
    return { file: { body: Buffer.from('fake-mp4'), mime: 'video/mp4', name: 'plan.mp4' } };
});

fakeLab.on('GET', '/lab/account', () => ({
    packages: [],
    on_sale: [{ id: 4, name: 'بسته ۵ تایی', service: 'الاینر', quantity: 5, price: 5000, unit_price: 1000, validity_days: 365, description: null }],
    custom_on_sale: [],
    credit: 200,
    options: { zarinpal: false, card: { number: '6037990000000000', holder: 'لابراتوار', bank: 'ملی' } },
    currency: 'IRT',
}));

fakeLab.on('POST', '/lab/packages/buy', ({ actor }) => {
    doctorOnly(actor);
    return { invoice_id: ++fakeDesk().seq, amount: 5000, currency: 'IRT' };
});

fakeLab.on('POST', '/lab/invoices/:invoice/card', ({ actor, params, body: b }) => {
    doctorOnly(actor);
    fakeDesk().cardPayments.push({ invoice_id: Number(params.invoice), reference: String(body(b).reference), receipt: !!body(b).receipt });
    return { payment_id: ++fakeDesk().seq, amount: 1000, status: 'pending', currency: 'IRT' };
});

fakeLab.on('POST', '/lab/installments/:installment/credit', ({ actor }) => {
    doctorOnly(actor);
    return { applied: 200, credit: 0, currency: 'IRT' };
});

const addressesOf = (a: LabActor) => ({ addresses: fakeDesk().addresses.filter((x) => x.doctor_mobile === a.doctor.mobile) });
fakeLab.on('GET', '/lab/addresses', ({ actor }) => addressesOf(actor));
fakeLab.on('POST', '/lab/addresses', ({ actor, body: b }) => {
    fakeDesk().addresses.push({ id: ++fakeDesk().seq, doctor_mobile: actor.doctor.mobile, title: body(b).title, address: body(b).address, is_default: !!body(b).is_default });
    return addressesOf(actor);
});
fakeLab.on('PUT', '/lab/addresses/:address', ({ actor, params, body: b }) => {
    const a = fakeDesk().addresses.find((x) => x.id === Number(params.address) && x.doctor_mobile === actor.doctor.mobile);
    if (!a) throw new LabError(404, 'not_found');
    Object.assign(a, { title: body(b).title, address: body(b).address });
    return addressesOf(actor);
});
fakeLab.on('DELETE', '/lab/addresses/:address', ({ actor, params }) => {
    fakeDesk().addresses = fakeDesk().addresses.filter((x) => !(x.id === Number(params.address) && x.doctor_mobile === actor.doctor.mobile));
    return addressesOf(actor);
});

fakeLab.on('GET', '/lab/preferences', ({ actor }) => ({ general: fakeDesk().preferences[actor.doctor.mobile] ?? { designer_note: null, payment: null } }));
fakeLab.on('PUT', '/lab/preferences', ({ actor, body: b }) => {
    doctorOnly(actor);
    fakeDesk().preferences[actor.doctor.mobile] = { designer_note: body(b).designer_note ?? null, payment: body(b).payment ?? null };
    return { general: fakeDesk().preferences[actor.doctor.mobile] };
});

fakeLab.on('GET', '/lab/support', ({ actor }) => ({
    topics: [{ key: 'shipping', label: 'ارسال', hours: 4 }, { key: 'other', label: 'موضوع دیگر', hours: 24 }],
    requests: fakeDesk().support.filter((r) => r.doctor_mobile === actor.doctor.mobile).map((r, i) => ({ id: i + 1, topic: r.topic, body: r.body, status: 'open', answer: null })),
}));
fakeLab.on('POST', '/lab/support', ({ actor, body: b }) => {
    fakeDesk().support.push({ doctor_mobile: actor.doctor.mobile, topic: body(b).topic, body: body(b).body ?? null, case_id: body(b).case_id ?? null });
    return { id: fakeDesk().support.length, respond_by: null };
});
