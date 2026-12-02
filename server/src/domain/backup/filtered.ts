/**
 * Filtered backups («بکاپ موردی», decisions/0346; owner's ask 2026-11-15: «فقط بیماران، فقط بعضی نوبت‌ها»): what
 * the manager chose (patients, appointments, payments, leads, treatments, each with the list's own filters from
 * domain/datasets, and «عکس‌ها و مدارک» on or off) turned into a SnapshotScope.
 *
 * Which rows a filtered snapshot keeps (docs/backup-format.md, «Filtered snapshots»):
 * 1. the chosen rows: the rows each chosen list shows with its filters (the same queries as the list and its
 *    Excel export);
 * 2. everything that belongs to a kept row, transitively: a row whose reference points at a kept chosen or
 *    belonging row (a patient's whole file; an appointment's events, visit, sessions and payments; a lead's notes);
 * 3. everything a kept row points at, transitively, as the bare row only: an appointment's patient, type and doctor;
 *    a session's treatment and service. These rows bring nothing that belongs to them, so «only these appointments»
 *    never grows into whole patient files;
 * 4. the clinic's own row and staff names (as in every snapshot); stored files only of kept rows, and only with
 *    «عکس‌ها و مدارک» on.
 * A reference is a declared foreign key between the clinic's tables, or a column named in NAMED_REFERENCES (most of
 * the schema predates foreign keys). Polymorphic columns (`subject_id`, `target_id`, `ref_id`…) are not followed.
 *
 * Rules it guarantees: only the clinic's rows (readClinicData reads by clinic; the chosen ids come from the clinic's
 * own queries); the snapshot is self-consistent: no kept row points at a row of the clinic that is not kept.
 * Never: decide permissions (the controller's), or let a filtered snapshot stand in for a full one (a restore refuses it).
 */
import { sql } from 'kysely';
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { listLeads } from '../crm/leads.js';
import { appointmentsMatching } from '../datasets/appointments.js';
import { describeFilters, parseFilters, textFilter } from '../datasets/filters.js';
import { paymentsMatching } from '../datasets/payments.js';
import { datasetOf } from '../datasets/registry.js';
import type { Dataset, FilterValues } from '../datasets/types.js';
import { LIST_FILTERS, listNarrowing, type ListFilter } from '../patients/list.js';
import { patientListQuery } from '../patients/patients.js';
import type { RawRow } from '../clinic/clinicData.js';
import type { TableRows } from './layout.js';
import type { SnapshotScope } from './scope.js';

/** The lists a filtered backup can choose from, in the page's order, with the table each list's rows live in. */
export const FILTER_SETS = { patients: 'patients', appointments: 'appointments', payments: 'payments', leads: 'leads', treatments: 'patient_treatments' } as const;
export type FilterSet = keyof typeof FILTER_SETS;
const SET_KEYS = Object.keys(FILTER_SETS) as FilterSet[];

/**
 * What a manager chose: for each chosen list its filters as the list's own query parameters (strings, checked by
 * parseFilters on every use, so a saved choice never runs with a filter a later version no longer accepts), and
 * whether stored files go with it.
 */
export interface FilteredChoice {
    sets: Partial<Record<FilterSet, Record<string, string>>>;
    files: boolean;
}

const filtersSchema = z.record(z.string().max(40), z.preprocess((v) => (v === null || v === undefined ? '' : String(v)), z.string().max(200))).default({});
const choiceSchema = z.object({
    sets: z.object(Object.fromEntries(SET_KEYS.map((k) => [k, filtersSchema.optional()])) as Record<FilterSet, z.ZodOptional<typeof filtersSchema>>),
    files: z.boolean().default(true),
});

/**
 * Checks a choice from the page. Result: the choice with each chosen list's filters kept as given (empty values
 * dropped). Errors: ValidationError('sets') when nothing is chosen, or for a malformed value.
 */
export function parseChoice(input: unknown): FilteredChoice {
    const v = parse(choiceSchema, input);
    const sets: FilteredChoice['sets'] = {};
    for (const k of SET_KEYS) {
        const f = v.sets[k];
        if (f) sets[k] = Object.fromEntries(Object.entries(f).filter(([, val]) => val !== ''));
    }
    if (!Object.keys(sets).length) throw ValidationError.of('sets', 'دست‌کم یکی از فهرست‌ها را انتخاب کنید.');
    return { sets, files: v.files };
}

