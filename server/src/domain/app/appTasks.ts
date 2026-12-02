/**
 * The patient app's reports and messages as work in «کارها» (phase 9.5, decisions/0110): a problem a
 * patient reported with a photo (a loose bracket, a poking wire), a chat nobody answered and, since decisions/0320
 * (one inbox, owner's go 2026-11-13), a progress photo set nobody reviewed become tasks, so they are followed up even
 * by someone who never opens «اپلیکیشن بیمار» and «کارهای انجام‌نشده» is no longer a second inbox.
 *
 * Rules it guarantees:
 * - one open task per report (`source_ref = incident:<id>`) and one per patient's unanswered chat
 *   (`messages:<account>`) and one per unreviewed photo set (`photos:<set>`, the clinicians' work: only they review),
 *   however often the worker looks: nothing is ever made twice;
 * - an urgent report's task is due now, another's by tomorrow; a chat's within the clinic's day;
 * - the task closes by itself when the lab no longer lists the report as open or seen (the clinic
 *   booked a visit for it or closed it), when the chat has no unread message left or the set is reviewed; a task
 *   closed by hand stays closed until a new report or new unread messages;
 * - a lab that does not answer the photo sets leaves the photo tasks as they are (the reports and chats still sync);
 * - the lab is asked at most every SYNC_MINUTES, per clinic with the patient-app module on; a lab
 *   that does not answer changes nothing.
 * Never: change anything in the lab, or read a message's text into the task.
 */
import { db } from '../../db/index.js';
import { lab, LabError, LabUnavailable } from '../lab/client.js';
import { createTask } from '../tasks/tasks.js';
import { clinicLabActor } from './actor.js';
import { moduleOn } from './modules.js';

/** Five minutes: a report waits no longer than a phone call would, and the lab is asked 12 times an hour. */
export const SYNC_MINUTES = 5;

/** The kinds of problem the app offers, as the clinic's screens name them. */
export const INCIDENT_KINDS: Record<string, string> = {
    wire_poking: 'سیم آزاردهنده',
    bracket_loose: 'براکت کنده‌شده',
    band_loose: 'بند شل‌شده',
    elastic_lost: 'الاستیک گم‌شده',
    sore: 'زخم دهان',
    pain_swelling: 'درد و تورم',
    trauma: 'ضربه به دندان',
    appliance_broken: 'شکستن دستگاه',
};

interface LabIncident { id: number; account_id: number; patient_name: string; kind: string; severity: 'low' | 'urgent'; status: string; photo_id: number | null }
interface LabPatientRow { account_id: number; clinic_patient_id: number | null; name: string; unread_messages: number }
interface LabPhotoSet { id: number; account_id: number; patient_name?: string; review: string | null }

/** A task the sync wants open, by its reference. */
interface Wanted { ref: string; title: string; patientId: number | null; dueAt: Date; role: 'reception' | 'clinician'; link?: string }

const HANDLED = new Set(['scheduled', 'closed']);

/** The tasks the lab's current state calls for. Pure. */
export function wantedTasks(incidents: LabIncident[], patients: LabPatientRow[], now: Date, sets: LabPhotoSet[] = []): Wanted[] {
    const byAccount = new Map(patients.map((p) => [p.account_id, p]));
    const out: Wanted[] = [];
    for (const i of incidents) {
        if (HANDLED.has(i.status)) continue;
        const p = byAccount.get(i.account_id);
        const kind = INCIDENT_KINDS[i.kind] ?? i.kind;
        const name = i.patient_name || p?.name || 'بیمار اپلیکیشن';
        out.push({ ref: `incident:${i.id}`, title: `مشکل گزارش‌شده در اپلیکیشن: ${kind}${i.photo_id ? ' (با عکس)' : ''} — ${name}`, patientId: p?.clinic_patient_id ?? null, dueAt: i.severity === 'urgent' ? now : new Date(now.getTime() + 86400_000), role: 'reception' });
    }
    for (const p of patients) {
        if (p.unread_messages > 0) out.push({ ref: `messages:${p.account_id}`, title: `پیام بی‌پاسخ در اپلیکیشن بیمار — ${p.name}`, patientId: p.clinic_patient_id, dueAt: new Date(now.getTime() + 4 * 3600_000), role: 'reception' });
    }
    for (const s of sets) {
        if (s.review) continue;
        const p = byAccount.get(s.account_id);
        out.push({ ref: `photos:${s.id}`, title: `بازبینی عکس پیشرفت درمان — ${s.patient_name || p?.name || 'بیمار اپلیکیشن'}`, patientId: p?.clinic_patient_id ?? null, dueAt: new Date(now.getTime() + 86400_000), role: 'clinician', link: '/app/photos' });
    }
    return out;
}

