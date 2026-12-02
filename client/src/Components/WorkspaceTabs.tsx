/**
 * The three tabs of «فضای کار» (decisions/0320, owner's go 2026-11-13: «بله، فضای کار»): «کارهای من» (the one inbox),
 * «پیگیری‌ها» (the follow-up lists: enquiries, patients with nothing booked, the waitlist, each its own page) and
 * «کارهای تیم» (the manager's board). Drawn at the top of every page the workspace holds, so the follow-up pages read
 * as part of it and the menu needs one entry.
 * Since decisions/0321 (owner's go 2026-11-13) «متقاضیان» is a tab of its own, so the board is two taps from anywhere
 * instead of three, and the bar opens with the place's name «فضای کار», the word the menu and the phone bar use, so a
 * person who tapped it sees where they arrived.
 * Rules: a tab shows only to whoever its page lets in (the server checks every page again); the patients' follow-up
 * and waitlist pages count as «پیگیری‌ها». Never: fetch anything; it is links only.
 */
import { Link, usePage } from '@inertiajs/react';
import type { SharedProps } from '@/types';

/** The pages each tab holds, by route name. */
const TABS = [
    { key: 'mine', label: 'کارهای من', route: 'tasks.index', holds: ['tasks.index', 'tasks.show', 'tasks.recurring', 'data_health'], permission: 'tasks.view' },
    { key: 'leads', label: 'متقاضیان', route: 'leads.index', holds: ['leads.*'], permission: 'patients.view' },
    { key: 'follow', label: 'پیگیری‌ها', route: 'tasks.follow_ups', holds: ['tasks.follow_ups', 'follow_up', 'waitlist'], permission: 'tasks.view' },
    { key: 'team', label: 'کارهای تیم', route: 'tasks.team', holds: ['tasks.team'], permission: 'tasks.oversee' },
] as const;

export default function WorkspaceTabs() {
    const { auth } = usePage<SharedProps>().props;
    const tabs = TABS.filter((t) => auth?.permissions.includes(t.permission));
    // Someone without «کارهای من» keeps the old separate menu items; the tabs would lead nowhere for them.
    if (!tabs.some((t) => t.key === 'mine')) return null;
    return (
        <div className="mb-4">
            <p className="mb-1 text-[13px] font-medium text-muted">فضای کار</p>
            <nav className="flex gap-1 overflow-x-auto border-b border-line" aria-label="فضای کار">
                {tabs.map((t) => {
                    const active = t.holds.some((m) => route().current(m));
                    return (
                        <Link key={t.key} href={route(t.route)} aria-current={active ? 'page' : undefined} className={`press -mb-px flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-[15px] ${active ? 'border-brand-500 font-semibold text-brand-700' : 'border-transparent text-muted hover:text-ink'}`}>
                            {t.label}
                        </Link>
                    );
                })}
            </nav>
        </div>
    );
}
