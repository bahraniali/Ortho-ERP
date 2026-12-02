import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
// After index.js, which registers every fake file (see appInbox.test.ts).
import { inboxState } from '../src/domain/lab/fake/inbox.js';
import { adjustLedger, ledgerBalance } from '../src/domain/payments/ledger.js';
import { completeOnlinePayment } from '../src/domain/payments/payments.js';
import { cancelPayLink, PAY_LINK_HOURS, patientPayLinks, payLinkToken, payLinkView, sendPayLink, startPayLinkPayment } from '../src/domain/payments/payLinks.js';
import { receivePayment } from '../src/domain/payments/receive.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** «ارسال لینک پرداخت» (decisions/0351, owner's decision 2026-11-15): one link for a patient's balance, paid through the clinic's gateway. */
describe('payment links', () => {
    let w: World;
    const callback = 'http://localhost/portal/pay/callback';
    const errors = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    /** A patient who owes `amount` rials. */
    const debtor = async (amount: number, name = 'مینا') => {
        const id = await w.patient(w.clinicId, name);
        await adjustLedger(await w.user(w.finance), id, { kind: 'charge', amount, note: 'هزینهٔ درمان' });
        return id;
    };
    const linkRow = (id: number) => db().selectFrom('payment_links').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
    const audits = (action: string, id: number) => db().selectFrom('audit_logs').select(['clinic_id', 'data']).where('action', '=', action).where('subject_type', '=', 'payment_link').where('subject_id', '=', id).execute();
    /** Pay through the fake gateway: it answers with the callback address carrying the authority. */
    const payThrough = async (gatewayUrl: string) => completeOnlinePayment(new URL(gatewayUrl).searchParams.get('Authority')!, 'OK');

    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
        // A wallet, so messages queue for Ortho Core.
        await db().updateTable('clinics').set({ core_account_id: 'acc-paylink', name: 'مطب نمونه' }).where('id', '=', w.clinicId).execute();
    });

    it('refuses a link without a balance, above it, for another clinic or for a role that takes no money', async () => {
        const desk = await w.user(w.reception);
        const settled = await w.patient();
        expect(await errors(sendPayLink(desk, settled, {}))).toHaveProperty('amount');
        const owes = await debtor(5_000_000);
        expect(await errors(sendPayLink(desk, owes, { amount: 6_000_000 }))).toHaveProperty('amount');
        expect(await errors(sendPayLink(desk, owes, { amount: 500 }))).toHaveProperty('amount');
        await expect(sendPayLink(await w.user(w.otherOwner, w.otherClinicId), owes, {})).rejects.toMatchObject({ status: 404 });
        await expect(sendPayLink(await w.user(w.assistant), owes, {})).rejects.toMatchObject({ status: 403 });
    });

    it('sends the balance through Ortho Core (Bale, else SMS) when the patient is not in the app, and one open link at a time', async () => {
        const desk = await w.user(w.reception);
        const patient = await debtor(5_000_000, 'سارا');
        const first = await sendPayLink(desk, patient, {});
        expect(first).toMatchObject({ channel: 'auto' });
        const row = await linkRow(first.id);
        expect(row).toMatchObject({ clinic_id: w.clinicId, patient_id: patient, amount: 5_000_000, status: 'open', channel: 'auto', created_by: w.reception.id });
        // 72 hours, give or take the test's own run time.
        expect(Math.abs(row.expires_at.getTime() - Date.now() - PAY_LINK_HOURS * 3600_000)).toBeLessThan(60_000);
        const notice = await db().selectFrom('patient_notices').selectAll().where('id', '=', row.notice_id!).executeTakeFirstOrThrow();
        expect(notice).toMatchObject({ kind: 'pay_link', channel: 'auto', patient_id: patient });
        expect(notice.text).toContain(`/pay/${payLinkToken(first.id)}`);
        expect(notice.text).toContain('۵۰۰٬۰۰۰ تومان');
        expect(notice.text).toContain('سارا');
        expect(notice.text).not.toContain('کریمی');
        expect(first.link).toContain(`/pay/${payLinkToken(first.id)}`);
        expect(await audits('pay_link.sent', first.id)).toHaveLength(1);

        // A part of the balance; the older link is cancelled so only one is ever payable.
        const second = await sendPayLink(desk, patient, { amount: 2_000_000 });
        expect((await linkRow(second.id)).amount).toBe(2_000_000);
        expect(await linkRow(first.id)).toMatchObject({ status: 'cancelled', cancelled_by: w.reception.id });
        const list = await patientPayLinks(w.clinicId, patient);
        expect(list.map((l) => [l.id, l.state])).toEqual([[second.id, 'sent'], [first.id, 'cancelled']]);
        expect(await patientPayLinks(w.otherClinicId, patient)).toEqual([]);
        // Core refused the message for good: the desk sees it was not sent, and can hand the link over.
        await db().updateTable('patient_notices').set({ status: 'failed' }).where('id', '=', (await linkRow(second.id)).notice_id!).execute();
        expect((await patientPayLinks(w.clinicId, patient))[0]).toMatchObject({ state: 'not_sent', can_cancel: true, link: second.link });
    });

    it('a second click with the same request key sends one link', async () => {
        const desk = await w.user(w.reception);
        const patient = await debtor(3_000_000);
        const key = crypto.randomUUID();
        const a = await sendPayLink(desk, patient, { request_key: key });
        const b = await sendPayLink(desk, patient, { request_key: key });
        expect(b.id).toBe(a.id);
        expect(await db().selectFrom('patient_notices').select('id').where('patient_id', '=', patient).where('kind', '=', 'pay_link').execute()).toHaveLength(1);
    });

    it('goes to the patient app’s chat (with its push) when the patient is in the app, else falls back to Core', async () => {
        const desk = await w.user(w.reception);
        const inApp = await debtor(4_000_000, 'نیما');
        await db().updateTable('patients').set({ app_account_id: 701 }).where('id', '=', inApp).execute();
        inboxState(w.clinicId).accounts.push({ account_id: 701, clinic_patient_id: inApp, name: 'نیما کریمی', mobile: '09350000000', treatment_type: 'fixed', plan_source: 'clinic', tier: 'full', wear_hours_7d: 0, last_photo_at: null, last_seen_at: null, finished_at: null });
        const sent = await sendPayLink(desk, inApp, {});
        expect(sent.channel).toBe('app');
        expect((await linkRow(sent.id)).notice_id).toBeNull();
        const chat = inboxState(w.clinicId).messages.filter((m) => m.account_id === 701);
        expect(chat).toHaveLength(1);
        expect(chat[0].body).toContain(`/pay/${payLinkToken(sent.id)}`);

        // The lab does not know the account: the message goes through Core instead.
        const lost = await debtor(4_000_000, 'رضا');
        await db().updateTable('patients').set({ app_account_id: 799 }).where('id', '=', lost).execute();
        expect((await sendPayLink(desk, lost, {})).channel).toBe('auto');
    });

    it('opens, pays once through the gateway into the ledger, and is then closed', async () => {
        const desk = await w.user(w.reception);
        const patient = await debtor(5_000_000);
        const { id } = await sendPayLink(desk, patient, { amount: 3_000_000 });
        const token = payLinkToken(id);
        const view = await payLinkView(token);
        expect(view).toMatchObject({ clinic: { name: 'مطب نمونه' }, first_name: 'مینا', amount: 3_000_000, state: 'open', payable: true });
        await payLinkView(token);
        expect((await linkRow(id)).opened_at).not.toBeNull();
        // Opened is audited once, in the link's clinic.
        expect(await audits('pay_link.opened', id)).toEqual([expect.objectContaining({ clinic_id: w.clinicId })]);
        expect((await patientPayLinks(w.clinicId, patient))[0].state).toBe('opened');
        await expect(payLinkView(`${id}.forged`)).rejects.toMatchObject({ status: 404 });

        const gateway = await startPayLinkPayment(token, callback);
        const pending = await db().selectFrom('payments').selectAll().where('payment_link_id', '=', id).executeTakeFirstOrThrow();
        expect(pending).toMatchObject({ status: 'pending', amount: 3_000_000, method: 'zarinpal', patient_id: patient, appointment_id: null, installment_id: null });
        expect(pending.return_url).toContain(`/pay/${token}`);
        expect((await payThrough(gateway)).state).toBe('paid');
        expect(await linkRow(id)).toMatchObject({ status: 'paid', payment_id: pending.id });
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(2_000_000);
        expect((await payLinkView(token))).toMatchObject({ state: 'paid', payable: false });
        expect(await errors(startPayLinkPayment(token, callback))).toHaveProperty('payment');
        expect((await patientPayLinks(w.clinicId, patient))[0]).toMatchObject({ state: 'paid', can_cancel: false });
    });

    it('asks only what is still owed when the desk took money after the link was sent', async () => {
        const desk = await w.user(w.reception);
        const patient = await debtor(5_000_000);
        const { id } = await sendPayLink(desk, patient, {});
        await receivePayment(desk, patient, { amount: 4_000_000, method: 'cash' });
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(1_000_000);
        expect((await payLinkView(payLinkToken(id))).amount).toBe(1_000_000);
    });

    it('cannot be paid once expired or cancelled; cancelling is the clinic’s and audited', async () => {
        const desk = await w.user(w.reception);
        const patient = await debtor(5_000_000);
        const old = await sendPayLink(desk, patient, {});
        await db().updateTable('payment_links').set({ expires_at: new Date(Date.now() - 60_000) }).where('id', '=', old.id).execute();
        expect(await payLinkView(payLinkToken(old.id))).toMatchObject({ state: 'expired', payable: false });
        expect(await errors(startPayLinkPayment(payLinkToken(old.id), callback))).toHaveProperty('payment');
        expect((await patientPayLinks(w.clinicId, patient))[0]).toMatchObject({ state: 'expired', can_cancel: false });

        const live = await sendPayLink(desk, patient, {});
        await expect(cancelPayLink(await w.user(w.otherOwner, w.otherClinicId), live.id)).rejects.toMatchObject({ status: 404 });
        await cancelPayLink(desk, live.id);
        expect(await linkRow(live.id)).toMatchObject({ status: 'cancelled', cancelled_by: w.reception.id });
        expect(await audits('pay_link.cancelled', live.id)).toHaveLength(1);
        expect(await payLinkView(payLinkToken(live.id))).toMatchObject({ state: 'cancelled', payable: false });
        expect(await errors(cancelPayLink(desk, live.id))).toHaveProperty('link');
    });

    it('marks a link paid even when it was cancelled while the patient was at the gateway: the money is what happened', async () => {
        const desk = await w.user(w.reception);
        const patient = await debtor(2_000_000);
        const { id } = await sendPayLink(desk, patient, {});
        const gateway = await startPayLinkPayment(payLinkToken(id), callback);
        await cancelPayLink(desk, id);
        expect((await payThrough(gateway)).state).toBe('paid');
        expect((await linkRow(id)).status).toBe('paid');
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(0);
    });

    it('works over HTTP: the desk sends and cancels from the patient’s ledger; the patient’s page needs no sign-in', async () => {
        const patient = await debtor(5_000_000);
        const desk = await w.as(w.reception);
        const sent = await desk.post(`/patients/${patient}/pay-links`, { amount: 1_000_000, request_key: crypto.randomUUID() });
        expect([302, 303]).toContain(sent.status);
        const link = await db().selectFrom('payment_links').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow();
        const page = await desk.page(`/patients/${patient}`).set('X-Inertia-Partial-Component', 'Patients/Show').set('X-Inertia-Partial-Data', 'ledger');
        expect(page.status).toBe(200);
        expect(page.body.props.ledger.pay_links).toMatchObject({ online: true, hours: PAY_LINK_HOURS, links: [{ id: link.id, amount: 1_000_000, state: 'sent', can_cancel: true }] });
        expect((await (await w.as(w.assistant)).post(`/patients/${patient}/pay-links`, {})).status).toBe(403);

        const guest = w.guest();
        const show = await guest.get(`/pay/${payLinkToken(link.id)}`).set('X-Inertia', 'true');
        expect(show.status).toBe(200);
        expect(show.body.component).toBe('Portal/PayLink');
        expect(show.body.props).toMatchObject({ amount: 1_000_000, payable: true });
        expect((await guest.get(`/pay/${link.id}.forged`)).status).toBe(404);

        expect([302, 303]).toContain((await desk.post(`/pay-links/${link.id}/cancel`)).status);
        expect((await linkRow(link.id)).status).toBe('cancelled');
    });
});
