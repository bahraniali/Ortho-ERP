/**
 * «نظرسنجی» and «معرفی دوستان» (phase 9.7, decisions/0112): after a visit, a patient is asked once in
 * a while how it went; a happy patient is offered a link to introduce a friend, whose details become
 * a lead in «متقاضیان» with the patient as the one who referred them.
 *
 * Rules it guarantees:
 * - a survey goes after a completed visit, at most once per patient every `interval_days` (policy
 *   `survey.after`, off switches it off), never twice for one visit;
 * - a survey link (`/s/<id>.<signature>`) opens for SURVEY_DAYS and is answered once;
 * - a score at or under LOW_SCORE is a call task for the manager (the clinic's `survey_low` setting, owner by
 *   default; decisions/0300: someone owns it and closes it, a notification nobody closed did not), so a bad
 *   visit is heard and answered the same day; the task names no comment, which stays sealed on «نظرسنجی‌ها»;
 * - a referral link (`/i/<patient>.<signature>`) never shows anything about the patient but their
 *   first name; a friend's mobile with an open lead does not make a second one (recordExternalLead);
 * - the comment is sealed (patients write about their health).
 * Never: show a patient's answers to another patient, or put the comment in audit data.
 */
import { config } from '../../config.js';
import { db, transaction, type Conn } from '../../db/index.js';
import { linkSignatureValid, open, seal, signLink } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { normalizeMobile } from '../../lib/text.js';
import { addDays, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { notificationRule, notify } from '../notifications/notify.js';
import { eventTaskSetting } from '../tasks/eventTasks.js';
import { createTask } from '../tasks/tasks.js';
import { policy } from '../policies/policies.js';
import { recordExternalLead } from './leads.js';

/** A week to answer: long enough for a busy parent, short enough that the visit is still remembered. */
export const SURVEY_DAYS = 7;
/** 3 of 5 or less is a visit to hear about (development team's choice 2026-10-31; to review). */
export const LOW_SCORE = 3;

const signed = (kind: string, id: number) => `${id}.${signLink(`${kind}.${id}`)}`;
function idFrom(kind: string, token: string): number {
    const [id, tag] = token.split('.');
    if (!/^\d+$/.test(id ?? '') || !tag || !linkSignatureValid(`${kind}.${id}`, tag)) throw new HttpError(404);
    return Number(id);
}

export const surveyLink = (id: number) => `${config.appUrl}/s/${signed('survey', id)}`;
export const referralLink = (patientId: number) => `${config.appUrl}/i/${signed('referral', patientId)}`;

/**
 * The worker's step for one clinic: a survey for each patient whose visit completed yesterday or
 * today and who had none in the clinic's interval. Result: surveys sent.
 */
export async function sendSurveys(clinicId: number, today: IsoDate = localDate()): Promise<number> {
    const rule = await policy(clinicId, 'survey.after');
    if (rule.mode === 'off' || !(await notificationRule(clinicId, 'survey.requested')).enabled) return 0;
    const visits = await db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .select(['a.id', 'a.patient_id', 'p.first_name', 'p.last_name'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.status', '=', 'completed')
        .where('a.day', '>=', addDays(today, -1))
        .where('a.day', '<=', today)
        .where((eb) => eb.not(eb.exists(eb.selectFrom('surveys as s').select('s.id').whereRef('s.patient_id', '=', 'a.patient_id').where('s.created_at', '>', zonedInstant(addDays(today, -rule.interval_days), 0)))))
        .orderBy('a.id')
        .execute();
    const clinic = await db().selectFrom('clinics').select('name').where('id', '=', clinicId).executeTakeFirstOrThrow();
    let sent = 0;
    const seen = new Set<number>();
    for (const v of visits) {
        if (seen.has(v.patient_id)) continue;
        seen.add(v.patient_id);
        const r = await db().insertInto('surveys').values({ clinic_id: clinicId, patient_id: v.patient_id, appointment_id: v.id, expires_at: new Date(Date.now() + SURVEY_DAYS * 86400_000) }).executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await notify({ clinicId, event: 'survey.requested', patientId: v.patient_id, words: { first_name: v.first_name, name: `${v.first_name} ${v.last_name}`.trim(), clinic: clinic.name, link: surveyLink(id) }, url: `/patients/${v.patient_id}`, key: `survey:${id}` });
        sent++;
    }
    return sent;
}

async function surveyRow(conn: Conn, token: string) {
    const s = await conn.selectFrom('surveys as s').innerJoin('patients as p', 'p.id', 's.patient_id').innerJoin('clinics as c', 'c.id', 's.clinic_id').select(['s.id', 's.clinic_id', 's.patient_id', 's.score', 's.answered_at', 's.expires_at', 'p.first_name', 'p.last_name', 'c.name as clinic']).where('s.id', '=', idFrom('survey', token)).executeTakeFirst();
    if (!s) throw new HttpError(404);
    return s;
}

/** The survey page: its state, the first name and the clinic; once answered well, the referral link. */
export async function surveyView(token: string) {
    const s = await surveyRow(db(), token);
    const state = s.answered_at ? 'answered' : s.expires_at.getTime() < Date.now() ? 'expired' : 'open';
    return { state, clinic: s.clinic, first_name: s.first_name, referral: state === 'answered' && (s.score ?? 0) > LOW_SCORE ? referralLink(s.patient_id) : null };
}

const answerSchema = z.object({ score: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).nullable().optional().transform((v) => v || null) });

/**
 * The patient answers, once. Throws ValidationError (`score`, `form` when closed). Side effects: a call
 * task for the manager for a low score (`survey:<id>:low`), audit `survey.answered` (the score only).
 */
export async function answerSurvey(token: string, input: unknown): Promise<void> {
    const a = parse(answerSchema, input);
    await transaction(async (tx) => {
        const s = await surveyRow(tx, token);
        if (s.answered_at) throw ValidationError.of('form', 'این نظرسنجی قبلاً پاسخ داده شده است.');
        if (s.expires_at.getTime() < Date.now()) throw ValidationError.of('form', 'مهلت این نظرسنجی تمام شده است.');
        await tx.updateTable('surveys').set({ score: a.score, comment: seal(a.comment), answered_at: new Date() }).where('id', '=', s.id).execute();
        if (a.score <= LOW_SCORE) await unhappyTask(tx, s, a.score);
        await audit('survey.answered', { type: 'patient', id: s.patient_id }, { survey: s.id, score: a.score }, tx);
    });
}

/** The manager's call task for an unhappy answer, when the clinic keeps it on; once per survey. */
async function unhappyTask(conn: Conn, s: { id: number; clinic_id: number; patient_id: number; first_name: string; last_name: string }, score: number): Promise<void> {
    const setting = await eventTaskSetting(s.clinic_id, 'survey_low', conn);
    if (!setting.enabled) return;
    await createTask(
        {
            clinicId: s.clinic_id,
            kind: 'front',
            category: 'call',
            title: `تماس با ${`${s.first_name} ${s.last_name}`.trim()}: نظر ناراضی (${score.toLocaleString('fa-IR')} از ۵)`,
            body: 'نظر بیمار را در «نظرسنجی‌ها» بخوانید و با او تماس بگیرید.',
            patientId: s.patient_id,
            role: setting.role,
            dueAt: zonedInstant(localDate(), 20 * 60),
            source: 'data',
            sourceRef: `survey:${s.id}:low`,
            link: `/patients/${s.patient_id}`,
        },
        conn,
    );
}

/** The referral page: the clinic and the patient's first name only. 404 for a bad link. */
export async function referralView(token: string) {
    const p = await db().selectFrom('patients as p').innerJoin('clinics as c', 'c.id', 'p.clinic_id').select(['p.first_name', 'c.name as clinic', 'c.is_active']).where('p.id', '=', idFrom('referral', token)).executeTakeFirst();
    if (!p || !p.is_active) throw new HttpError(404);
    return { clinic: p.clinic, first_name: p.first_name };
}

const friendSchema = z.object({
    name: z.string().trim().min(2).max(160),
    mobile: z.string().transform((v) => normalizeMobile(v) ?? '').refine((v) => v !== '', 'شماره موبایل معتبر نیست.'),
    interest: z.string().trim().max(300).nullable().optional().transform((v) => v || null),
});

/**
 * A friend leaves their details from a referral link: a lead with source «معرفی», the referring
 * patient recorded. Result: the lead's id. Side effects: the lead (recordExternalLead's audit).
 */
export async function referFriend(token: string, input: unknown): Promise<number> {
    const patientId = idFrom('referral', token);
    const f = parse(friendSchema, input);
    const p = await db().selectFrom('patients').select(['clinic_id', 'first_name', 'last_name']).where('id', '=', patientId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    const leadId = await recordExternalLead(p.clinic_id, { ref: `referral:${patientId}:${f.mobile}`, name: f.name, mobile: f.mobile, source: 'referral', interest: f.interest ?? `معرفی‌شده از طرف ${p.first_name} ${p.last_name}`.trim(), status: 'new', followStatus: false });
    await db().updateTable('leads').set({ referred_by_patient_id: patientId }).where('id', '=', leadId).where('referred_by_patient_id', 'is', null).execute();
    return leadId;
}

/** «نظرسنجی»: the average and count of the last 90 days and the latest answers, comments opened. */
export async function surveyReport(clinicId: number, today: IsoDate = localDate()) {
    const since = zonedInstant(addDays(today, -90), 0);
    const rows = await db()
        .selectFrom('surveys as s')
        .innerJoin('patients as p', 'p.id', 's.patient_id')
        .select(['s.id', 's.patient_id', 's.score', 's.comment', 's.answered_at', 's.created_at', 'p.first_name', 'p.last_name'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.created_at', '>=', since)
        .orderBy('s.id', 'desc')
        .limit(300)
        .execute();
    const answered = rows.filter((r) => r.score !== null);
    const referred = await db().selectFrom('leads').select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.sum<number>(eb.case().when('status', '=', 'won').then(1).else(0).end()).as('won')]).where('clinic_id', '=', clinicId).where('referred_by_patient_id', 'is not', null).where('created_at', '>=', since).executeTakeFirstOrThrow();
    return {
        sent: rows.length,
        answered: answered.length,
        average: answered.length ? Math.round((answered.reduce((a, r) => a + (r.score ?? 0), 0) / answered.length) * 10) / 10 : null,
        referrals: { leads: Number(referred.n), won: Number(referred.won ?? 0) },
        latest: answered.slice(0, 50).map((r) => ({ id: r.id, patient_id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim(), score: r.score!, comment: open(r.comment), answered_at: r.answered_at })),
    };
}
