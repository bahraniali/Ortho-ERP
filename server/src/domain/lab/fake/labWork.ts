/**
 * The fake lab's /lab (docs/lab-api.md «/lab», owner's scenario S6): services, plans waiting for
 * the doctor, decisions, invoices and payments. Tests seed plans and invoices with `fakePlan` and
 * `fakeInvoice`; amounts are tomans, as the real lab's.
 */
import { LabError } from '../client.js';
import { fakeCases } from './cases.js';
import { fakeLab } from './instance.js';

/** A treatment plan the fake lab published on a case, waiting for the doctor's decision. */
export interface FakePlan { id: number; case_id: number; version_no: number; status: string; treatment_summary: string; upper_stages: number; lower_stages: number; duration_weeks: number; price: number; published_at: string; decided_at: string | null; decisions: Array<{ decision: string; body: string | null }> }
export interface FakeInvoice { id: number; number: string; title: string; status: string; total: number; paid: number; case_id: number | null; clinic_id: number; clinic_patient_id: number | null; doctor_mobile: string }

const state = () => fakeLab.state<{ seq: number; plans: FakePlan[]; invoices: FakeInvoice[]; paid: number[] }>('labWork', () => ({ seq: 0, plans: [], invoices: [], paid: [] }));

/** A published plan on one of the fake cases. */
export function fakePlan(caseId: number, price = 50_000_000): FakePlan {
    const s = state();
    const p = { id: ++s.seq, case_id: caseId, version_no: 1, status: 'published', treatment_summary: 'بستن فضا و ترازکردن', upper_stages: 14, lower_stages: 12, duration_weeks: 28, price, published_at: new Date().toISOString(), decided_at: null, decisions: [] };
    s.plans.push(p);
    const c = fakeCases().rows.find((r) => r.id === caseId);
    if (c) c.status = 'planning';
    return p;
}

/** An open invoice of the clinic's doctor. */
export function fakeInvoice(clinicId: number, doctorMobile: string, total: number, clinicPatientId: number | null = null, caseId: number | null = null): FakeInvoice {
    const s = state();
    const i = { id: ++s.seq, number: `INV-${s.seq}`, title: 'الاینر', status: 'open', total, paid: 0, case_id: caseId, clinic_id: clinicId, clinic_patient_id: clinicPatientId, doctor_mobile: doctorMobile };
    s.invoices.push(i);
    return i;
}

const ownCase = (clinicId: number, id: string) => {
    const c = fakeCases().rows.find((r) => r.clinic_id === clinicId && r.id === Number(id));
    if (!c) throw new LabError(404, 'not_found');
    return c;
};
const plansView = (caseId: number) => {
    const plans = state().plans.filter((p) => p.case_id === caseId).sort((a, b) => b.version_no - a.version_no);
    return { awaiting: plans.some((p) => p.status === 'published'), plans: plans.map(({ decisions: _d, ...p }) => ({ ...p, limitations: null, animation_url: null, installments: [], doctor_note: null })), currency: 'IRT' };
};

fakeLab.on('GET', '/lab/services', () => ({ services: [{ code: 'aligner_full', name: 'الاینر کامل', category: 'aligner', summary: null }, { code: 'retainer', name: 'ریتینر', category: 'retainer', summary: null }, { code: 'ibt', name: 'باندینگ غیرمستقیم', category: 'ibt', summary: null }] }));

fakeLab.on('GET', '/lab/plans/awaiting', ({ actor }) => ({
    plans: state()
        .plans.filter((p) => p.status === 'published')
        .flatMap((p) => {
            const c = fakeCases().rows.find((r) => r.id === p.case_id && r.clinic_id === actor.clinic.id && r.doctor_mobile === actor.doctor.mobile);
            return c ? [{ proposal_id: p.id, version_no: p.version_no, case_id: c.id, code: c.code, clinic_patient_id: c.clinic_patient_id, patient_name: c.patient.name, price: p.price, published_at: p.published_at }] : [];
        }),
    currency: 'IRT',
}));

fakeLab.on('GET', '/lab/cases/:case/plans', ({ actor, params }) => plansView(ownCase(actor.clinic.id, params.case).id));

fakeLab.on('POST', '/lab/cases/:case/plans/:plan/decision', ({ actor, params, body }) => {
    const c = ownCase(actor.clinic.id, params.case);
    const b = (body ?? {}) as { decision?: string; body?: string | null };
    if (b.decision !== 'question' && actor.role === 'secretary') throw new LabError(403, 'forbidden');
    const p = state().plans.find((x) => x.id === Number(params.plan) && x.case_id === c.id);
    if (!p) throw new LabError(404, 'not_found');
    if (p.status !== 'published') throw new LabError(422, 'validation', { decision: 'closed' });
    if (b.decision !== 'approve' && !b.body) throw new LabError(422, 'validation', { body: 'required' });
    p.decisions.push({ decision: String(b.decision), body: b.body ?? null });
    const next: Record<string, string> = { approve: 'approved', revision: 'revision_requested', reject: 'rejected' };
    if (b.decision && next[b.decision]) {
        p.status = next[b.decision];
        p.decided_at = new Date().toISOString();
        if (b.decision === 'approve') c.status = 'approved';
    }
    return plansView(c.id);
});

fakeLab.on('GET', '/lab/finance', ({ actor, query }) => {
    const pid = Number(query.get('clinic_patient_id')) || null;
    const mine = state().invoices.filter((i) => i.clinic_id === actor.clinic.id && i.doctor_mobile === actor.doctor.mobile && (!pid || i.clinic_patient_id === pid));
    return {
        invoices: mine.map((i) => ({ ...i, due: i.total - i.paid, case_code: null, issued_at: new Date().toISOString(), installments: [] })),
        payments: pid ? [] : state().paid.map((id) => ({ id, amount: state().invoices.find((i) => i.id === id)?.total ?? 0, method: 'zarinpal', status: 'confirmed', reference: 'R' + id, created_at: new Date().toISOString() })),
        credit: pid ? null : 0,
        currency: 'IRT',
    };
});

fakeLab.on('POST', '/lab/invoices/:invoice/pay', ({ actor, params, body }) => {
    if (actor.role === 'secretary') throw new LabError(403, 'forbidden');
    const i = state().invoices.find((x) => x.id === Number(params.invoice) && x.clinic_id === actor.clinic.id && x.doctor_mobile === actor.doctor.mobile);
    if (!i) throw new LabError(404, 'not_found');
    if (i.total - i.paid <= 0) throw new LabError(422, 'validation', { invoice: 'paid' });
    const cb = String((body as { callback_url?: string })?.callback_url ?? '');
    return { invoice_id: i.id, amount: i.total - i.paid, currency: 'IRT', payment_url: `https://pay.fake/${i.id}?back=${encodeURIComponent(cb)}` };
});

/** What the fake gateway would do: mark the invoice paid. */
export function fakePayInvoice(id: number): void {
    const i = state().invoices.find((x) => x.id === id);
    if (!i) return;
    i.paid = i.total;
    i.status = 'paid';
    state().paid.push(id);
}
