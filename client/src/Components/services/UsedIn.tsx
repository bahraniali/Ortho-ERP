/**
 * «استفاده در» on a library page (decisions/0211): the treatments that use a library item, each a link to the
 * tab of its treatment page where the link is made. The libraries only define items; a treatment is linked
 * to them from its own page, so this line is read-only.
 */
import { Link } from '@inertiajs/react';
import { Fragment } from 'react';

/** A treatment that uses the item, or a category (`category`) whose contract layer lists it (decisions/0230). */
export interface ServiceRef { id: number; name: string; category?: true }

/** What the server sends: for each item's code or id, the treatments that use it. */
export type UsedInMap = Record<string, ServiceRef[]>;

/**
 * Inputs: the treatments using the item, the treatment page's tab to open, `plain` inside a row that is
 * already a link (a link cannot hold another), which shows the names without links, and `empty`, the line
 * for an item nothing uses, when «در هیچ درمانی به کار نرفته» would mislead (an insurer still covers through
 * its «همهٔ درمان‌ها» row).
 */
export default function UsedIn({ refs = [], tab, plain = false, empty = 'در هیچ درمانی به کار نرفته' }: { refs?: ServiceRef[]; tab: string; plain?: boolean; empty?: string }) {
    if (!refs.length) return <span className="block text-[12px] text-faint">{empty}</span>;
    return (
        <span className="block text-[12px] text-muted">
            استفاده در:{' '}
            {refs.map((s, i) => (
                <Fragment key={s.id}>
                    {i > 0 && '، '}
                    {plain ? s.name : <Link href={s.category ? `${route('services.index')}#c-${s.id}` : `${route('services.edit', s.id)}#${tab}`} className="text-brand-700 hover:underline">{s.category ? `دستهٔ ${s.name}` : s.name}</Link>}
                </Fragment>
            ))}
        </span>
    );
}
