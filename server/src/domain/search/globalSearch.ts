/**
 * The global search behind Ctrl+K (decisions/0274): one query, answered in separate groups —
 * patients, enquiries («متقاضیان»), the person's own open tasks and payments by tracking code or
 * reference — each pointing at the page it opens.
 *
 * Rules it guarantees:
 * - a group is searched only when the person holds the permission its own pages need (and, for leads
 *   and tasks, when the clinic runs the full clinic module); a group they may not see is not in the
 *   answer at all, so nothing is filtered in the UI only;
 * - every read is scoped to the session's clinic;
 * - the national code is encrypted, so it matches only in full, through the patient blind index
 *   (searchPatients); never partially;
 * - tasks are only those the person works (openTasks' own rule), payments match their tracking code or
 *   reference exactly or by prefix.
 * Never: write anything, audit (no record is opened here: the page a hit leads to is), or return a
 * note, a national code or a medical alert.
 */
import { db } from '../../db/index.js';
import { escapeLike, latinDigits, likeContaining } from '../../lib/text.js';
import type { AuthUser } from '../identity/users.js';
import { searchPatients } from '../patients/patients.js';
import { openTasks } from '../tasks/tasks.js';

/** The groups the search answers in, in the order the dialog shows them. */
export const SEARCH_GROUPS = ['patients', 'leads', 'tasks', 'payments'] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];

/** One hit: what the dialog shows and the named route (with its id) it opens. */
export interface SearchHit {
    id: number;
    title: string;
    /** A second line: file number, mobile, due day or amount, by group. */
    detail: string | null;
    /** For a patient, the file number; null while they are a consultee («متقاضی», decisions/0235). */
    file_no?: number | null;
    /** For a payment, its amount in rials (the dialog formats it in the clinic's unit). */
    amount?: number;
    route: 'patients.show' | 'leads.show' | 'tasks.show';
    route_id: number;
}

/** The answer: only the groups this person may search, each possibly empty. */
export type SearchResult = Partial<Record<SearchGroup, SearchHit[]>>;

/** What the clinic runs, as far as the search needs it. */
export interface SearchContext {
    /** The full clinic module: «متقاضیان» and «کارها» are behind it (`needsModule('clinic')`). */
    clinicModule: boolean;
}

/** The fewest characters searched; fewer would list half the clinic. Same as the patient picker. */
export const MIN_TERM = 2;

/** At most this many hits per group: the dialog is a jump list, the full lists live on their pages. */
const PER_GROUP = 6;

/**
 * Tracking codes and references are long digit strings; a prefix shorter than this matches too many
 * payments to help (decided by the development team under the owner's go 2026-11-08; to review).
 */
const MIN_PAYMENT_TERM = 4;

/**
 * The groups this person may search: each needs the permission its own list and page need, so the
 * search never shows more than the pages would (owner's go 2026-11-08). A payment hit opens the
 * patient's record, so it needs `patients.view` beside `payments.record`.
 */
export function searchableGroups(user: AuthUser, ctx: SearchContext): SearchGroup[] {
    const allowed: Record<SearchGroup, boolean> = {
        patients: user.can('patients.view'),
        leads: ctx.clinicModule && user.can('patients.view'),
        tasks: ctx.clinicModule && user.can('tasks.view'),
        payments: user.can('payments.record') && user.can('patients.view'),
    };
    return SEARCH_GROUPS.filter((g) => allowed[g]);
}

/**
 * Search `q` in every group this person may see, in the session's clinic. A term shorter than
 * MIN_TERM answers with the allowed groups empty. No side effects.
 */
export async function globalSearch(user: AuthUser, q: string, ctx: SearchContext): Promise<SearchResult> {
    const term = latinDigits(q.trim());
    const groups = searchableGroups(user, ctx);
    const found = await Promise.all(groups.map((g) => (term.length < MIN_TERM ? [] : SEARCHERS[g](user, term))));
    return Object.fromEntries(groups.map((g, i) => [g, found[i]]));
}

const SEARCHERS: Record<SearchGroup, (user: AuthUser, term: string) => Promise<SearchHit[]>> = {
    patients: findPatients,
    leads: findLeads,
    tasks: findTasks,
    payments: findPayments,
};

/** Name, mobile, file number or the full national code: the patient list's own search. */
async function findPatients(user: AuthUser, term: string): Promise<SearchHit[]> {
    const { data } = await searchPatients(user.clinic!.clinicId, term);
    return data.slice(0, PER_GROUP).map((p) => ({
        id: p.id,
        title: `${p.first_name} ${p.last_name}`.trim(),
        detail: p.mobile,
        file_no: p.file_no,
        route: 'patients.show',
        route_id: p.id,
    }));
}

/** Enquiries by name or mobile, newest first, whatever their status (a lost one may call again). */
async function findLeads(user: AuthUser, term: string): Promise<SearchHit[]> {
    const like = likeContaining(term);
    const rows = await db()
        .selectFrom('leads')
        .select(['id', 'name', 'mobile'])
        .where('clinic_id', '=', user.clinic!.clinicId)
        .where((eb) => eb.or([eb('name', 'like', like), eb('mobile', 'like', like)]))
        .orderBy('id', 'desc')
        .limit(PER_GROUP)
        .execute();
    return rows.map((l) => ({ id: l.id, title: l.name, detail: l.mobile, route: 'leads.show', route_id: l.id }));
}

/** The person's open tasks (their own, their role's pool, unassigned; all for an owner) by title. */
async function findTasks(user: AuthUser, term: string): Promise<SearchHit[]> {
    const rows = await openTasks(user, PER_GROUP, { title: term });
    return rows.map((t) => ({
        id: t.id,
        title: t.title,
        detail: t.first_name ? `${t.first_name} ${t.last_name}`.trim() : t.lead_name,
        route: 'tasks.show',
        route_id: t.id,
    }));
}

/** Payments whose tracking code or reference is the term or starts with it; each opens the patient's record. */
async function findPayments(user: AuthUser, term: string): Promise<SearchHit[]> {
    if (term.length < MIN_PAYMENT_TERM) return [];
    const prefix = `${escapeLike(term)}%`;
    const rows = await db()
        .selectFrom('payments as pay')
        .innerJoin('patients as p', (j) => j.onRef('p.id', '=', 'pay.patient_id').onRef('p.clinic_id', '=', 'pay.clinic_id'))
        .select(['pay.id', 'pay.patient_id', 'pay.amount', 'pay.tracking_code', 'pay.reference', 'p.first_name', 'p.last_name'])
        .where('pay.clinic_id', '=', user.clinic!.clinicId)
        .where((eb) => eb.or([eb('pay.tracking_code', 'like', prefix), eb('pay.reference', 'like', prefix)]))
        .orderBy('pay.id', 'desc')
        .limit(PER_GROUP)
        .execute();
    return rows.map((r) => ({
        id: r.id,
        title: `${r.first_name} ${r.last_name}`.trim(),
        detail: matchingCode(r, term),
        amount: Number(r.amount),
        route: 'patients.show',
        route_id: r.patient_id,
    }));
}

/** The code the term matched, so the dialog shows why the payment is listed. */
function matchingCode(r: { tracking_code: string | null; reference: string | null }, term: string): string | null {
    return r.tracking_code?.startsWith(term) ? r.tracking_code : r.reference;
}
