/**
 * «خروجی اکسل» (decisions/0341): the button at the end of a list that downloads the same list, with the
 * filters the page has now, as an Excel file (GET exports.download with the page's own query parameters).
 *
 * Rules: shown only to whoever holds `data.export`; the server checks that and the list's own permission
 * again, caps the file at 50,000 rows and says so inside it. A plain link, so the browser downloads the file
 * itself (no Inertia visit).
 * Never: build the file in the browser, or send anything but the page's filters.
 */
import { usePage } from '@inertiajs/react';
import { Download } from '@/lib/icons';
import type { SharedProps } from '@/types';

/** A filter as the page holds it; empty, null and false are left out of the link. */
type FilterValue = string | number | boolean | null | undefined;

/** The page's filters as query parameters: true as "1", empty values dropped. */
function queryOf(filters: Record<string, FilterValue>): Record<string, string> {
    return Object.fromEntries(
        Object.entries(filters)
            .filter(([, v]) => v !== '' && v !== null && v !== undefined && v !== false)
            .map(([k, v]) => [k, v === true ? '1' : String(v)]),
    );
}

/**
 * The button. `dataset`: the server's dataset key (patients, appointments, payments, leads, treatments);
 * `filters`: the page's current filters under the page's own parameter names.
 */
export default function ExportButton({ dataset, filters = {} }: { dataset: string; filters?: Record<string, FilterValue> }) {
    const { auth } = usePage<SharedProps>().props;
    if (!auth?.permissions.includes('data.export')) return null;
    return (
        <div className="mt-4 flex items-center justify-end gap-3">
            <span className="text-[12px] text-faint">همین فهرست با همین فیلترها، تا ۵۰٬۰۰۰ ردیف</span>
            <a href={route('exports.download', { dataset, ...queryOf(filters) })} className="btn-secondary" download>
                <Download size={16} />
                خروجی اکسل
            </a>
        </div>
    );
}
