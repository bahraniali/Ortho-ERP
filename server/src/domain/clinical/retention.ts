/**
 * «نگهدارنده و فراخوان بلندمدت» (phase 9.3, decisions/0108): after the braces or aligners come off,
 * what the patient wears on each jaw and when they come back to have it checked.
 *
 * Rules it guarantees:
 * - one open plan per patient; starting a new one closes the old;
 * - a check is due `months[i]` months after the start (the clinic's schedule, policy
 *   `retention.schedule`, editable per plan); a check is either done or skipped, once;
 * - the worker reminds the patient `days` before each due check (`retention.recall`, the rule's
 *   number, key `retention:<plan>:<seq>`); a check already done or skipped is never reminded.
 * Never: book a visit by itself; the patient or reception books it.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, addMonths, isIsoDate, jalaliLabel, localDate, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { notificationRule, notify } from '../notifications/notify.js';
import { policy } from '../policies/policies.js';
import { portalAddress } from '../portal/patientLinks.js';

/** What a jaw wears. `none` keeps a jaw without a retainer explicit, not forgotten. */
export const RETAINER_KINDS = { fixed: 'ثابت (سیم پشت دندان)', removable: 'متحرک (هاولی)', clear: 'شفاف (وکیوم)', none: 'ندارد' } as const;
export type RetainerKind = keyof typeof RETAINER_KINDS;
const kinds = Object.keys(RETAINER_KINDS) as [RetainerKind, ...RetainerKind[]];

const planSchema = z.object({
    upper_kind: z.enum(kinds),
    lower_kind: z.enum(kinds),
    started_on: z.string().refine((v) => isIsoDate(v), 'تاریخ معتبر نیست.'),
    months: z.array(z.number().int().min(1).max(120)).min(1).max(12).optional(),
    note: z.string().trim().max(500).nullable().optional(),
    treatment_id: z.number().int().positive().nullable().optional(),
});

/** One check of a plan, with its state. */
export interface RetentionCheck {
    seq: number;
    months: number;
    due_on: IsoDate;
    status: 'done' | 'skipped' | 'due';
    done_on: IsoDate | null;
}

/** The checks of a plan from its start and schedule, with the ones already done or skipped. Pure. */
export function checksOf(startedOn: IsoDate, months: number[], marked: Map<number, { status: string; done_on: IsoDate }>): RetentionCheck[] {
    return [...months].sort((a, b) => a - b).map((m, seq) => {
        const mark = marked.get(seq);
        return { seq, months: m, due_on: addMonths(startedOn, m), status: mark ? (mark.status as 'done' | 'skipped') : 'due', done_on: mark?.done_on ?? null };
    });
}

const isoOf = (v: unknown): IsoDate => (v instanceof Date ? localDate(v) : String(v).slice(0, 10)) as IsoDate;

async function marksOf(conn: Conn, planIds: number[]) {
    const out = new Map<number, Map<number, { status: string; done_on: IsoDate }>>();
    if (!planIds.length) return out;
    for (const r of await conn.selectFrom('retention_checks').selectAll().where('plan_id', 'in', planIds).execute()) {
        if (!out.has(r.plan_id)) out.set(r.plan_id, new Map());
        out.get(r.plan_id)!.set(r.seq, { status: r.status, done_on: isoOf(r.done_on) });
    }
    return out;
}

/** The patient's open plan with its checks, for the record's card; null when none. */
export async function retentionOf(clinicId: number, patientId: number) {
    const p = await db().selectFrom('retention_plans').selectAll().where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('ended_at', 'is', null).orderBy('id', 'desc').executeTakeFirst();
    if (!p) return null;
    const months = readJson<number[]>(p.months, []);
    const marks = (await marksOf(db(), [p.id])).get(p.id) ?? new Map();
    return { id: p.id, upper_kind: p.upper_kind, lower_kind: p.lower_kind, started_on: isoOf(p.started_on), note: p.note, months, checks: checksOf(isoOf(p.started_on), months, marks) };
}

/**
 * «شروع نگهدارنده»: open a plan for the patient, closing the open one. Months default to the clinic's
 * schedule. Throws 404, ValidationError. Side effects: audit `retention.started`.
 */
export async function startRetention(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(planSchema, input);
    const months = v.months ?? (await policy(clinicId, 'retention.schedule')).months;
    return transaction(async (tx) => {
        const p = await tx.selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!p) throw new HttpError(404);
        if (v.treatment_id) {
            const t = await tx.selectFrom('patient_treatments').select('id').where('id', '=', v.treatment_id).where('patient_id', '=', patientId).executeTakeFirst();
            if (!t) throw ValidationError.of('treatment_id', 'این درمان از این بیمار نیست.');
        }
        await tx.updateTable('retention_plans').set({ ended_at: new Date() }).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('ended_at', 'is', null).execute();
        const r = await tx
            .insertInto('retention_plans')
            .values({ clinic_id: clinicId, patient_id: patientId, treatment_id: v.treatment_id ?? null, upper_kind: v.upper_kind, lower_kind: v.lower_kind, started_on: v.started_on, months: JSON.stringify([...new Set(months)].sort((a, b) => a - b)), note: v.note || null, created_by: user.id })
            .executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await audit('retention.started', { type: 'patient', id: patientId }, { plan: id, upper: v.upper_kind, lower: v.lower_kind }, tx);
        return id;
    });
}

