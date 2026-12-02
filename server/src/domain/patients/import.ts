/**
 * Data import from the clinic's previous software (roadmap phase 1.7, decisions/0010): patients,
 * their visits and (phase 11.9, decisions/0124) the payments they made, from any Excel or CSV
 * export, with the columns matched by the user.
 *
 * Responsible for: reading the file into a sealed batch (preview), guessing which column holds
 * which field, then checking every row (dry run) or importing it, with a report per row.
 *
 * Rules it guarantees:
 * - the uploaded rows are stored only sealed with APP_KEY, and erased when the import finishes;
 * - a patient row goes through the same validation as the patient form; a national code already
 *   in the clinic, or the same name with the same mobile, is skipped, never duplicated;
 * - a visit row is matched to a patient of this clinic by national code, else by mobile and name;
 *   past visits come in as completed, future ones as confirmed, both marked source 'import',
 *   outside the booking rules (they were already booked in the old software);
 * - a payment row is matched the same way and comes in as a paid payment on its day, with its
 *   ledger row, in the unit the user named for the column (toman or rial; rials are kept); the same
 *   patient, day and amount already imported is skipped; it confirms no visit and sends nothing;
 * - a batch is imported once; a dry run changes nothing.
 *
 * Never: import into another clinic, or keep the plain file anywhere.
 */
