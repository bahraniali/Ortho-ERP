/**
 * «تنظیمات»: every settings screen this person may open, grouped (decisions/0047), around the treatment
 * (decisions/0241): «درمان‌ها» is drawn large, the libraries a treatment connects to in one compact row,
 * and a search box at the top filters every group by label, hint and keywords. It only links: each page
 * checks its own permission on the server.
 */
import { Link } from '@inertiajs/react';
import { useState } from 'react';
import { Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Search } from '@/lib/icons';
import { searchSettings, useSettingsMenu, type SettingsGroup, type SettingsItem } from '@/lib/settingsMenu';

export default function SettingsIndex() {
    const groups = useSettingsMenu();
    const [query, setQuery] = useState('');
    const hits = searchSettings(groups, query, 50);
    const searching = query.trim().length > 0;
    return (
        <AppLayout title="تنظیمات">
            <PageHeader title="تنظیمات" subtitle="هر بخش از مطب را از اینجا تنظیم کنید" />
            {groups.length > 0 && (
                <div className="relative mb-4">
                    <Search size={16} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-faint" />
                    <input className="input pr-9" placeholder="جستجو در تنظیمات: دستمزد، رضایت‌نامه، کیت…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="جستجو در تنظیمات" autoFocus />
                </div>
            )}
            {groups.length === 0 ? (
                <EmptyState title="تنظیمی برای شما باز نیست.">مدیر مطب می‌تواند از «همکاران مطب» به شما دسترسی بدهد.</EmptyState>
            ) : searching ? (
                <Card title="نتیجهٔ جستجو" padded={false}>
                    {hits.length ? <ItemList items={hits} /> : <p className="p-5 text-center text-muted">چیزی با این نام در تنظیمات نیست.</p>}
                </Card>
            ) : (
                <div className="grid grid-cols-1 gap-4">
                    {groups.map((g) => <GroupCard key={g.label} group={g} />)}
                </div>
            )}
        </AppLayout>
    );
}

/** One group: its primary item large and alone, the plain items two a row, the libraries in a compact row. */
function GroupCard({ group }: { group: SettingsGroup }) {
    const primary = group.items.filter((i) => i.primary);
    const libraries = group.items.filter((i) => i.library && !i.primary);
    const plain = group.items.filter((i) => !i.primary && !i.library);
    return (
        <Card title={group.label} padded={false}>
            {primary.map((i) => (
                <Link key={i.route} href={route(i.route)} className="flex items-center gap-4 border-b border-line px-4 py-4 transition-colors hover:bg-canvas sm:px-5">
                    <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white">{i.icon}</span>
                    <span className="min-w-0">
                        <span className="block text-[16px] font-semibold">{i.label}</span>
                        <span className="block text-[13px] text-muted">همهٔ تنظیمات هر درمان در صفحهٔ خودش</span>
                    </span>
                </Link>
            ))}
            {plain.length > 0 && <ItemList items={plain} />}
            {libraries.length > 0 && (
                <div className="px-4 py-3 sm:px-5">
                    <p className="mb-2 text-[13px]"><span className="font-medium">کتابخانه‌های درمان</span><span className="text-faint"> · فقط تعریف؛ هر درمان از صفحهٔ خودش به آن‌ها وصل می‌شود</span></p>
                    <ul className="flex flex-wrap gap-2">
                        {libraries.map((i) => (
                            <li key={i.route}>
                                <Link href={route(i.route)} title={i.hint} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] transition-colors hover:border-brand-300 hover:bg-canvas">
                                    <span className="text-brand-700 [&>svg]:size-4">{i.icon}</span>{i.label}
                                </Link>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </Card>
    );
}

/** The plain two-column list of settings links. */
function ItemList({ items }: { items: SettingsItem[] }) {
    return (
        <ul className="grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:divide-y-0">
            {items.map((i) => (
                <li key={i.route}>
                    <Link href={route(i.route)} className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-canvas sm:px-5">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">{i.icon}</span>
                        <span className="min-w-0">
                            <span className="block font-medium">{i.label}</span>
                            <span className="block truncate text-[13px] text-muted">{i.hint}</span>
                        </span>
                    </Link>
                </li>
            ))}
        </ul>
    );
}
