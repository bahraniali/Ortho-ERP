/**
 * Settings → «یادآورها و کارهای خودکار» (decisions/0300, owner's go 2026-11-09): every reminder and automatic task
 * of the clinic on one page, each as one row «وقتی … ← برای …» with whether it makes a task or sends a message, one
 * switch and, where it goes to one role, that role. Until now they were spread over five screens.
 *
 * Rules: the rows and what each may change come from the server's registry (domain/reminders/registry.ts), so a
 * new kind of rule (a treatment's conditions) appears here without client changes; only the switch and the role are
 * saved here, everything else on the row's own page, which the row links to; each change is saved at once.
 * Never: decide who may change a row; the server sends only the rows this person may change and checks again.
 * In the `setup` build file, like every settings page.
 * Since decisions/0320 it is one tab of a settings pair (Components/SettingsTabs).
 */
import { Link, router } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, PageHeader, Toggle } from '@/Components/ui';
import SettingsTabs from '@/Components/SettingsTabs';
import AppLayout from '@/Layouts/AppLayout';
import { ArrowLeft, Search } from '@/lib/icons';

/** One row, as the registry sends it. */
interface Row {
    key: string; area: string; title: string; when: string; to: string; does: 'task' | 'message';
    enabled: boolean; role: string | null; roleEditable: boolean; edit: { route: string; label: string } | null;
}

export default function Reminders({ rows, roles }: { rows: Row[]; roles: Record<string, string> }) {
    const [q, setQ] = useState('');
    const shown = q.trim() ? rows.filter((r) => `${r.title} ${r.when} ${r.to} ${r.area}`.includes(q.trim())) : rows;
    const areas = [...new Set(shown.map((r) => r.area))];
    return (
        <AppLayout title="یادآورها و کارهای خودکار">
            <SettingsTabs group="follow" />
            <PageHeader title="یادآورها و کارهای خودکار" subtitle="هر ردیف: وقتی چه شود، برای چه کسی کار ساخته شود یا پیام برود. روشن و خاموش کردن و نقش همین‌جا؛ متن و جزئیات در صفحهٔ خود هر ردیف." />
            <label className="relative mb-4 block max-w-sm">
                <Search size={16} className="absolute top-1/2 right-3 -translate-y-1/2 text-muted" />
                <input className="input pr-9" placeholder="جست‌وجو: متقاضی، قسط، لابراتوار…" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            {areas.length ? (
                <div className="grid gap-4">
                    {areas.map((area) => (
                        <Card key={area} title={area} padded={false}>
                            <ul className="divide-y divide-line">{shown.filter((r) => r.area === area).map((r) => <ReminderRow key={r.key} row={r} roles={roles} />)}</ul>
                        </Card>
                    ))}
                </div>
            ) : <Card><EmptyState title="ردیفی پیدا نشد." /></Card>}
        </AppLayout>
    );
}

/** One rule: its sentence, its switch and role (saved at once), and the link to the rest of it. */
function ReminderRow({ row, roles }: { row: Row; roles: Record<string, string> }) {
    const save = (change: { enabled: boolean; role: string | null }) => router.put(route('settings.reminders.update'), { key: row.key, ...change }, { preserveScroll: true });
    return (
        <li className="flex flex-wrap items-start gap-3 px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1 basis-64">
                <p className="flex flex-wrap items-center gap-2 font-medium">{row.title}<Badge tone={row.does === 'task' ? 'brand' : 'gray'}>{row.does === 'task' ? 'کار' : 'پیام'}</Badge></p>
                <p className="text-[13px] text-muted">وقتی {row.when} ← برای {row.to}</p>
                {row.edit && <Link href={route(row.edit.route)} className="mt-1 inline-flex items-center gap-1 text-[12px] text-brand-700 hover:underline"><ArrowLeft size={12} />{row.edit.label}</Link>}
            </div>
            <div className="flex items-center gap-3">
                {row.roleEditable && (
                    <select className="input min-h-9 w-auto py-1 text-[13px]" aria-label={`نقش «${row.title}»`} value={row.role ?? ''} onChange={(e) => save({ enabled: row.enabled, role: e.target.value || null })}>
                        {!row.role && <option value="">نقش را انتخاب کنید</option>}
                        {Object.entries(roles).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select>
                )}
                <Toggle checked={row.enabled} onChange={(enabled) => save({ enabled, role: row.role })} label={<span className="sr-only">{row.title}</span>} />
            </div>
        </li>
    );
}