/** One clinic: open what is wanted and not open, close the open ones no longer wanted. Result: tasks opened. */
async function syncClinic(clinicId: number, now: Date): Promise<number> {
    const actor = await clinicLabActor(clinicId);
    if (!actor) return 0;
    let incidents: LabIncident[];
    let patients: LabPatientRow[];
    try {
        [incidents, patients] = await Promise.all([lab(actor).get<{ incidents: LabIncident[] }>('/incidents?status=open').then((r) => r.incidents), lab(actor).get<{ patients: LabPatientRow[] }>('/patients').then((r) => r.patients)]);
    } catch (e) {
        if (e instanceof LabError || e instanceof LabUnavailable) return 0;
        throw e;
    }
    const sets = await lab(actor)
        .get<{ sets: LabPhotoSet[] }>('/photos/sets')
        .then((r) => r.sets)
        .catch((e) => {
            if (e instanceof LabError || e instanceof LabUnavailable) return null;
            throw e;
        });
    const wanted = wantedTasks(incidents, patients, now, sets ?? []);
    let open = await db().selectFrom('tasks').select(['id', 'source_ref']).where('clinic_id', '=', clinicId).where('source', '=', 'app').where('status', '=', 'open').execute();
    // Without the sets' answer the open photo tasks are neither wanted nor stale: leave them.
    if (!sets) open = open.filter((t) => !t.source_ref?.startsWith('photos:'));
    const openRefs = new Set(open.map((t) => t.source_ref));
    const patientIds = new Set((await db().selectFrom('patients').select('id').where('clinic_id', '=', clinicId).where('id', 'in', [0, ...wanted.map((w) => w.patientId ?? 0)]).execute()).map((p) => p.id));
    let made = 0;
    for (const w of wanted) {
        if (openRefs.has(w.ref)) continue;
        // A report or a photo set closed by hand is not reopened while the lab still lists it: the person decided.
        if ((w.ref.startsWith('incident:') || w.ref.startsWith('photos:')) && (await db().selectFrom('tasks').select('id').where('clinic_id', '=', clinicId).where('source_ref', '=', w.ref).executeTakeFirst())) continue;
        await createTask({ clinicId, title: w.title, patientId: w.patientId && patientIds.has(w.patientId) ? w.patientId : null, role: w.role, dueAt: w.dueAt, source: 'app', sourceRef: w.ref, link: w.link ?? null });
        made++;
    }
    const keep = new Set(wanted.map((w) => w.ref));
    const stale = open.filter((t) => t.source_ref && !keep.has(t.source_ref)).map((t) => t.id);
    if (stale.length) await db().updateTable('tasks').set({ status: 'done', done_at: now }).where('id', 'in', stale).execute();
    return made;
}

/**
 * The worker's step: every SYNC_MINUTES, each clinic with the patient-app module. Result: tasks
 * opened. Side effects: tasks opened and closed (source `app`).
 */
export async function syncAppTasks(now = new Date(), opts: { force?: boolean } = {}): Promise<number> {
    if (!opts.force && now.getMinutes() % SYNC_MINUTES !== 0) return 0;
    const clinics = await db().selectFrom('clinics').select('id').where('is_active', '=', 1).execute();
    let made = 0;
    for (const { id } of clinics) if (await moduleOn(id, 'app')) made += await syncClinic(id, now);
    return made;
}