async function planOf(conn: Conn, clinicId: number, planId: number) {
    const p = await conn.selectFrom('retention_plans').selectAll().where('id', '=', planId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    return p;
}

/**
 * Mark one check done (the patient came) or skipped. Throws 404, ValidationError `seq` for a check
 * not in the plan or already marked. Side effects: audit `retention.check`.
 */
export async function markCheck(user: AuthUser, planId: number, seq: number, status: 'done' | 'skipped'): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const p = await planOf(tx, clinicId, planId);
        if (p.ended_at) throw ValidationError.of('seq', 'این برنامهٔ نگهدارنده بسته شده است.');
        if (!Number.isInteger(seq) || seq < 0 || seq >= readJson<number[]>(p.months, []).length) throw ValidationError.of('seq', 'این نوبت کنترل در برنامه نیست.');
        const had = await tx.selectFrom('retention_checks').select('seq').where('plan_id', '=', planId).where('seq', '=', seq).executeTakeFirst();
        if (had) throw ValidationError.of('seq', 'این نوبت کنترل قبلاً ثبت شده است.');
        await tx.insertInto('retention_checks').values({ plan_id: planId, seq, status, done_on: localDate(), by_user: user.id }).execute();
        await audit('retention.check', { type: 'patient', id: p.patient_id }, { plan: planId, seq, status }, tx);
    });
}

/** «پایان نگهدارنده»: close the plan; no more recalls. Side effects: audit `retention.ended`. */
export async function endRetention(user: AuthUser, planId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const p = await planOf(db(), clinicId, planId);
    await db().updateTable('retention_plans').set({ ended_at: new Date() }).where('id', '=', planId).where('ended_at', 'is', null).execute();
    await audit('retention.ended', { type: 'patient', id: p.patient_id }, { plan: planId });
}

/** One due check across the clinic, for «پیگیری بیماران». */
export interface DueCheck extends RetentionCheck {
    plan_id: number;
    patient_id: number;
    name: string;
    first_name: string;
    mobile: string | null;
}

/** Open plans' checks not done or skipped and due by `until`, the earliest first. */
export async function dueChecks(clinicId: number, until: IsoDate, conn: Conn = db()): Promise<DueCheck[]> {
    const plans = await conn
        .selectFrom('retention_plans as r')
        .innerJoin('patients as p', 'p.id', 'r.patient_id')
        .select(['r.id', 'r.started_on', 'r.months', 'p.id as patient_id', 'p.first_name', 'p.last_name', 'p.mobile'])
        .where('r.clinic_id', '=', clinicId)
        .where('r.ended_at', 'is', null)
        .execute();
    const marks = await marksOf(conn, plans.map((p) => p.id));
    const out: DueCheck[] = [];
    for (const p of plans) {
        for (const c of checksOf(isoOf(p.started_on), readJson<number[]>(p.months, []), marks.get(p.id) ?? new Map())) {
            if (c.status === 'due' && c.due_on <= until) out.push({ ...c, plan_id: p.id, patient_id: p.patient_id, name: `${p.first_name} ${p.last_name}`.trim(), first_name: p.first_name, mobile: p.mobile });
        }
    }
    return out.sort((a, b) => a.due_on.localeCompare(b.due_on));
}

/**
 * The worker's step for one clinic: remind each patient the rule's days before a check is due.
 * Overdue checks are reminded too, once, so a plan started late still calls the patient.
 * Result: notification rows written.
 */
export async function remindRetention(clinicId: number, today: IsoDate = localDate()): Promise<number> {
    const rule = await notificationRule(clinicId, 'retention.recall');
    if (!rule.enabled) return 0;
    const phone = (await db().selectFrom('clinics').select('phone').where('id', '=', clinicId).executeTakeFirstOrThrow()).phone ?? '';
    let made = 0;
    for (const c of await dueChecks(clinicId, addDays(today, rule.param ?? 7))) {
        const words = { first_name: c.first_name, name: c.name, due: jalaliLabel(c.due_on), link: portalAddress(), phone };
        made += await notify({ clinicId, event: 'retention.recall', patientId: c.patient_id, words, url: `/patients/${c.patient_id}`, key: `retention:${c.plan_id}:${c.seq}` });
    }
    return made;
}
