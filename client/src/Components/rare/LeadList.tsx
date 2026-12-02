/**
 * The list view of «متقاضیان» (decisions/0023, the second view since the board of decisions/0234): status tabs
 * with their counts and the open enquiries, those whose follow-up day has come first. In Components/rare since
 * phase 4 (decisions/0236) kept the first page within its budget; the page loads it with `lazy()`.
 */
import { Link } from '@inertiajs/react';
import { Badge, Card, EmptyState } from '@/Components/ui';
import { faDay, faNum } from '@/lib/format';
import { Phone, UserPlus } from '@/lib/icons';
import { STATUS_TONES, type Lead, type LeadStatus, type Props } from '@/Pages/Leads/Index';

type ListProps = Pick<Props, 'summary' | 'filters' | 'statuses' | 'sources'> & { leads: Lead[]; go: (next: Partial<Props['filters']>) => void };

export default function LeadList({ leads, summary, filters, statuses, sources, go }: ListProps) {
    const open = summary.counts.new + summary.counts.contacted + summary.counts.booked + summary.counts.consulted;
    const tabs: Array<{ key: string; label: string; n: number; due?: boolean }> = [
        { key: '', label: 'باز', n: open },
        { key: 'due', label: 'پیگیری امروز', n: summary.due, due: true },
        ...(Object.keys(statuses) as LeadStatus[]).map((s) => ({ key: s, label: statuses[s], n: summary.counts[s] })),
    ];
    const activeTab = filters.due ? 'due' : filters.status;
    return (
        <>
            <div className="mb-4 flex flex-wrap gap-2" role="tablist">
                {tabs.map((t) => (
                    <button
                        key={t.key}
                        type="button"
                        role="tab"
                        aria-selected={activeTab === t.key}
                        className={`rounded-full border px-3 py-1.5 text-[13px] ${activeTab === t.key ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-surface text-ink hover:border-brand-300'}`}
                        onClick={() => go(t.due ? { due: true, status: '' } : { status: t.key, due: false })}
                    >
                        {t.label} <span className={activeTab === t.key ? 'opacity-80' : 'text-muted'}>{faNum(t.n)}</span>
                    </button>
                ))}
            </div>
            <Card padded={false}>
                {leads.length ? (
                    <ul className="divide-y divide-line">
                        {leads.map((l) => (
                            <li key={l.id}>
                                <Link href={route('leads.show', l.id)} className="flex items-start gap-3 px-4 py-3 hover:bg-canvas sm:px-5">
                                    <span className="mt-1 text-muted"><UserPlus size={18} /></span>
                                    <div className="min-w-0 flex-1">
                                        <p className="flex flex-wrap items-center gap-2">
                                            <span className="font-medium">{l.name}</span>
                                            <Badge tone={STATUS_TONES[l.status]}>{statuses[l.status]}</Badge>
                                            {l.former_patient && <Badge tone="brand">بیمار قبلی</Badge>}
                                            {l.tags.map((t) => <Badge key={t}>{t}</Badge>)}
                                        </p>
                                        <p className="text-[13px] text-muted">
                                            {sources[l.source] ?? l.source}
                                            {l.interest ? `، ${l.interest}` : ''}
                                            {l.assigned_name ? `، با ${l.assigned_name}` : ''}
                                        </p>
                                    </div>
                                    <div className="shrink-0 text-end text-[13px]">
                                        {l.mobile && <p className="flex items-center gap-1 text-muted" dir="ltr"><Phone size={14} />{l.mobile}</p>}
                                        {l.next_follow_up_on && <p className={l.due ? 'font-medium text-bad' : 'text-muted'}>{l.status === 'deferred' ? 'برگشت' : 'پیگیری'} {faDay(l.next_follow_up_on)}</p>}
                                    </div>
                                </Link>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <EmptyState title={filters.q || filters.tag || filters.status || filters.due ? 'متقاضی‌ای با این فیلتر نیست.' : 'هنوز متقاضی‌ای ثبت نشده است.'}>
                        هر کس که تماس گرفت یا حضوری پرسید را اینجا ثبت کنید تا پیگیری‌اش فراموش نشود.
                    </EmptyState>
                )}
            </Card>
        </>
    );
}
