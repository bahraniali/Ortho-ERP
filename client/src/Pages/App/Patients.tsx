/** The patient app's patients: who has the app, their plan and activity, with the capacity banner on top. */
import { Link, router, usePage } from '@inertiajs/react';
import { useMemo, useState } from 'react';
import { packagesUrl, type TreatmentType } from '@/Components/AppPatientPlan';
import { TIER_LABEL } from '@/Components/AppPatientCard';
import { Badge, Card, ChoiceCards, EmptyState, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faDateTime, faNum, toLatinDigits, toman, toPersianDigits } from '@/lib/format';
import type { SharedProps } from '@/types';
import { Search, Smartphone } from '@/lib/icons';

interface Row {
    account_id: number;
    patient_id: number | null;
    name: string;
    mobile: string;
    treatment_type: string | null;
    tier: 'full' | 'basic';
    wear_hours_7d: number | null;
    last_photo_at: string | null;
    unread_messages: number;
    open_incidents: number;
    last_seen_at: string | null;
    finished_at: string | null;
    doctor: string | null;
}
interface Capacity { total: number; used: number; free_aligner: number }
/** Paying per active patient per month through Ortho Core (decisions/0019), or the lab's packages. */
interface Billing {
    core: boolean;
    price_rials: number | null;
    default_access: boolean;
    usage: { period: string; active: number; free_lab: number; blocked: boolean; bills: Array<{ period: string; quantity: number; amount_rials: number | null; status: string }> };
}

type Filter = 'active' | 'attention' | 'finished' | 'all';
const FILTERS: Array<{ value: Filter; label: string }> = [{ value: 'active', label: 'در درمان' }, { value: 'attention', label: 'نیاز به توجه' }, { value: 'finished', label: 'پایان‌یافته' }, { value: 'all', label: 'همه' }];

