/**
 * «سلامت داده» (decisions/0300, owner's go 2026-11-09): the records of the clinic that disagree with each other,
 * for the manager, in plain words: what was found, why it matters, what to do, and each record with its page.
 * They used to be tasks in everyone's inbox, in the software's own words; they are not the clinic's daily work.
 * Reads only; the server computes it when the page opens, so a fixed record leaves the list at once.
 * In the `setup` build file, opened from the counter on «کارهای من».
 */
import { Link } from '@inertiajs/react';
import { Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import { ArrowLeft, Check } from '@/lib/icons';

interface Finding { key: string; title: string; why: string; todo: string; items: Array<{ label: string; link: string }> }

export default function DataHealth({ findings }: { findings: Finding[] }) {
    return (
        <AppLayout title="سلامت داده">
            <PageHeader
                title="سلامت داده"
                subtitle="پرونده‌هایی که اطلاعاتشان با هم جور نیست. هر کدام را باز کنید و درست کنید؛ با درست شدن، از این فهرست می‌رود."
                actions={<Link href={route('tasks.index')} className="btn-secondary"><ArrowLeft size={18} />کارهای من</Link>}
            />
            {findings.length ? (
                <div className="grid gap-4">
                    {findings.map((f) => (
                        <Card key={f.key} title={<span>{f.title} <span className="text-muted">({faNum(f.items.length)})</span></span>} padded={false}>
                            <div className="grid gap-1 px-4 pt-3 text-[13px] sm:px-5">
                                <p className="text-muted">{f.why}</p>
                                <p><span className="font-medium">چه کنید: </span>{f.todo}</p>
                            </div>
                            <ul className="mt-2 divide-y divide-line">
                                {f.items.map((i) => (
                                    <li key={i.link + i.label}><Link href={i.link} className="flex items-center gap-2 px-4 py-3 hover:bg-canvas sm:px-5"><span className="min-w-0 flex-1">{i.label}</span><ArrowLeft size={16} className="text-muted" /></Link></li>
                                ))}
                            </ul>
                        </Card>
                    ))}
                </div>
            ) : (
                <Card><EmptyState title={<span className="inline-flex items-center gap-2"><Check size={18} className="text-ok" />همه‌چیز جور است.</span>} /></Card>
            )}
        </AppLayout>
    );
}
