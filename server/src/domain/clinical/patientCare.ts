/**
 * What a signed session tells the patient (phase 2.7, decisions/0063): the actions the doctor signed
 * become the patient's care instructions («دستورها», decisions/0020), and for an aligner patient in the
 * app, the set and its change interval become the app's change reminders (the lab's plan,
 * docs/lab-api.md).
 *
 * Rules:
 * - only a signature writes here, never a draft: the patient reads only what the doctor signed;
 * - one instruction per care topic (braces, wire, elastic, aligner, retainer, mini-screw): a later
 *   signature on a topic replaces its earlier text, a debond retires the braces, wire and elastic
 *   ones; instructions the staff wrote by hand are never touched;
 * - the texts are built from the signed values in the catalogue's own words, never from free text;
 * - the clinic's record is written in the signature's transaction; the app hears after the commit,
 *   and a failure there never undoes the signature: it leaves the doctor a task to resend.
 * Never: send anything for another clinic's patient, or put clinical text in logs or audit data.
 */
import { inBackground } from '../../lib/background.js';
import { afterCommit, db, type Tx } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { localDate } from '../../lib/time.js';
import { labActorFor } from '../app/actor.js';
import { instructionsOf, MAX_INSTRUCTIONS, type Instruction } from '../app/instructions.js';
import type { AuthUser } from '../identity/users.js';
import { lab } from '../lab/client.js';
import { createTask } from '../tasks/tasks.js';
import type { ActionDef } from './catalogue.js';
import { wordsOf, type Words } from './sentence.js';

/** One signed action, read with the catalogue version it was written with. */
export interface SignedAction {
    code: string;
    def: ActionDef | undefined;
    details: Record<string, unknown>;
}

type Topic = 'braces' | 'wire' | 'elastic' | 'aligner' | 'retainer' | 'tad';

/** The care topic each starting action speaks to; actions without one (exam, IPR, note) tell the patient nothing. */
const TOPIC_OF: Record<string, Topic> = { bond: 'braces', rebond: 'braces', band: 'braces', wire: 'wire', elastic: 'elastic', aligner: 'aligner', debond: 'retainer', tad: 'tad' };
/** A debond ends the fixed appliance: its instructions no longer apply. */
const RETIRED_BY: Partial<Record<string, Topic[]>> = { debond: ['braces', 'wire', 'elastic'] };

/** The patient's text for one topic, from the signed values. The wording was written for a patient, not a clinician. */
const TEXTS: Record<Topic, (w: Words, d: Record<string, unknown>) => Instruction> = {
    braces: () => ({
        title: 'مراقبت از براکت‌ها',
        body: 'غذاهای سفت و چسبناک (آجیل، آدامس، تافی، یخ) نخورید و میوهٔ سفت را خرد کنید. بعد از هر وعده مسواک بزنید. اگر براکتی شل شد یا سیمی آزار داد، از اپلیکیشن خبر بدهید.',
    }),
    wire: (w) => ({
        title: 'سیم تازه',
        body: `سیم ${[w('size'), w('material')].filter(Boolean).join(' ')} گذاشته شد. دو سه روز اول کمی درد و حساسیت طبیعی است؛ غذای نرم بخورید. اگر سر سیم به گونه فرو رفت، از اپلیکیشن خبر بدهید.`,
    }),
    elastic: (w, d) => ({
        title: 'کش (الاستیک)',
        body: `کش ${[w('pattern'), w('side') && `سمت ${w('side')}`].filter(Boolean).join(' ')} را ${d.hours ? `روزی ${w('hours')} ساعت` : 'طبق گفتهٔ پزشک'} بپوشید. فقط برای غذا خوردن و مسواک بردارید و هر بار کش تازه بگذارید.`,
    }),
    aligner: (w, d) => ({
        title: 'الاینر',
        body: `ست ${lastSet(d) ?? w('set')} را روزی ۲۲ ساعت بپوشید${d.change_days ? ` و هر ${w('change_days')} روز به ست بعدی بروید` : ''}. برای غذا خوردن بردارید و پیش از گذاشتن، دندان‌ها را مسواک بزنید.`,
    }),
    retainer: (w, d) => ({
        title: 'نگهدارنده',
        body: d.retainer === 'none' ? 'درمان ثابت تمام شد. برای ویزیت‌های کنترل طبق نوبت بیایید.' : `نگهدارندهٔ ${w('retainer')}${w('wear') ? ` (${w('wear')})` : ''} را طبق گفتهٔ پزشک بپوشید؛ بدون نگهدارنده دندان‌ها جابه‌جا می‌شوند.`,
    }),
    tad: () => ({
        title: 'مینی‌اسکرو',
        body: 'اطراف مینی‌اسکرو را آرام مسواک بزنید و با دهان‌شویه تمیز نگه دارید. اگر لق شد یا درد بیشتر شد، از اپلیکیشن خبر بدهید.',
    }),
};