export default function AppPatients({ patients, capacity, billing, treatment_labels }: { patients: Row[]; capacity: Capacity; billing: Billing; treatment_labels: Record<TreatmentType, string> }) {
    const { auth } = usePage<SharedProps>().props;
    const canSet = auth!.permissions.includes('settings.manage');
    const [term, setTerm] = useState('');
    const [filter, setFilter] = useState<Filter>('active');
    const rows = useMemo(() => {
        const q = toLatinDigits(term.trim());
        return patients.filter((p) => {
            if (filter === 'active' && p.finished_at) return false;
            if (filter === 'finished' && !p.finished_at) return false;
            if (filter === 'attention' && !(p.unread_messages > 0 || p.open_incidents > 0)) return false;
            return !q || p.name.includes(q) || p.mobile.includes(q);
        });
    }, [patients, term, filter]);
    const open = (p: Row) => p.patient_id && router.visit(route('patients.show', p.patient_id));
    const full = capacity.total > 0 && capacity.used >= capacity.total;
    const attention = patients.filter((p) => p.unread_messages > 0 || p.open_incidents > 0).length;
    const wear = (p: Row) => (p.wear_hours_7d === null ? '—' : `${faNum(Math.round(p.wear_hours_7d))} س`);
    const seen = (p: Row) => (p.last_seen_at ? faDateTime(p.last_seen_at) : 'هنوز وارد نشده');

    return (
        <AppLayout title="اپلیکیشن بیمار" wide>
            <PageHeader
                title="اپلیکیشن بیمار"
                subtitle={
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>{faNum(patients.length)} بیمار در اپلیکیشن</span>
                        {billing.core ? (
                            <span>این ماه {faNum(billing.usage.active - billing.usage.free_lab)} بیمار فعال{billing.usage.free_lab > 0 && <span className="text-faint"> (+{faNum(billing.usage.free_lab)} بیمار لابراتوار رایگان)</span>}، {billing.price_rials ? `هر بیمار ${toman(billing.price_rials)} در ماه` : 'فعلاً رایگان'}</span>
                        ) : (
                            <span className={full ? 'text-warn' : ''}>ظرفیت پکیج: {faNum(capacity.used)} از {faNum(capacity.total)}{capacity.free_aligner > 0 && <span className="text-faint"> (+{faNum(capacity.free_aligner)} الاینر آزاد)</span>}</span>
                        )}
                        {attention > 0 && <span className="text-bad">{faNum(attention)} نیاز به توجه</span>}
                    </span>
                }
                actions={billing.core ? undefined : <a href={packagesUrl()} className={full ? 'btn-primary' : 'btn-secondary'}>خرید پکیج</a>}
            />
            {billing.core && billing.usage.blocked && (
                <p role="alert" className="mb-4 rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">
                    هزینهٔ اپلیکیشن بیمار در ماه گذشته از کیف پول کم نشد؛ بیماران فعلی اپلیکیشن را دارند، ولی تا شارژ کیف پول بیمار تازه اضافه نمی‌شود. <Link href={route('settings.messaging')} className="underline">شارژ کیف پول</Link>
                </p>
            )}
            {canSet && (
                <div className="mb-4">
                    <Toggle checked={billing.default_access} onChange={(on) => router.put(route('app.default_access'), { on }, { preserveScroll: true })} label="بیماران تازه به‌طور پیش‌فرض به اپلیکیشن دسترسی داشته باشند" />
                </div>
            )}
            <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_auto]">
                <div className="relative">
                    <Search size={18} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-faint" />
                    <input type="search" className="input min-h-11 pr-10" placeholder="جستجو با نام یا موبایل" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="جستجوی بیمار در اپلیکیشن" />
                </div>
                <ChoiceCards size="sm" columns={4} value={filter} onChange={(v: Filter) => setFilter(v)} options={FILTERS} label="فیلتر" />
            </div>
            <Card padded={false}>
                {rows.length ? (
                    <>
                        <table className="data-table hidden md:table">
                            <thead><tr><th>نام</th><th>درمان</th><th>سطح</th><th>استفاده ۷ روز</th><th>آخرین عکس</th><th>خوانده‌نشده</th><th>مشکل باز</th><th>آخرین بازدید</th></tr></thead>
                            <tbody>
                                {rows.map((p) => (
                                    <tr key={p.account_id} className={p.patient_id ? 'cursor-pointer hover:bg-canvas' : ''} onClick={() => open(p)}>
                                        <td>
                                            {p.patient_id ? <Link href={route('patients.show', p.patient_id)} className="font-medium hover:text-brand-700">{p.name}</Link> : <span className="font-medium">{p.name}</span>}
                                            <span className="ltr block text-right text-[12px] text-muted">{toPersianDigits(p.mobile)}{p.doctor && <span className="rtl"> · {p.doctor}</span>}</span>
                                        </td>
                                        <td>{p.treatment_type ? treatment_labels[p.treatment_type as TreatmentType] ?? p.treatment_type : '—'}{p.finished_at && <span className="block text-[12px] text-faint">پایان‌یافته</span>}</td>
                                        <td><Badge tone={p.tier === 'full' ? 'brand' : 'gray'}>{TIER_LABEL[p.tier]}</Badge></td>
                                        <td>{wear(p)}</td>
                                        <td>{p.last_photo_at ? faDate(p.last_photo_at) : '—'}</td>
                                        <td>{p.unread_messages ? <Badge tone="warn">{faNum(p.unread_messages)}</Badge> : <span className="text-faint">۰</span>}</td>
                                        <td>{p.open_incidents ? <Badge tone="bad">{faNum(p.open_incidents)}</Badge> : <span className="text-faint">۰</span>}</td>
                                        <td className="text-muted">{seen(p)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <ul className="divide-y divide-line md:hidden">
                            {rows.map((p) => (
                                <li key={p.account_id}>
                                    <button type="button" className="flex min-h-14 w-full items-center justify-between gap-2 px-4 py-3 text-right" onClick={() => open(p)}>
                                        <span>
                                            <span className="block font-medium">{p.name}</span>
                                            <span className="block text-[12px] text-muted">{p.treatment_type ? treatment_labels[p.treatment_type as TreatmentType] : '—'} · {wear(p)} · {seen(p)}</span>
                                        </span>
                                        <span className="flex flex-wrap justify-end gap-1">
                                            <Badge tone={p.tier === 'full' ? 'brand' : 'gray'}>{TIER_LABEL[p.tier]}</Badge>
                                            {p.unread_messages > 0 && <Badge tone="warn">{faNum(p.unread_messages)} پیام</Badge>}
                                            {p.open_incidents > 0 && <Badge tone="bad">{faNum(p.open_incidents)} مشکل</Badge>}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </>
                ) : (
                    <EmptyState title={patients.length ? 'بیماری با این مشخصات پیدا نشد.' : 'هنوز بیماری به اپلیکیشن متصل نشده است.'} action={!patients.length && <Link href={route('patients.index')} className="btn-primary"><Smartphone size={18} />انتخاب بیمار از پرونده‌ها</Link>}>
                        {!patients.length && 'از صفحه هر بیمار، در کارت «اپلیکیشن بیمار»، اپلیکیشن را فعال کنید.'}
                    </EmptyState>
                )}
            </Card>
        </AppLayout>
    );
}
