/**
 * Every dataset (decisions/0341), by key: the lists the «خروجی اکسل» button exports and the reports and
 * filtered backups will read. A new list adds its dataset here, beside the page.
 *
 * Rules it guarantees: a person sees a dataset only with one of its permissions; loading asks for one row
 * more than the cap so the caller knows the result was cut.
 * Never: decide the module check (the route's, http/controllers/exports.ts) or present rows (export.ts).
 */
import { HttpError } from '../../lib/errors.js';
import type { AuthUser } from '../identity/users.js';
import { appointmentsDataset } from './appointments.js';
import { careDataset } from './care.js';
import { doctorsDataset } from './doctors.js';
import { followUpDataset } from './followUp.js';
import { leadsDataset } from './leads.js';
import { patientsDataset } from './patients.js';
import { paymentsDataset } from './payments.js';
import { proposalsDataset } from './proposals.js';
import { treatmentsDataset } from './treatments.js';
import type { Dataset, DatasetRow, FilterValues } from './types.js';

/** The datasets in the order a picker lists them. */
export const DATASETS: readonly Dataset[] = [
    patientsDataset,
    appointmentsDataset,
    paymentsDataset,
    leadsDataset,
    treatmentsDataset,
    // For the reports (decisions/0345): treatments without money, each doctor's period, patients to call back, plans proposed.
    careDataset,
    doctorsDataset,
    followUpDataset,
    proposalsDataset,
];

/** The dataset with this key. Errors: HttpError 404 for an unknown key. */
export function datasetOf(key: string): Dataset {
    const found = DATASETS.find((d) => d.key === key);
    if (!found) throw new HttpError(404);
    return found;
}

/** Whether the person holds one of the dataset's permissions in their clinic. */
export function canSeeDataset(user: AuthUser, dataset: Dataset): boolean {
    return dataset.permissions.some((p) => user.can(p));
}

/** The datasets this person may see, for a picker (phase 4's report builder). */
export function datasetsFor(user: AuthUser): Dataset[] {
    return DATASETS.filter((d) => canSeeDataset(user, d));
}

/** Rows and whether there were more than the cap. */
export interface LoadedRows {
    rows: DatasetRow[];
    truncated: boolean;
}

/**
 * The clinic's rows of a dataset with checked filters (filters.ts parseFilters), at most `max`. Result: the
 * rows and `truncated` when more matched. No side effects; the caller checks the person may see it.
 */
export async function loadRows(dataset: Dataset, clinicId: number, filters: FilterValues, max: number): Promise<LoadedRows> {
    const rows = await dataset.load(clinicId, filters, max + 1);
    return { rows: rows.slice(0, max), truncated: rows.length > max };
}
