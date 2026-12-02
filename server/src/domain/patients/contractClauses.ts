/**
 * The contract engine's clause library (pricing stage 4, decisions/0187): each treatment's contract
 * and consent are the clauses of the layer that prints for it (services/contractLayers.ts, decisions/0230), in order, each shown only when its condition holds,
 * with merge fields filled from the record.
 *
 * Rules:
 * - a clause is versioned: a save is a new row of the same code, a signed page keeps the text it
 *   showed (generated.ts seals it), so editing a clause never changes what a patient signed;
 * - merge fields are picked from a fixed list (MERGE_FIELDS, plus `form.<key>` for the service's form
 *   answers), never typed free: a clause naming an unknown field is refused on save, so a page cannot
 *   pull data nobody chose to print;
 * - a page whose clauses need a value the record lacks (a minor's guardian, a national code) is not
 *   shown for signing: the desk is told what to fill first (the proposal's «بررسی پیش از ارسال»);
 * - every value is plain text; the page escapes it (generated.ts).
 * Never: read or write another clinic's clauses; change or delete a stored version.
 */
import { db, type Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { jalaliLabel, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { pricedTreatment } from '../services/treatmentPrice.js';
import { openPatient } from './patients.js';

export const CLAUSE_KINDS = { contract: 'قرارداد', consent: 'رضایت‌نامه' } as const;
export type ClauseKind = keyof typeof CLAUSE_KINDS;

/** The fields a clause may print, with the words the page editor shows. */
export const MERGE_FIELDS = {
    'patient.name': 'نام بیمار',
    'patient.national_code': 'کد ملی بیمار',
    'patient.age': 'سن بیمار',
    'guardian.name': 'نام ولی',
    'guardian.relation': 'نسبت ولی',
    clinic: 'نام مطب',
    doctor: 'پزشک',
    service: 'درمان',
    level: 'سطح درمان',
    total: 'مبلغ کل درمان',
    discount: 'تخفیف',
    'plan.count': 'تعداد قسط',
    'plan.first_due': 'سررسید نخستین قسط',
    today: 'تاریخ امروز',
} as const;

/**
 * When a clause shows. `extra:<key>` and `level:<key>` name an item of the service's price; a clause
 * whose item a service does not have simply never shows there.
 */
export const BASE_CONDITIONS = { always: 'همیشه', minor: 'بیمار زیر ۱۸ سال', adult: 'بیمار ۱۸ سال یا بیشتر', installments: 'پرداخت اقساطی', single_payment: 'پرداخت یکجا' } as const;

const FIELD_RE = /\{\{\s*([a-z][a-z0-9_.]{0,60})\s*\}\}/g;
const codeRe = /^[a-z][a-z0-9_]{0,39}$/;

/** The merge fields a clause's body names, in order, without repeats. Pure. */
export function fieldsOf(body: string): string[] {
    return [...new Set([...body.matchAll(FIELD_RE)].map((m) => m[1]))];
}

/** Whether `key` is a field a clause may print. Pure. */
export const knownField = (key: string) => key in MERGE_FIELDS || /^form\.[a-z][a-z0-9_]{0,39}$/.test(key);

/** Whether a condition key is well formed (its item is checked where a service uses it). Pure. */
export const knownCondition = (key: string) => key in BASE_CONDITIONS || /^(extra|level):[a-z][a-z0-9_]{0,39}$/.test(key);

/** What a condition looks at for one treatment. */
export interface ConditionFacts { age: number | null; installments: number; extras: string[]; level: string | null }

/** Whether a clause shows for these facts. An unknown age is neither minor nor adult. Pure. */
export function holds(condition: string, f: ConditionFacts): boolean {
    if (condition === 'always') return true;
    if (condition === 'minor') return f.age !== null && f.age < 18;
    if (condition === 'adult') return f.age !== null && f.age >= 18;
    if (condition === 'installments') return f.installments > 1;
    if (condition === 'single_payment') return f.installments <= 1;
    if (condition.startsWith('extra:')) return f.extras.includes(condition.slice(6));
    if (condition.startsWith('level:')) return f.level === condition.slice(6);
    return false;
}

/** A clause's body with its fields filled, and the fields that had no value. Pure. */
export function fill(body: string, values: Record<string, string | null>): { text: string; missing: string[] } {
    const missing: string[] = [];
    const text = body.replace(FIELD_RE, (_, key: string) => {
        const v = values[key];
        if (v === null || v === undefined || v === '') {
            missing.push(key);
            return '…';
        }
        return v;
    });
    return { text, missing };
}

/** One clause as the library shows it: its latest version. */
export interface Clause { code: string; version: number; kind: ClauseKind; title: string; body: string; condition: string; is_active: boolean }

/** The latest version of every clause of the clinic, by title. No side effects. */
export async function clinicClauses(clinicId: number, conn: Conn = db()): Promise<Clause[]> {
    const rows = await conn
        .selectFrom('contract_clauses as c')
        .selectAll()
        .where('c.clinic_id', '=', clinicId)
        .where(({ eb, selectFrom }) => eb('c.version', '=', selectFrom('contract_clauses as x').select((e) => e.fn.max('x.version').as('v')).whereRef('x.clinic_id', '=', 'c.clinic_id').whereRef('x.code', '=', 'c.code')))
        .orderBy('c.title')
        .execute();
    return rows.map((r) => ({ code: r.code, version: r.version, kind: r.kind as ClauseKind, title: r.title, body: r.body, condition: r.condition_key, is_active: !!r.is_active }));
}

const clauseSchema = z.object({
    code: z.string().regex(codeRe).nullish(),
    kind: z.enum(Object.keys(CLAUSE_KINDS) as [ClauseKind, ...ClauseKind[]]),
    title: z.string().trim().min(2, 'عنوان بند را بنویسید.').max(120),
    body: z.string().trim().min(10, 'متن بند کوتاه است.').max(4000, 'متن بند بیش از حد بلند است.'),
    condition: z.string().refine(knownCondition, 'این شرط شناخته نیست.').default('always'),
    is_active: z.boolean().default(true),
});

/**
 * Add a clause (no `code`) or save a new version of one. Result: its code. Nothing is saved when
 * nothing changed. Errors: 422 on `body` for an unknown merge field, 404 for a code the clinic does
 * not have. Side effect: audit `contract_clause.saved` (code and version, not the text).
 */
export async function saveClause(user: AuthUser, input: unknown): Promise<string> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(clauseSchema, input);
    const unknown = fieldsOf(v.body).filter((f) => !knownField(f));
    if (unknown.length) throw ValidationError.of('body', `این فیلدها شناخته نیستند: ${unknown.join('، ')}`);
    const current = v.code ? (await clinicClauses(clinicId)).find((c) => c.code === v.code) : undefined;
    if (v.code && !current) throw new HttpError(404);
    const same = current && current.kind === v.kind && current.title === v.title && current.body === v.body && current.condition === v.condition && current.is_active === v.is_active;
    if (current && same) return current.code;
    const code = current?.code ?? (await freshCode(clinicId));
    const version = (current?.version ?? 0) + 1;
    await db().insertInto('contract_clauses').values({ clinic_id: clinicId, code, version, kind: v.kind, title: v.title, body: v.body, condition_key: v.condition, is_active: v.is_active ? 1 : 0, created_by: user.id }).execute();
    await audit('contract_clause.saved', { type: 'clinic', id: clinicId }, { code, version, kind: v.kind, active: v.is_active });
    return code;
}

/** A code not used yet by the clinic: `c1`, `c2`… (keys are never shown, so renaming never breaks a service). */
async function freshCode(clinicId: number): Promise<string> {
    const r = await db().selectFrom('contract_clauses').select((eb) => eb.fn.count<number>('code').distinct().as('n')).where('clinic_id', '=', clinicId).executeTakeFirstOrThrow();
    let n = Number(r.n) + 1;
    const used = new Set((await db().selectFrom('contract_clauses').select('code').where('clinic_id', '=', clinicId).execute()).map((x) => x.code));
    while (used.has(`c${n}`)) n++;
    return `c${n}`;
}

/** What a treatment's page prints: its clauses filled, the clause versions used, and what was missing. */
export interface ContractTerms { terms: string[]; clauses: Array<{ code: string; version: number }>; missing: string[] }

/**
 * The terms of one treatment's contract or consent from a clause list (the layer that prints,
 * services/contractLayers.ts), or null for an empty list (the clinic's wording prints then,
 * documentTexts.ts). No side effects.
 */
export async function treatmentTerms(clinicId: number, treatmentId: number, kind: ClauseKind, list: string[]): Promise<ContractTerms | null> {
    if (!list.length) return null;
    const library = new Map((await clinicClauses(clinicId)).filter((c) => c.is_active && c.kind === kind).map((c) => [c.code, c]));
    const chosen = list.map((code) => library.get(code)).filter((c): c is Clause => !!c);
    const { values, facts } = await contractValues(clinicId, treatmentId);
    const shown = chosen.filter((c) => holds(c.condition, facts));
    const missing = new Set<string>();
    const terms = shown.map((c) => {
        const f = fill(c.body, values);
        f.missing.forEach((m) => missing.add(m));
        return f.text;
    });
    return { terms, clauses: shown.map((c) => ({ code: c.code, version: c.version })), missing: [...missing] };
}

/** The label of a missing field for the desk: the list's words, or «پاسخ فرم: <key>». */
export const fieldLabel = (key: string) => (MERGE_FIELDS as Record<string, string>)[key] ?? `پاسخ فرم «${key.replace(/^form\./, '')}»`;

const fa = (n: number) => n.toLocaleString('fa-IR');
const faDay = (d: string) => jalaliLabel(d).replace(/\d/g, (x) => '۰۱۲۳۴۵۶۷۸۹'[Number(x)]);

/** Every merge field's value for one treatment (null when the record has none), and the condition facts. */
async function contractValues(clinicId: number, treatmentId: number): Promise<{ values: Record<string, string | null>; facts: ConditionFacts }> {
    const t = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .innerJoin('patients as p', 'p.id', 't.patient_id')
        .innerJoin('clinics as c', 'c.id', 't.clinic_id')
        .leftJoin('staff as st', 'st.id', 't.clinician_id')
        .leftJoin('users as u', 'u.id', 'st.user_id')
        .select(['t.id', 't.patient_id', 't.form_data', 's.name as service', 'p.first_name', 'p.last_name', 'p.national_code', 'p.birth_date', 'c.name as clinic', 'u.name as doctor'])
        .where('t.id', '=', treatmentId)
        .where('t.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!t) throw new HttpError(404);
    const priced = await pricedTreatment(db(), clinicId, treatmentId);
    // The legal guardian first, then the primary companion (decisions/0200).
    const guardian = await db().selectFrom('guardians').select(['name', 'relation']).where('patient_id', '=', t.patient_id).where('clinic_id', '=', clinicId).orderBy('is_legal', 'desc').orderBy('is_primary', 'desc').orderBy('id').executeTakeFirst();
    const installments = await db()
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as pl', 'pl.id', 'i.plan_id')
        .select(['i.due_on', 'pl.total'])
        .where('pl.treatment_id', '=', treatmentId)
        .where('pl.clinic_id', '=', clinicId)
        .where('pl.status', '!=', 'cancelled')
        .orderBy('i.due_on')
        .execute();
    const age = t.birth_date ? ageOn(t.birth_date, localDate()) : null;
    const frozen = priced?.frozen ?? null;
    const total = frozen?.total ?? (installments.length ? Number(installments[0].total) : priced?.level?.amount ?? 0);
    const form = readJson<Record<string, unknown>>(t.form_data, {});
    const values: Record<string, string | null> = {
        'patient.name': `${t.first_name} ${t.last_name}`.trim(),
        'patient.national_code': openPatient({ national_code: t.national_code }).national_code ?? null,
        'patient.age': age === null ? null : fa(age),
        'guardian.name': guardian?.name ?? null,
        'guardian.relation': guardian?.relation ?? null,
        clinic: t.clinic,
        doctor: t.doctor ?? null,
        service: t.service,
        level: priced?.level?.label ?? null,
        total: total ? `${fa(total)} ریال` : null,
        discount: frozen?.discount ? `${fa(frozen.discount)} ریال` : 'ندارد',
        'plan.count': installments.length ? fa(installments.length) : null,
        'plan.first_due': installments.length ? faDay(String(installments[0].due_on)) : null,
        today: faDay(localDate()),
        ...Object.fromEntries(Object.entries(form).map(([k, v]) => [`form.${k}`, formValue(v)])),
    };
    const extras = (frozen?.lines ?? []).filter((l) => l.kind === 'extra' && l.qty > 0).map((l) => l.key);
    return { values, facts: { age, installments: installments.length, extras, level: priced?.level?.key ?? null } };
}

/** A form answer as plain text: yes/no in words, lists joined. */
function formValue(v: unknown): string | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'boolean') return v ? 'بله' : 'خیر';
    if (Array.isArray(v)) return v.map(String).join('، ');
    return String(v);
}

/** Whole years between a birth date and a day, both YYYY-MM-DD. Pure. */
export function ageOn(birth: string, today: string): number {
    const [by, bm, bd] = birth.split('-').map(Number);
    const [ty, tm, td] = today.split('-').map(Number);
    return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}