/** A chosen list's dataset and its checked filters. */
function chosen(choice: FilteredChoice): Array<{ set: FilterSet; dataset: Dataset; filters: FilterValues }> {
    return SET_KEYS.filter((k) => choice.sets[k]).map((k) => {
        const dataset = datasetOf(k);
        return { set: k, dataset, filters: parseFilters(dataset, choice.sets[k]!) };
    });
}

/** The choice in Persian lines («نوبت‌ها — بازه: از ۱۴۰۵/۰۸/۰۱»), for the history, the manifest and the audit. */
export function describeChoice(choice: FilteredChoice): string[] {
    const lines = chosen(choice).map(({ dataset, filters }) => {
        const words = describeFilters(dataset, filters);
        return words.length ? `${dataset.label} — ${words.join('، ')}` : `${dataset.label} — همه`;
    });
    return [...lines, choice.files ? 'با عکس‌ها و مدارک' : 'بدون عکس‌ها و مدارک'];
}

/** The ids of the rows a chosen list shows with its filters (the list's own queries, every row, no cap). */
async function chosenIds(clinicId: number, set: FilterSet, filters: FilterValues): Promise<number[]> {
    switch (set) {
        case 'patients': {
            const filter = (textFilter(filters, 'filter') || null) as ListFilter | null;
            const narrow = await listNarrowing(clinicId, filter && filter in LIST_FILTERS ? filter : null, textFilter(filters, 'tag') || null);
            return (await patientListQuery(clinicId, textFilter(filters, 'q'), 'patients', narrow).select('id').execute()).map((r) => r.id);
        }
        case 'appointments':
            return (await appointmentsMatching(clinicId, filters).select('a.id').execute()).map((r) => r.id);
        case 'payments':
            return (await paymentsMatching(clinicId, filters).select('p.id').execute()).map((r) => r.id);
        case 'leads':
            return (await listLeads(clinicId, { status: textFilter(filters, 'status'), tag: textFilter(filters, 'tag'), q: textFilter(filters, 'q'), due: filters.due === true }, localDate(), Number.MAX_SAFE_INTEGER)).map((r) => r.id);
        case 'treatments': {
            // The same rows as «سود هر درمان» (treatmentProfits): the clinic's treatments, by state when one is asked.
            const status = textFilter(filters, 'status');
            let q = db().selectFrom('patient_treatments').select('id').where('clinic_id', '=', clinicId);
            if (status) q = q.where('status', '=', status);
            return (await q.execute()).map((r) => r.id);
        }
    }
}

/** One reference between the clinic's tables: `table.column` holds an id of `target`. */
export interface Reference {
    table: string;
    column: string;
    target: string;
}

/**
 * Reference columns without a declared foreign key, by name. Only unambiguous names: `plan_id` (payment or retention
 * plan) and `item_id` (stock or «دانشنامه» item) mean different tables in different places and are not followed
 * unless a foreign key says which.
 */
const NAMED_REFERENCES: Readonly<Record<string, string>> = {
    patient_id: 'patients',
    appointment_id: 'appointments',
    treatment_id: 'patient_treatments',
    lead_id: 'leads',
    payment_id: 'payments',
    document_id: 'documents',
    visit_id: 'visits',
    session_id: 'clinical_sessions',
    task_id: 'tasks',
    job_id: 'lab_jobs',
    instance_id: 'process_instances',
    stage_instance_id: 'stage_instances',
    clinician_id: 'staff',
    staff_id: 'staff',
    appointment_type_id: 'appointment_types',
    service_id: 'services',
    service_version_id: 'service_versions',
    lab_id: 'dental_labs',
    cheque_id: 'cheques',
    installment_id: 'plan_installments',
    ledger_id: 'patient_ledger',
    bundle_id: 'treatment_bundles',
    insurer_id: 'insurers',
    claim_id: 'insurance_claims',
    offer_id: 'treatment_offers',
};

/**
 * The references between the clinic's tables: declared foreign keys, then NAMED_REFERENCES for columns without
 * one. Only references whose both ends are among `tables` (the clinic's tables) and point at `id`.
 */
