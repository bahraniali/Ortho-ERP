/**
 * The shape of a dataset (decisions/0341): one list of the clinic's records described once, as data +
 * filters + presentation, so the Excel export (phase 1), the reports (phase 4: group and sum over the same
 * columns) and filtered backups (phase 5: the same filters choosing rows) read the same rows the list page
 * shows.
 *
 * Rules it guarantees: a loader reads only the clinic it is given and applies only filters that
 * parseFilters checked against the dataset's own list; a row holds raw values (rials as numbers, days as
 * ISO dates, instants as Date, enums as their keys), the presentation is the caller's.
 * Never: hold national codes or medical alerts (those stay in backups only, owner's go 2026-11-15).
 */
import type { ModuleName } from '../app/modules.js';
import type { Permission } from '../identity/roles.js';
import type { IsoDate } from '../../lib/time.js';

/**
 * How a column's values read: text, a plain number, rials (`money`), a day (ISO date), an instant
 * (`datetime`, a Date), one of fixed keys (`enum`, with Persian labels) or yes/no (`bool`).
 */
export type ColumnKind = 'text' | 'number' | 'money' | 'date' | 'datetime' | 'enum' | 'bool';

/** One column of a dataset. */
export interface DatasetColumn {
    key: string;
    /** Persian header, as the list shows it. */
    label: string;
    kind: ColumnKind;
    /** For `enum`: each key's Persian label (a key with none is shown as is). */
    labels?: Readonly<Record<string, string>>;
    /** Reports may group rows by it (phase 4). */
    groupable?: boolean;
    /** Reports may add it up (phase 4); only number and money columns are. */
    summable?: boolean;
    /** Width in characters in Excel (default by kind). */
    width?: number;
}

/**
 * How a filter is given in the query string: free `text`, one of fixed keys (`enum`), `bool` ("1"/"true"),
 * one `date` (ISO), a `date_range` (`<key>_from` and `<key>_to`, ISO, either may be missing) or a `staff`
 * member's id.
 */
export type FilterKind = 'text' | 'enum' | 'bool' | 'date' | 'date_range' | 'staff';

/** One filter of a dataset; its key is the list page's own query parameter, so the page's URL filters the export. */
export interface DatasetFilter {
    key: string;
    label: string;
    kind: FilterKind;
    /** For `enum`: the accepted keys and their Persian labels. */
    options?: Readonly<Record<string, string>>;
}

/** A `date_range` filter's value; null for an open end. */
export interface DateRange {
    from: IsoDate | null;
    to: IsoDate | null;
}

/** A checked filter value: text and enum keys as strings, staff ids as numbers, bools, dates as ISO strings. */
export type FilterValue = string | number | boolean | DateRange;

/** The filters asked, checked by parseFilters: only the dataset's own keys, only valid values. */
export type FilterValues = Readonly<Record<string, FilterValue>>;

/** One value of a row; null is empty. */
export type DatasetCell = string | number | boolean | Date | null;

/** One row: a value per column key. */
export type DatasetRow = Readonly<Record<string, DatasetCell>>;

/** A list of the clinic's records as the exports and reports read it. */
export interface Dataset {
    key: string;
    /** Persian name (the Excel file and sheet are named after it). */
    label: string;
    /** Any one of these lets a person see it: the list page's own permission. */
    permissions: readonly Permission[];
    /** The module the list page needs (needsModule), or null when it has none. */
    module: ModuleName | null;
    columns: readonly DatasetColumn[];
    filters: readonly DatasetFilter[];
    /**
     * The clinic's rows with the filters applied, in the list page's order, at most `limit`. Only the given
     * clinic's rows; no side effects.
     */
    load(clinicId: number, filters: FilterValues, limit: number): Promise<DatasetRow[]>;
}