import { db, transaction } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { blindIndex, open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { readSheet } from '../../lib/sheet.js';
import { latinDigits, normalizeMobile } from '../../lib/text.js';
import { fromJalali, isIsoDate, localDate, parseHhmm, zonedInstant, type IsoDate } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { postPayment } from '../payments/ledger.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { patientSchema } from './patients.js';
import { becomePatient } from './status.js';

export const IMPORT_KINDS = { patients: 'بیماران', appointments: 'نوبت‌ها', payments: 'پرداخت‌ها' } as const;
export type ImportKind = keyof typeof IMPORT_KINDS;

/** The fields each kind can fill, with the header words that suggest them (lower case). */
export const IMPORT_FIELDS: Record<ImportKind, Record<string, { label: string; required?: boolean; hints: string[] }>> = {
    patients: {
        full_name: { label: 'نام و نام خانوادگی (یک ستون)', hints: ['نام و نام خانوادگی', 'نام کامل', 'full name', 'fullname', 'بیمار', 'نام بیمار'] },
        first_name: { label: 'نام', hints: ['نام', 'first name', 'firstname', 'first'] },
        last_name: { label: 'نام خانوادگی', hints: ['نام خانوادگی', 'فامیل', 'last name', 'lastname', 'surname', 'family'] },
        mobile: { label: 'موبایل', hints: ['موبایل', 'تلفن همراه', 'همراه', 'mobile', 'cell', 'شماره همراه', 'تلفن', 'phone'] },
        national_code: { label: 'کد ملی', hints: ['کد ملی', 'کدملی', 'شماره ملی', 'national code', 'national id', 'national'] },
        birth_date: { label: 'تاریخ تولد', hints: ['تاریخ تولد', 'تولد', 'birth date', 'birthdate', 'birthday', 'dob'] },
        gender: { label: 'جنسیت', hints: ['جنسیت', 'جنس', 'gender', 'sex'] },
        notes: { label: 'یادداشت', hints: ['یادداشت', 'توضیحات', 'توضیح', 'notes', 'note', 'comment'] },
    },
    appointments: {
        national_code: { label: 'کد ملی بیمار', hints: ['کد ملی', 'کدملی', 'national code', 'national'] },
        mobile: { label: 'موبایل بیمار', hints: ['موبایل', 'تلفن همراه', 'همراه', 'mobile', 'تلفن', 'phone'] },
        full_name: { label: 'نام بیمار', hints: ['نام و نام خانوادگی', 'نام بیمار', 'بیمار', 'نام کامل', 'patient', 'name'] },
        date: { label: 'تاریخ نوبت', required: true, hints: ['تاریخ نوبت', 'تاریخ', 'روز', 'date', 'day'] },
        time: { label: 'ساعت', required: true, hints: ['ساعت', 'زمان', 'time', 'hour'] },
        type: { label: 'نوع نوبت', hints: ['نوع نوبت', 'نوع', 'خدمت', 'type', 'service'] },
        note: { label: 'یادداشت', hints: ['یادداشت', 'توضیحات', 'توضیح', 'note', 'notes'] },
    },
    payments: {
        national_code: { label: 'کد ملی بیمار', hints: ['کد ملی', 'کدملی', 'national code', 'national'] },
        mobile: { label: 'موبایل بیمار', hints: ['موبایل', 'تلفن همراه', 'همراه', 'mobile', 'تلفن', 'phone'] },
        full_name: { label: 'نام بیمار', hints: ['نام و نام خانوادگی', 'نام بیمار', 'بیمار', 'نام کامل', 'patient', 'name'] },
        date: { label: 'تاریخ پرداخت', required: true, hints: ['تاریخ پرداخت', 'تاریخ', 'روز', 'date', 'day'] },
        // The old software's unit is the user's to say: the same column read as the wrong one is off tenfold.
        amount_toman: { label: 'مبلغ به تومان', hints: ['تومان', 'مبلغ (تومان)', 'toman'] },
        // No guess for a bare «مبلغ»: the person picks the unit on purpose.
        amount_rial: { label: 'مبلغ به ریال', hints: ['ریال', 'مبلغ (ریال)', 'rial'] },
        method: { label: 'روش پرداخت', hints: ['روش پرداخت', 'روش', 'نوع پرداخت', 'method', 'type'] },
        note: { label: 'یادداشت', hints: ['یادداشت', 'توضیحات', 'توضیح', 'شرح', 'note', 'notes'] },
    },
};

/** Field → column index chosen by the user (or guessed). */
export type Mapping = Record<string, number | null>;

export interface RowIssue {
    row: number;
    message: string;
}
export interface ImportReport {
    kind: ImportKind;
    dry_run: boolean;
    total: number;
    created: number;
    skipped: RowIssue[];
    errors: RowIssue[];
}

const isKind = (v: unknown): v is ImportKind => typeof v === 'string' && v in IMPORT_KINDS;
const norm = (s: string) => latinDigits(s).toLowerCase().replace(/[‌_\-.]/g, ' ').replace(/\s+/g, ' ').trim();

/** For each field, the column whose header matches its hints best (an exact match beats a partial one); each column used once. */
export function guessMapping(kind: ImportKind, headers: string[]): Mapping {
    const used = new Set<number>();
    const out: Mapping = {};
    const heads = headers.map(norm);
    // Longer hints first, so «نام خانوادگی» wins its column before «نام» looks at it.
    const order = Object.entries(IMPORT_FIELDS[kind]).flatMap(([field, f]) => f.hints.map((h) => ({ field, hint: norm(h) }))).sort((a, b) => b.hint.length - a.hint.length);
    for (const exact of [true, false]) {
        for (const { field, hint } of order) {
            if (field in out) continue;
            const i = heads.findIndex((h, idx) => !used.has(idx) && (exact ? h === hint : h.includes(hint)));
            if (i >= 0) {
                out[field] = i;
                used.add(i);
            }
        }
    }
    for (const field of Object.keys(IMPORT_FIELDS[kind])) if (!(field in out)) out[field] = null;
    return out;
}

/**
 * Read an uploaded file into a sealed batch and return what the mapping screen needs: headers,
 * five sample rows and the guessed mapping. Throws ValidationError for an unreadable file.
 * Side effects: an import_batches row; audit `import.uploaded` (no row contents).
 */
export async function previewImport(user: AuthUser, kindInput: unknown, fileName: string | null, bytes: Buffer) {
    if (!isKind(kindInput)) throw ValidationError.of('kind', 'نوع اطلاعات را انتخاب کنید.');
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw ValidationError.of('file', 'فایلی انتخاب نشده است.');
    const rows = await readSheet(bytes);
    const [headers, ...body] = rows;
    const r = await db()
        .insertInto('import_batches')
        .values({ clinic_id: user.clinic!.clinicId, kind: kindInput, file_name: fileName?.slice(0, 200) ?? null, row_count: body.length, sealed_rows: seal(toJson(rows)), created_by: user.id })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('import.uploaded', null, { batch: id, kind: kindInput, rows: body.length });
    return { batch: id, kind: kindInput, headers, sample: body.slice(0, 5), rows: body.length, mapping: guessMapping(kindInput, headers) };
}

/** A day from a cell: Jalali (1403/5/12), Gregorian (2024-08-02) or an Excel serial number; null when unreadable. */
export function parseDay(raw: string): IsoDate | null {
    const s = latinDigits(raw).trim();
    if (/^\d{5}(\.\d+)?$/.test(s)) {
        // Excel counts days from 1899-12-30.
        const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400_000);
        return d.toISOString().slice(0, 10);
    }
    const m = /^(\d{2,4})[/\-.](\d{1,2})[/\-.](\d{1,2})/.exec(s);
    if (!m) return null;
    let [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 100) y += y < 50 ? 1400 : 1300;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const iso = y < 1700 ? fromJalali(y, mo, d) : `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return isIsoDate(iso) ? iso : null;
}

/** A time from a cell: 9:30, ۰۹:۳۰ or an Excel day fraction (0.395833 = 09:30). */
export function parseTime(raw: string): string | null {
    const s = latinDigits(raw).trim();
    if (/^0?\.\d+$/.test(s)) {
        const minutes = Math.round(Number(s) * 1440);
        return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    }
    const m = /^(\d{1,2})[:.](\d{2})/.exec(s);
    if (!m) return null;
    const v = `${m[1].padStart(2, '0')}:${m[2]}`;
    return parseHhmm(v) === null ? null : v;
}

function parseGender(raw: string): 'female' | 'male' | null {
    const s = norm(raw);
    if (['زن', 'خانم', 'مونث', 'female', 'f', 'woman'].includes(s)) return 'female';
    if (['مرد', 'آقا', 'اقا', 'مذکر', 'male', 'm', 'man'].includes(s)) return 'male';
    return null;
}

/** "علی رضایی" → first name «علی», last name «رضایی» (the first word is the first name). */
function splitName(full: string): { first: string; last: string } {
    const parts = full.trim().split(/\s+/);
    return { first: parts[0] ?? '', last: parts.slice(1).join(' ') };
}

/** An Excel number may have lost the leading zero of a mobile: 9121234567 → 09121234567. */
const mobileOf = (raw: string) => (raw ? normalizeMobile(raw) : null);

/** Excel stores a national code as a number and drops its leading zeros: 12345678 → 0012345678. */
function nationalCodeOf(raw: string): string | null {
    const digits = latinDigits(raw).replace(/\D/g, '');
    if (!digits) return null;
    return digits.length >= 8 && digits.length < 10 ? digits.padStart(10, '0') : digits;
}

const cell = (row: string[], mapping: Mapping, field: string) => {
    const i = mapping[field];
    return i === null || i === undefined ? '' : (row[i] ?? '').trim();
};

async function loadBatch(clinicId: number, batchId: number) {
    const b = await db().selectFrom('import_batches').selectAll().where('id', '=', batchId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!b) throw new HttpError(404);
    if (b.status !== 'preview' || !b.sealed_rows) throw ValidationError.of('batch', 'این فایل قبلاً وارد شده است؛ برای ورود دوباره آن را دوباره بارگذاری کنید.');
    return { ...b, kind: b.kind as ImportKind, rows: readJson<string[][]>(open(b.sealed_rows), []) };
}

/**
 * Check (dry run) or import a batch with the given mapping. Returns the report: how many rows
 * were (or would be) created, and every skipped or refused row with its line number in the file.
 * Throws ValidationError for a mapping without the required fields, or a batch already imported.
 * Side effects (not on a dry run): patients or appointments created, the sealed rows erased,
 * audit `import.finished` with the counts.
 */
export async function runImport(user: AuthUser, batchId: number, mappingInput: unknown, dryRun: boolean): Promise<ImportReport> {
    const clinicId = user.clinic!.clinicId;
    const batch = await loadBatch(clinicId, batchId);
    const mapping = cleanMapping(batch.kind, mappingInput, batch.rows[0]?.length ?? 0);
    const report: ImportReport = { kind: batch.kind, dry_run: dryRun, total: batch.rows.length - 1, created: 0, skipped: [], errors: [] };
    const importRow = { patients: importPatient, appointments: importAppointment, payments: importPayment }[batch.kind];
    const seen = new Set<string>();
    for (let i = 1; i < batch.rows.length; i++) {
        const outcome = await importRow({ clinicId, userId: user.id, batchId, dryRun, seen }, batch.rows[i], mapping);
        if (outcome === 'created') report.created++;
        else if ('skip' in outcome) report.skipped.push({ row: i + 1, message: outcome.skip });
        else report.errors.push({ row: i + 1, message: outcome.error });
    }
    if (!dryRun) {
        await db().updateTable('import_batches').set({ status: 'done', sealed_rows: null, result: toJson({ ...report, skipped: report.skipped.slice(0, 500), errors: report.errors.slice(0, 500) }), finished_at: new Date() }).where('id', '=', batchId).execute();
        await audit('import.finished', null, { batch: batchId, kind: batch.kind, created: report.created, skipped: report.skipped.length, errors: report.errors.length });
    }
    return report;
}

/** Keep only known fields pointing at real columns; refuse a mapping that cannot identify anyone. */
function cleanMapping(kind: ImportKind, input: unknown, columns: number): Mapping {
    const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const out: Mapping = {};
    for (const field of Object.keys(IMPORT_FIELDS[kind])) {
        const v = raw[field];
        const n = v === null || v === undefined || v === '' ? null : Number(v);
        out[field] = n !== null && Number.isInteger(n) && n >= 0 && n < columns ? n : null;
    }
    const has = (f: string) => out[f] !== null;
    if (kind === 'patients' && !has('full_name') && !(has('first_name') && has('last_name'))) throw ValidationError.of('mapping', 'ستون نام و نام خانوادگی را مشخص کنید.');
    if (kind === 'appointments') {
        if (!has('date') || !has('time')) throw ValidationError.of('mapping', 'ستون تاریخ و ساعت نوبت را مشخص کنید.');
        if (!has('national_code') && !has('mobile')) throw ValidationError.of('mapping', 'ستون کد ملی یا موبایل بیمار را مشخص کنید تا نوبت به بیمار درست برسد.');
    }
    if (kind === 'payments') {
        if (!has('date')) throw ValidationError.of('mapping', 'ستون تاریخ پرداخت را مشخص کنید.');
        if (has('amount_toman') === has('amount_rial')) throw ValidationError.of('mapping', 'ستون مبلغ را یک بار، به تومان یا به ریال، مشخص کنید.');
        if (!has('national_code') && !has('mobile')) throw ValidationError.of('mapping', 'ستون کد ملی یا موبایل بیمار را مشخص کنید تا پرداخت به بیمار درست برسد.');
    }
    return out;
}

interface RowContext {
    clinicId: number;
    userId: number;
    batchId: number;
    dryRun: boolean;
    /** Keys of rows already taken from this file, so a repeated row is skipped on a dry run too. */
    seen: Set<string>;
}
type Outcome = 'created' | { skip: string } | { error: string };

async function importPatient(ctx: RowContext, row: string[], mapping: Mapping): Promise<Outcome> {
    const name = cell(row, mapping, 'full_name') ? splitName(cell(row, mapping, 'full_name')) : { first: cell(row, mapping, 'first_name'), last: cell(row, mapping, 'last_name') };
    const birth = cell(row, mapping, 'birth_date');
    const genderRaw = cell(row, mapping, 'gender');
    const parsed = patientSchema.safeParse({
        first_name: name.first,
        last_name: name.last || '—',
        mobile: cell(row, mapping, 'mobile') || null,
        national_code: nationalCodeOf(cell(row, mapping, 'national_code')),
        birth_date: birth ? parseDay(birth) ?? 'invalid' : null,
        gender: genderRaw ? parseGender(genderRaw) : null,
        notes: cell(row, mapping, 'notes') || null,
    });
    if (!parsed.success) return { error: parsed.error.issues.map((i) => i.message).join('، ') };
    const p = parsed.data;
    const key = p.national_code ? `nc:${p.national_code}` : `nm:${p.first_name}|${p.last_name}|${p.mobile ?? ''}`;
    if (ctx.seen.has(key)) return { skip: 'تکراری در همین فایل' };
    ctx.seen.add(key);
    if (p.national_code) {
        const dup = await db().selectFrom('patients').select('id').where('clinic_id', '=', ctx.clinicId).where('national_code_hash', '=', blindIndex(p.national_code)).executeTakeFirst();
        if (dup) return { skip: 'بیماری با این کد ملی هست' };
    } else {
        const dup = await db().selectFrom('patients').select('id').where('clinic_id', '=', ctx.clinicId).where('first_name', '=', p.first_name).where('last_name', '=', p.last_name).where('mobile', p.mobile ? '=' : 'is', p.mobile).executeTakeFirst();
        if (dup) return { skip: 'بیماری با همین نام و موبایل هست' };
    }
    if (ctx.dryRun) return 'created';
    // Records from the clinic's old program are its patients, so they get file numbers (decisions/0135).
    await transaction(async (tx) => {
        const r = await tx
            .insertInto('patients')
            .values({ clinic_id: ctx.clinicId, first_name: p.first_name, last_name: p.last_name, mobile: p.mobile, national_code: seal(p.national_code), national_code_hash: blindIndex(p.national_code), birth_date: p.birth_date || null, gender: p.gender ?? null, medical_alerts: null, notes: seal(p.notes), import_batch_id: ctx.batchId, created_by: ctx.userId })
            .executeTakeFirstOrThrow();
        await becomePatient(tx, ctx.clinicId, Number(r.insertId));
    });
    return 'created';
}

/** The clinic's patient this visit row names: by national code, else by mobile (and the name when several share it). */
async function patientOfRow(clinicId: number, row: string[], mapping: Mapping): Promise<number | { error: string }> {
    const code = nationalCodeOf(cell(row, mapping, 'national_code'));
    if (code) {
        const p = await db().selectFrom('patients').select('id').where('clinic_id', '=', clinicId).where('national_code_hash', '=', blindIndex(code)).executeTakeFirst();
        if (p) return p.id;
    }
    const mobile = mobileOf(cell(row, mapping, 'mobile'));
    if (mobile) {
        const all = await db().selectFrom('patients').select(['id', 'first_name', 'last_name']).where('clinic_id', '=', clinicId).where('mobile', '=', mobile).execute();
        if (all.length === 1) return all[0].id;
        const full = norm(cell(row, mapping, 'full_name'));
        const named = full ? all.filter((p) => norm(`${p.first_name} ${p.last_name}`) === full) : [];
        if (named.length === 1) return named[0].id;
        if (all.length > 1) return { error: 'چند بیمار با این موبایل هست؛ ستون نام یا کد ملی لازم است' };
    }
    return { error: 'بیمار پیدا نشد؛ اول بیماران را وارد کنید' };
}

async function importAppointment(ctx: RowContext, row: string[], mapping: Mapping): Promise<Outcome> {
    const patientId = await patientOfRow(ctx.clinicId, row, mapping);
    if (typeof patientId !== 'number') return patientId;
    const day = parseDay(cell(row, mapping, 'date'));
    if (!day) return { error: 'تاریخ نوبت خوانده نشد' };
    const time = parseTime(cell(row, mapping, 'time'));
    if (!time) return { error: 'ساعت نوبت خوانده نشد' };
    const types = await db().selectFrom('appointment_types').select(['id', 'code', 'name', 'duration_min']).where('clinic_id', '=', ctx.clinicId).orderBy('sort').execute();
    const typeName = norm(cell(row, mapping, 'type'));
    const type = (typeName ? types.find((t) => norm(t.name) === typeName || norm(t.code) === typeName) : undefined) ?? types.find((t) => t.code === 'adjustment') ?? types[0];
    if (!type) return { error: 'نوع نوبتی در مطب تعریف نشده است' };
    const startMin = parseHhmm(time)!;
    const startsAt = zonedInstant(day, startMin);
    const key = `${patientId}|${startsAt.getTime()}`;
    if (ctx.seen.has(key)) return { skip: 'تکراری در همین فایل' };
    ctx.seen.add(key);
    const dup = await db().selectFrom('appointments').select('id').where('clinic_id', '=', ctx.clinicId).where('patient_id', '=', patientId).where('starts_at', '=', startsAt).executeTakeFirst();
    if (dup) return { skip: 'این نوبت قبلاً ثبت شده' };
    if (ctx.dryRun) return 'created';
    const past = day < localDate() || startsAt.getTime() < Date.now();
    await transaction(async (tx) => {
        const r = await tx
            .insertInto('appointments')
            .values({
                clinic_id: ctx.clinicId,
                patient_id: patientId,
                appointment_type_id: type.id,
                day,
                starts_at: startsAt,
                ends_at: zonedInstant(day, startMin + type.duration_min),
                status: past ? 'completed' : 'confirmed',
                source: 'import',
                note: cell(row, mapping, 'note').slice(0, 500) || null,
                override_reason: 'انتقال از نرم‌افزار قبلی',
                created_by: ctx.userId,
            })
            .executeTakeFirstOrThrow();
        await tx.insertInto('appointment_events').values({ clinic_id: ctx.clinicId, appointment_id: Number(r.insertId), from_status: null, to_status: past ? 'completed' : 'confirmed', reason: 'انتقال از نرم‌افزار قبلی', actor_user_id: ctx.userId }).execute();
    });
    return 'created';
}

/** The method an old export's words name; cash when they name none (the commonest at a desk). */
function methodOf(raw: string): 'cash' | 'pos' | 'card' {
    const w = norm(raw);
    if (/کارت ?به ?کارت|انتقال|واریز|transfer/.test(w)) return 'card';
    if (/کارتخوان|کارت خوان|پوز|pos|کارت/.test(w)) return 'pos';
    return 'cash';
}

/** A whole amount from an export cell: Persian digits and thousands separators allowed. */
function amountOf(raw: string): number | null {
    const n = Number(latinDigits(raw).replace(/[,٬،\s]/g, ''));
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

async function importPayment(ctx: RowContext, row: string[], mapping: Mapping): Promise<Outcome> {
    const patientId = await patientOfRow(ctx.clinicId, row, mapping);
    if (typeof patientId !== 'number') return patientId;
    const day = parseDay(cell(row, mapping, 'date'));
    if (!day) return { error: 'تاریخ پرداخت خوانده نشد' };
    const inToman = mapping.amount_toman !== null;
    const raw = amountOf(cell(row, mapping, inToman ? 'amount_toman' : 'amount_rial'));
    const amount = raw === null ? null : inToman ? raw * 10 : raw;
    if (!amount || amount > MAX_AMOUNT_RIALS) return { error: 'مبلغ خوانده نشد' };
    // Noon on that day: the ledger orders by time, and noon is in the day in every time zone shift.
    const paidAt = zonedInstant(day, 12 * 60);
    const key = `${patientId}|${day}|${amount}`;
    if (ctx.seen.has(key)) return { skip: 'تکراری در همین فایل' };
    ctx.seen.add(key);
    const dup = await db().selectFrom('payments').select('id').where('clinic_id', '=', ctx.clinicId).where('patient_id', '=', patientId).where('amount', '=', amount).where('paid_at', '=', paidAt).where('note', 'like', `${IMPORTED_NOTE}%`).executeTakeFirst();
    if (dup) return { skip: 'این پرداخت قبلاً وارد شده' };
    if (ctx.dryRun) return 'created';
    const extra = cell(row, mapping, 'note').slice(0, 250);
    await transaction(async (tx) => {
        const r = await tx
            .insertInto('payments')
            .values({ clinic_id: ctx.clinicId, patient_id: patientId, appointment_id: null, installment_id: null, amount, method: methodOf(cell(row, mapping, 'method')), status: 'paid', note: extra ? `${IMPORTED_NOTE} · ${extra}` : IMPORTED_NOTE, created_by: ctx.userId, reviewed_by: ctx.userId, reviewed_at: new Date(), paid_at: paidAt })
            .executeTakeFirstOrThrow();
        await postPayment(tx, Number(r.insertId), { announce: false });
    });
    return 'created';
}

/** The note an imported payment carries, which also tells a second import it is there. */
const IMPORTED_NOTE = 'انتقال از نرم‌افزار قبلی';

/** The clinic's recent imports with their reports, newest first. */
export async function recentImports(clinicId: number) {
    const rows = await db().selectFrom('import_batches').select(['id', 'kind', 'file_name', 'row_count', 'status', 'result', 'created_at', 'finished_at']).where('clinic_id', '=', clinicId).orderBy('id', 'desc').limit(20).execute();
    return rows.map((r) => ({ id: r.id, kind: r.kind, kind_label: IMPORT_KINDS[r.kind as ImportKind] ?? r.kind, file_name: r.file_name, rows: r.row_count, status: r.status, created_at: r.created_at, report: readJson<ImportReport | null>(r.result, null) }));
}