/** The last aligner set handed over: set + sets_given − 1. */
function lastSet(d: Record<string, unknown>): number | null {
    return typeof d.set === 'number' ? d.set + (typeof d.sets_given === 'number' ? d.sets_given - 1 : 0) : null;
}

/**
 * Write the signed actions into the patient's instructions, inside the signature's transaction, and
 * have the app hear after the commit. Inputs: the signer, the patient, the signed actions in order and
 * the session's day (the app's aligner reminders count from it). Side effects: `patient_instructions`
 * rows by topic; after commit, started and not awaited (lib/background.ts), the lab's instructions and plan for a patient in the app (decisions/0063).
 */
export async function applyCare(tx: Tx, user: AuthUser, patientId: number, actions: SignedAction[], day: string): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const written = new Map<Topic, Instruction>();
    const retired = new Set<Topic>();
    for (const a of actions) {
        for (const t of RETIRED_BY[a.code] ?? []) {
            retired.add(t);
            written.delete(t);
        }
        const topic = TOPIC_OF[a.code];
        if (topic && a.def) written.set(topic, TEXTS[topic](wordsOf(a.def, a.details), a.details));
    }
    const aligner = [...actions].reverse().find((a) => a.code === 'aligner');
    if (!written.size && !retired.size) return;
    await replaceTopics(tx, clinicId, patientId, written, retired, user.id);
    // Not awaited by the signature (review 2026-11-15): the lab may take its whole timeout; a failure leaves a task.
    afterCommit(() => inBackground('signed care to the app', () => tellApp(user, patientId, aligner ? { set: lastSet(aligner.details), days: aligner.details.change_days, day } : null)));
}

async function replaceTopics(tx: Tx, clinicId: number, patientId: number, written: Map<Topic, Instruction>, retired: Set<Topic>, by: number): Promise<void> {
    const gone = [...new Set([...written.keys(), ...retired])];
    await tx.deleteFrom('patient_instructions').where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('source', 'in', gone).execute();
    const rows = await tx.selectFrom('patient_instructions').select(['position']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).execute();
    // The lab keeps at most MAX_INSTRUCTIONS; the staff's own rows come first, so a full list takes no more.
    const room = Math.max(0, MAX_INSTRUCTIONS - rows.length);
    let position = rows.reduce((m, r) => Math.max(m, r.position + 1), 0);
    const values = [...written].slice(0, room).map(([source, x]) => ({ clinic_id: clinicId, patient_id: patientId, title: x.title, body: x.body, source, position: position++, created_by: by }));
    if (values.length) await tx.insertInto('patient_instructions').values(values).execute();
}

/**
 * After the commit: the patient's whole list to the lab, and an aligner's set and interval into the
 * app's plan. A failure leaves the doctor a task; nothing is retried by itself, since the list is sent
 * whole and the staff's next save sends it again.
 */
async function tellApp(user: AuthUser, patientId: number, aligner: { set: number | null; days: unknown; day: string } | null): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const p = await db().selectFrom('patients').select(['id', 'first_name', 'last_name', 'app_account_id', 'app_doctor_user_id', 'app_treatment_type']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p?.app_account_id) return;
    try {
        const client = lab(await labActorFor(user, p));
        await client.put(`/patients/${p.app_account_id}/instructions`, { instructions: await instructionsOf(clinicId, p.id) });
        if (aligner?.set && p.app_treatment_type === 'aligner') {
            const { plan } = await client.get<{ plan: Record<string, unknown> | null }>(`/patients/${p.app_account_id}`);
            const days = typeof aligner.days === 'number' ? { aligner_days: aligner.days } : {};
            await client.put(`/patients/${p.app_account_id}/plan`, { ...(plan ?? {}), treatment_type: 'aligner', stage_anchor: aligner.set, stage_anchor_date: aligner.day || localDate(), ...days });
        }
    } catch (err) {
        logger.warn({ status: (err as { status?: number }).status }, 'signed care did not reach the patient app');
        await createTask({ clinicId, patientId: p.id, staffId: user.clinic!.staffId, source: 'manual', title: `ارسال دستورها به اپلیکیشن: ${`${p.first_name} ${p.last_name}`.trim()}`, body: 'دستورهای جلسهٔ امضاشده به اپلیکیشن بیمار نرسید. در پروندهٔ بیمار بخش دستورها را یک بار دیگر ذخیره کنید.', createdBy: user.id });
    }
}
