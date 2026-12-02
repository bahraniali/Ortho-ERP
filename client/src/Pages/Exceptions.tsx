/**
 * «صندوق استثناها» (phase 5.3, decisions/0084): only what the automation could not finish, for the
 * person who can handle it: unconfirmed visits, payments waiting for a person, unfiled scans and
 * receipts, freed slots, overdue tasks, messages that did not reach the patient. Each source links to
 * the screen that handles it; an item leaves once it is handled there. The server picks the sources.
 */
import { Link } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';

interface Source {
    key: string;
    label: string;
    count: number;
    urgency: 'urgent' | 'normal';
    route: { name: string; params?: Record<string, string | number> };
    action: string;
    items: string[];
}

export default function Exceptions({ sources }: { sources: Source[] }) {
    return (
        <AppLayout title="صندوق استثناها">
            <PageHeader title="صندوق استثناها" subtitle="فقط کارهایی که خودکار انجام نشد و از دست شما برمی‌آید. با انجام هر کار در صفحهٔ خودش، از این‌جا می‌رود." />
            {!sources.length ? (
                <EmptyState title="صندوق خالی است">کاری بیرون از روال نمانده است.</EmptyState>
            ) : (
                <div className="grid gap-4 md:grid-cols-2">
                    {sources.map((s) => (
                        <Card key={s.key} title={<span className="flex items-center gap-2">{s.label} <span className="font-normal text-muted">({faNum(s.count)})</span>{s.urgency === 'urgent' && <Badge tone="bad">فوری</Badge>}</span>} actions={<Link href={route(s.route.name, s.route.params)} className="btn-primary min-h-9 px-3">{s.action}</Link>}>
                            {s.items.length ? (
                                <ul className="grid gap-1 text-[13px]">
                                    {s.items.map((item, i) => <li key={i}>{item}</li>)}
                                    {s.count > s.items.length && <li className="text-muted">و {faNum(s.count - s.items.length)} مورد دیگر</li>}
                                </ul>
                            ) : <p className="text-[13px] text-muted">{faNum(s.count)} مورد در انتظار.</p>}
                        </Card>
                    ))}
                </div>
            )}
        </AppLayout>
    );
}
