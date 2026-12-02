/**
 * Fake patients and chat for the clinic's inbox: `GET /patients`, `GET|POST /patients/:account/messages`,
 * `PUT /patients/:account/messages/read`. Two demo patients per clinic (accounts 101, 102).
 */
import { attachedRows } from './patients.js';
import { LabError, type LabActor } from '../client.js';
import { fakeEvents } from './events.js';
import { fakeLab } from './instance.js';

/** A patient-app account in the fake clinic inbox. */
export interface FakeAccount {
    account_id: number;
    clinic_patient_id: number;
    name: string;
    mobile: string;
    treatment_type: 'aligner' | 'fixed' | 'retainer' | 'removable_kids';
    plan_source: 'order' | 'clinic' | 'self';
    tier: 'full' | 'basic';
    wear_hours_7d: number;
    last_photo_at: string | null;
    last_seen_at: string | null;
    finished_at: string | null;
}

export interface FakeMessage {
    id: number;
    account_id: number;
    sender: 'patient' | 'clinic';
    sender_name: string;
    body: string;
    created_at: string;
    read_at: string | null;
}

interface InboxState {
    accounts: FakeAccount[];
    messages: FakeMessage[];
    nextMessage: number;
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

function seed(): InboxState {
    return {
        accounts: [
            { account_id: 101, clinic_patient_id: 1, name: 'مینا کریمی', mobile: '09350000000', treatment_type: 'aligner', plan_source: 'order', tier: 'full', wear_hours_7d: 20.5, last_photo_at: hoursAgo(30), last_seen_at: hoursAgo(1), finished_at: null },
            { account_id: 102, clinic_patient_id: 2, name: 'علی رضایی', mobile: '09350000001', treatment_type: 'fixed', plan_source: 'clinic', tier: 'basic', wear_hours_7d: 0, last_photo_at: hoursAgo(200), last_seen_at: hoursAgo(26), finished_at: null },
        ],
        messages: [
            { id: 1, account_id: 102, sender: 'patient', sender_name: 'علی رضایی', body: 'سلام، نوبت بعدی من کی هست؟', created_at: hoursAgo(26), read_at: null },
            { id: 2, account_id: 101, sender: 'patient', sender_name: 'مینا کریمی', body: 'سلام دکتر، الاینر شماره ۴ کمی تنگ است.', created_at: hoursAgo(3), read_at: null },
            { id: 3, account_id: 101, sender: 'patient', sender_name: 'مینا کریمی', body: 'آیا طبیعی است؟', created_at: hoursAgo(2), read_at: null },
        ],
        nextMessage: 4,
    };
}

/** Sample conversations, incidents and photos appear only when a test asks for them (`seedInbox()`); otherwise the inbox starts empty. */
export function seedInbox(on = true): void {
    fakeLab.state<{ on: boolean }>('inbox:seed', () => ({ on })).on = on;
}
const seeded = () => fakeLab.state<{ on: boolean }>('inbox:seed', () => ({ on: false })).on;
export const inboxState = (clinicId: number) => fakeLab.state<InboxState>(`inbox:${clinicId}`, () => (seeded() ? seed() : { accounts: [], messages: [], nextMessage: 1 }));

export function accountOf(actor: LabActor, account: string): FakeAccount {
    const a = inboxState(actor.clinic.id).accounts.find((x) => String(x.account_id) === account);
    if (!a) throw new LabError(404, 'not_found');
    return a;
}

fakeLab.on('GET', '/patients', ({ actor }) => {
    const s = inboxState(actor.clinic.id);
    const patients = s.accounts.map((a) => {
        const mine = s.messages.filter((m) => m.account_id === a.account_id);
        const last = mine[mine.length - 1];
        const incidents = (fakeLab.store.get(`incidents:${actor.clinic.id}`) as { incidents: Array<{ account_id: number; status: string }> } | undefined)?.incidents ?? [];
        return {
            ...a,
            unread_messages: mine.filter((m) => m.sender === 'patient' && !m.read_at).length,
            open_incidents: incidents.filter((i) => i.account_id === a.account_id && i.status !== 'closed').length,
            last_message_at: last?.created_at ?? null,
            last_message: last?.body ?? null,
        };
    });
    const attached = attachedRows(actor);
    return { patients: [...patients, ...attached.patients], capacity: attached.capacity };
});

fakeLab.on('GET', '/patients/:account/messages', ({ actor, params, query }) => {
    const a = accountOf(actor, params.account);
    const after = Number(query.get('after') ?? 0) || 0;
    return { messages: inboxState(actor.clinic.id).messages.filter((m) => m.account_id === a.account_id && m.id > after) };
});

fakeLab.on('POST', '/patients/:account/messages', ({ actor, params, body }) => {
    const a = accountOf(actor, params.account);
    const text = String((body as { body?: unknown } | undefined)?.body ?? '').trim();
    if (!text) throw new LabError(422, 'validation', { body: 'متن پیام خالی است.' });
    const s = inboxState(actor.clinic.id);
    const message: FakeMessage = { id: s.nextMessage++, account_id: a.account_id, sender: 'clinic', sender_name: actor.actorName, body: text, created_at: new Date().toISOString(), read_at: null };
    s.messages.push(message);
    fakeEvents.publish('message', actor.clinic.id, { account_id: a.account_id, message });
    return { message };
});

/** Test helper: what a patient typing in the app would produce. */
export function fakePatientMessage(clinicId: number, accountId: number, text: string): FakeMessage {
    const s = inboxState(clinicId);
    const a = s.accounts.find((x) => x.account_id === accountId);
    if (!a) throw new LabError(404, 'not_found');
    const message: FakeMessage = { id: s.nextMessage++, account_id: accountId, sender: 'patient', sender_name: a.name, body: text, created_at: new Date().toISOString(), read_at: null };
    s.messages.push(message);
    fakeEvents.publish('message', clinicId, { account_id: accountId, message });
    return message;
}

fakeLab.on('PUT', '/patients/:account/messages/read', ({ actor, params }) => {
    const a = accountOf(actor, params.account);
    const now = new Date().toISOString();
    for (const m of inboxState(actor.clinic.id).messages) if (m.account_id === a.account_id && m.sender === 'patient' && !m.read_at) m.read_at = now;
    return { ok: true };
});

fakeLab.onReset(() => fakeEvents.reset());