export async function clinicReferences(tables: readonly string[]): Promise<Reference[]> {
    const known = new Set(tables);
    const declared = await sql<{ t: string; c: string; r: string }>`
        SELECT table_name AS t, column_name AS c, referenced_table_name AS r FROM information_schema.key_column_usage
        WHERE table_schema = DATABASE() AND referenced_table_name IS NOT NULL AND referenced_column_name = 'id'`.execute(db());
    const columns = await sql<{ t: string; c: string }>`
        SELECT table_name AS t, column_name AS c FROM information_schema.columns
        WHERE table_schema = DATABASE() AND column_name LIKE '%\\_id'`.execute(db());
    const out = new Map<string, Reference>();
    for (const d of declared.rows) if (known.has(d.t) && known.has(d.r)) out.set(`${d.t}.${d.c}`, { table: d.t, column: d.c, target: d.r });
    for (const c of columns.rows) {
        const target = NAMED_REFERENCES[c.c];
        if (target && known.has(c.t) && known.has(target) && !out.has(`${c.t}.${c.c}`)) out.set(`${c.t}.${c.c}`, { table: c.t, column: c.c, target });
    }
    return [...out.values()];
}

/**
 * Keeps, of `tables`, the seed rows, everything that belongs to them and everything they point at (the module's
 * rules 1–3). Pure: `seeds` are ids per table, `refs` the references. Result: the same tables in the same order,
 * each with only its kept rows in their order.
 */
export function closeOver(tables: TableRows[], seeds: ReadonlyMap<string, ReadonlySet<number>>, refs: readonly Reference[]): TableRows[] {
    const byId = new Map<string, Map<number, RawRow>>();
    for (const t of tables) byId.set(t.table, new Map(t.rows.filter((r) => r.id !== undefined && r.id !== null).map((r) => [Number(r.id), r])));
    const rowsOf = new Map(tables.map((t) => [t.table, t.rows]));
    const kept = new Map<string, Set<RawRow>>(tables.map((t) => [t.table, new Set()]));
    const owned: Array<[string, RawRow]> = [];
    const keep = (table: string, row: RawRow, list: Array<[string, RawRow]>) => {
        const set = kept.get(table)!;
        if (set.has(row)) return;
        set.add(row);
        list.push([table, row]);
    };
    for (const [table, ids] of seeds) for (const id of ids) {
        const row = byId.get(table)?.get(id);
        if (row) keep(table, row, owned);
    }
    // Rule 2: what belongs to a kept row, through references pointing at it (each reverse index built once).
    const children = new Map<Reference, Map<number, RawRow[]>>();
    const childrenOf = (ref: Reference) => {
        let index = children.get(ref);
        if (!index) {
            index = new Map();
            for (const r of rowsOf.get(ref.table) ?? []) {
                const v = r[ref.column];
                if (v === null || v === undefined) continue;
                const list = index.get(Number(v)) ?? [];
                list.push(r);
                index.set(Number(v), list);
            }
            children.set(ref, index);
        }
        return index;
    };
    for (let i = 0; i < owned.length; i++) {
        const [table, row] = owned[i];
        if (row.id === undefined || row.id === null) continue;
        for (const ref of refs) if (ref.target === table) for (const child of childrenOf(ref).get(Number(row.id)) ?? []) keep(ref.table, child, owned);
    }
    // Rule 3: what kept rows point at, as bare rows.
    const pointed: Array<[string, RawRow]> = [...owned];
    for (let i = 0; i < pointed.length; i++) {
        const [table, row] = pointed[i];
        for (const ref of refs) {
            if (ref.table !== table) continue;
            const v = row[ref.column];
            const target = v === null || v === undefined ? undefined : byId.get(ref.target)?.get(Number(v));
            if (target) keep(ref.target, target, pointed);
        }
    }
    return tables.map((t) => ({ table: t.table, rows: t.rows.filter((r) => kept.get(t.table)!.has(r)) }));
}

/**
 * The SnapshotScope of a choice: kind `filtered`, `filters` as the manifest records them (the lists with their
 * checked filters, the files switch and the Persian description), and `narrow` keeping the rows the module's rules
 * name. The chosen ids are read now; the dependencies when the snapshot reads the tables.
 */
export async function scopeForChoice(clinicId: number, choice: FilteredChoice): Promise<SnapshotScope> {
    const seeds = new Map<string, Set<number>>();
    const recorded: Record<string, FilterValues> = {};
    for (const { set, filters } of chosen(choice)) {
        recorded[set] = filters;
        const table = FILTER_SETS[set];
        const ids = seeds.get(table) ?? new Set<number>();
        for (const id of await chosenIds(clinicId, set, filters)) ids.add(id);
        seeds.set(table, ids);
    }
    return {
        kind: 'filtered',
        filters: { sets: recorded, files: choice.files, description: describeChoice(choice) },
        files: choice.files,
        narrow: async (tables) => closeOver(tables, seeds, await clinicReferences(tables.map((t) => t.table))),
    };
}
