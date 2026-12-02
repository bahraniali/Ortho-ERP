/**
 * «انبارگردانی» (phase 7.5, decisions/0097): the clinic's counts, newest first, and starting one for a
 * place. A place has at most one open count, so starting again reopens it.
 */
import { Link, useForm } from '@inertiajs/react';
import { Badge, Card, EmptyState, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate } from '@/lib/format';
import { ArrowRight } from '@/lib/icons';

interface Line { id: number; status: string; status_label: string; created_at: string; posted_at: string | null; location: string; by: string | null }

export default function Counts({ counts, locations }: { counts: Line[]; locations: Array<{ id: number; name: string }>; statuses: Record<string, string> }) {
    const form = useForm({ location_id: locations[0]?.id ?? 0 });
    return (
        <AppLayout title="انبارگردانی">
            <PageHeader title="انبارگردانی" subtitle="آنچه در قفسه است را بشمارید؛ اختلاف با دفتر انبار ثبت می‌شود و برای مواد تخمینی، ضریب مصرف پیشنهاد می‌شود." actions={<Link href={route('inventory.index')} className="btn-ghost"><ArrowRight size={16} />انبار</Link>} />
            <Card className="mb-4">
                <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); form.post(route('inventory.counts.store')); }}>
                    <Field label="محل" error={form.errors.location_id} className="min-w-48 flex-1">
                        <select className="input" value={form.data.location_id} onChange={(e) => form.setData('location_id', Number(e.target.value))}>
                            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </select>
                    </Field>
                    <button type="submit" className="btn-primary" disabled={form.processing}>شروع شمارش</button>
                </form>
            </Card>
            {!counts.length ? <EmptyState title="هنوز انبارگردانی نشده" /> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {counts.map((c) => (
                            <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                                <div className="min-w-0 flex-1">
                                    <Link href={route('inventory.counts.show', c.id)} className="font-medium hover:text-brand-700">{c.location}</Link>
                                    <p className="text-muted">{faDate(c.posted_at ?? c.created_at)}{c.by ? ` · ${c.by}` : ''}</p>
                                </div>
                                <Badge tone={c.status === 'draft' ? 'warn' : 'ok'}>{c.status_label}</Badge>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
        </AppLayout>
    );
}
