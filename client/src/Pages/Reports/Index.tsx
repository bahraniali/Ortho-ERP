/**
 * «گزارش‌ها» (decisions/0345): the catalogue of reports the person may see, by audience (ready reports and the
 * existing report pages), then the saved reports of «گزارش‌ساز». The server sends only what the person may open
 * (domain/reports/catalogue.ts); this page only lists it.
 */
import { Link, router } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { BarChart, Plus, Trash2 } from '@/lib/icons';

type Entry =
    | { kind: 'ready'; ref: string; title: string; description: string }
    | { kind: 'link'; ref: string; title: string; description: string; route: string; params?: Record<string, string> };
interface Saved { id: number; name: string; shared: boolean; mine: boolean; dataset_label: string; broken: string | null }
interface Catalogue { audiences: Array<{ key: string; label: string; reports: Entry[] }>; saved: Saved[]; can_build: boolean }

const hrefOf = (e: Entry) => (e.kind === 'ready' ? route('reports.show', e.ref) : route(e.route, e.params));

export default function Index({ catalogue }: { catalogue: Catalogue }) {
    const remove = (s: Saved) => confirm(`گزارش «${s.name}» پاک شود؟`) && router.delete(route('reports.destroy', s.id), { preserveScroll: true });
    return (
        <AppLayout title="گزارش‌ها">
            <PageHeader
                title="گزارش‌ها"
                subtitle="همهٔ عددها از ثبت‌های خود مطب؛ هر گزارش را می‌شود فیلتر کرد، چاپ گرفت، به اکسل برد یا روی «خانه» سنجاق کرد."
                actions={catalogue.can_build && <Link href={route('reports.builder')} className="btn-primary"><Plus size={18} />گزارش‌ساز</Link>}
            />
            {!catalogue.audiences.length && !catalogue.saved.length && <Card><EmptyState title="گزارشی برای نقش شما نیست" /></Card>}
            <div className="grid gap-5">
                {catalogue.audiences.map((a) => (
                    <section key={a.key} aria-labelledby={`aud-${a.key}`}>
                        <h2 id={`aud-${a.key}`} className="mb-2 text-[15px] font-semibold">{a.label}</h2>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {a.reports.map((r) => (
                                <Link key={`${r.kind}-${r.ref}`} href={hrefOf(r)} className="card block p-4 hover:border-brand-200">
                                    <p className="flex items-center gap-2 font-medium"><BarChart size={16} className="shrink-0 text-brand-600" />{r.title}</p>
                                    <p className="mt-1 text-[13px] text-muted">{r.description}</p>
                                </Link>
                            ))}
                        </div>
                    </section>
                ))}
                {catalogue.saved.length > 0 && (
                    <Card title="گزارش‌های ساخته‌شده" padded={false}>
                        <ul className="divide-y divide-line">
                            {catalogue.saved.map((s) => (
                                <li key={s.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                                    <div className="min-w-0 flex-1">
                                        {s.broken ? <p className="font-medium">{s.name}</p> : <Link href={route('reports.show', s.id)} className="font-medium hover:text-brand-700">{s.name}</Link>}
                                        <p className="truncate text-[12px] text-muted">از فهرست «{s.dataset_label}»{s.broken && ` · دیگر با فهرستش جور نیست: ${s.broken}`}</p>
                                    </div>
                                    {s.shared && <Badge tone="brand">مشترک با مطب</Badge>}
                                    {s.broken && <Badge tone="bad">نیاز به اصلاح</Badge>}
                                    {s.mine && <Link href={route('reports.builder', { id: s.id })} className="btn-ghost text-[13px]">ویرایش</Link>}
                                    {s.mine && <button type="button" className="btn-ghost text-[13px] text-bad" onClick={() => remove(s)} aria-label={`پاک کردن ${s.name}`}><Trash2 size={16} /></button>}
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}
            </div>
        </AppLayout>
    );
}
