/**
 * «کارهای انجام‌نشده» (decisions/0020): everything patients of the app are waiting for, urgent first, in
 * one list. Each row opens the screen that handles it; the list refreshes on live events.
 */
import { Link, router } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faNum } from '@/lib/format';
import { AlertTriangle, CheckCircle2, ClipboardText, Message, Photo } from '@/lib/icons';
import { useLive } from '@/lib/live';

interface Item {
    kind: 'message' | 'incident' | 'photos' | 'plan';
    key: string;
    account_id: number;
    clinic_patient_id: number | null;
    patient_name: string;
    title: string;
    detail: string | null;
    at: string | null;
    urgent: boolean;
    count: number | null;
    target: number;
}

const KIND = {
    incident: { label: 'اورژانس', icon: <AlertTriangle size={20} />, tone: 'bg-sun text-sun-ink', open: () => route('app.incidents') },
    message: { label: 'پیام', icon: <Message size={20} />, tone: 'bg-brand-50 text-brand-700', open: (i: Item) => route('app.inbox', { account: i.target }) },
    photos: { label: 'عکس', icon: <Photo size={20} />, tone: 'bg-brand-50 text-brand-700', open: (i: Item) => route('app.photos', { set: i.target }) },
    plan: { label: 'طرح درمان', icon: <ClipboardText size={20} />, tone: 'bg-brand-50 text-brand-700', open: (i: Item) => (i.target ? route('patients.show', i.target) : route('lab.orders')) },
} as const;

export default function Todo({ items }: { items: Item[] }) {
    // Wear syncs are frequent and change nothing here.
    useLive((e) => {
        if (e.type !== 'wear') router.reload({ only: ['items'] });
    }, []);
    const urgent = items.filter((i) => i.urgent).length;
    return (
        <AppLayout title="کارهای انجام‌نشده">
            <PageHeader title="کارهای انجام‌نشده" subtitle={items.length ? `${faNum(items.length)} مورد منتظر شما${urgent ? ` · ${faNum(urgent)} فوری` : ''}` : 'پیام، اورژانس و عکس بیماران و طرح‌های درمان لابراتوار'} />
            <Card padded={false}>
                {items.length ? (
                    <ul className="divide-y divide-line">
                        {items.map((i) => {
                            const k = KIND[i.kind];
                            return (
                                <li key={i.key} className={`flex items-start gap-3 px-4 py-3 sm:px-5 ${i.urgent ? 'border-r-4 border-r-bad' : ''}`}>
                                    <span className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${i.urgent ? 'bg-peach text-peach-ink' : k.tone}`}>{k.icon}</span>
                                    <div className="min-w-0 flex-1">
                                        <p className="flex flex-wrap items-center gap-2">
                                            <span className="font-semibold">{i.count ? `${faNum(i.count)} ${i.title}` : i.title}</span>
                                            {i.urgent && <Badge tone="bad">فوری</Badge>}
                                        </p>
                                        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                                            {i.clinic_patient_id ? <Link href={route('patients.show', i.clinic_patient_id)} className="font-medium text-ink hover:text-brand-700">{i.patient_name}</Link> : <span className="font-medium text-ink">{i.patient_name}</span>}
                                            {i.at && <span>{faDateTime(i.at)}</span>}
                                        </p>
                                        {i.detail && <p className="mt-1 line-clamp-2 text-[13px]">{i.detail}</p>}
                                    </div>
                                    <Link href={k.open(i)} className="btn-secondary shrink-0 text-[13px]">رسیدگی</Link>
                                </li>
                            );
                        })}
                    </ul>
                ) : (
                    <EmptyState title={<span className="flex items-center gap-2"><CheckCircle2 size={18} className="text-ok" />کاری نمانده است</span>}>پیام تازه، اورژانس باز، عکس بازبینی‌نشده یا طرح منتظر تأییدی نیست.</EmptyState>
                )}
            </Card>
        </AppLayout>
    );
}
