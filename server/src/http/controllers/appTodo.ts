import type { Request, Response } from 'express';
import { labModuleOn } from '../../domain/app/modules.js';
import { lab } from '../../domain/lab/client.js';
import { awaitingPlans } from '../../domain/lab/work.js';
import { render } from '../inertia.js';
import { clinicOf } from '../support.js';
import { appActor, INCIDENT_KINDS, labCall, labPatients } from './appSupport.js';

/**
 * «کارهای انجام‌نشده» (owner's scenario S5, decisions/0020): one list of what patients of the app are
 * waiting for, so a small practice starts the day from one screen: unread messages, open
 * emergencies, photo sets not yet reviewed and, with the lab module, ORTHO Lab treatment plans
 * waiting for the doctor's approval (decisions/0021). Each item opens the screen that handles it (inbox,
 * emergencies, photo review); this page changes nothing itself.
 */

/** One waiting item. `at` is when the patient sent it; `urgent` puts it first. */
export interface TodoItem {
    kind: 'message' | 'incident' | 'photos' | 'plan';
    key: string;
    account_id: number;
    clinic_patient_id: number | null;
    patient_name: string;
    title: string;
    detail: string | null;
    at: string | null;
    urgent: boolean;
    /** How many messages or photos the item holds (null for an emergency). */
    count: number | null;
    /** The id the target screen opens (incident or photo set); the account for messages; the clinic patient for a plan. */
    target: number;
}

interface Incident { id: number; account_id: number; patient_name?: string; kind: string; severity: 'low' | 'urgent'; note: string | null; created_at: string; status: string }
interface PhotoSet { id: number; account_id: number; patient_name?: string; taken_at: string; review: string | null; photos: unknown[] }

/** The page: three lab calls made at once; a lab outage is the usual 503 page. */
export async function index(req: Request, res: Response) {
    const a = await appActor(req);
    const [patients, { incidents }, { sets }, plans] = await Promise.all([
        labPatients(a),
        labCall(() => lab(a).get<{ incidents: Incident[] }>('/incidents?status=open')),
        labCall(() => lab(a).get<{ sets: PhotoSet[] }>('/photos/sets')),
        labModuleOn(clinicOf(req)).then((on) => (on ? awaitingPlans(req.user()) : [])),
    ]);
    const byAccount = new Map(patients.map((p) => [p.account_id, p]));
    const who = (account: number, name?: string) => ({ account_id: account, clinic_patient_id: byAccount.get(account)?.clinic_patient_id ?? null, patient_name: name || byAccount.get(account)?.name || '—' });
    const items: TodoItem[] = [
        ...incidents
            .filter((i) => i.status !== 'closed')
            .map((i) => ({ kind: 'incident' as const, key: `i${i.id}`, ...who(i.account_id, i.patient_name), title: INCIDENT_KINDS[i.kind] ?? i.kind, detail: i.note, at: i.created_at, urgent: i.severity === 'urgent', count: null, target: i.id })),
        ...patients
            .filter((p) => (p.unread_messages ?? 0) > 0)
            .map((p) => ({ kind: 'message' as const, key: `m${p.account_id}`, ...who(p.account_id, p.name), title: 'پیام خوانده‌نشده', detail: p.last_message ?? null, at: p.last_message_at ?? null, urgent: false, count: p.unread_messages, target: p.account_id })),
        ...sets
            .filter((s) => !s.review)
            .map((s) => ({ kind: 'photos' as const, key: `p${s.id}`, ...who(s.account_id, s.patient_name), title: 'عکس پیشرفت درمان', detail: null, at: s.taken_at, urgent: false, count: s.photos.length, target: s.id })),
        ...plans.map((p) => ({ kind: 'plan' as const, key: `t${p.proposal_id}`, account_id: 0, clinic_patient_id: p.clinic_patient_id, patient_name: p.patient_name || '—', title: 'طرح درمان لابراتوار منتظر تأیید', detail: p.code, at: p.published_at, urgent: false, count: null, target: p.clinic_patient_id ?? 0 })),
    ];
    items.sort((x, y) => Number(y.urgent) - Number(x.urgent) || (y.at ?? '').localeCompare(x.at ?? ''));
    await render(req, res, 'App/Todo', { items });
}
