/**
 * The dashboard's widgets whose data comes after the first paint (decisions/0239): the reports, lab
 * work, the till, a doctor's own earning, and reception's «متقاضیان امروز» and «بیماران بی‌نوبت» (decisions/0300). Here in `Components/rare/` (the background `setup` file,
 * lib/chunks.ts) so the first page of every role stays within the bundle limit: the dashboard loads
 * this file with `lazy()` while their data is fetched, so neither waits for the other.
 * Never computes a figure: every number is the server's, and each one links to its page.
 */
import { Link } from '@inertiajs/react';
import CallButton from '@/Components/CallButton';
import { Badge, EmptyState } from '@/Components/ui';
import type { LabLine, WidgetData } from '@/Components/dashboard/Widgets';
import { DoctorsTable, FunnelTable, KpiTiles } from '@/Components/rare/reports';
import { faDate, faDayShort, faNum, money } from '@/lib/format';

export function KpisWidget({ data }: { data: WidgetData['kpis'] }) {
    return <div className="p-4 sm:px-5"><KpiTiles c={data.current} p={data.previous} /></div>;
}

export function FunnelWidget({ data }: { data: WidgetData['funnel'] }) {
    return <FunnelTable funnel={data} />;
}

export function DoctorsWidget({ data }: { data: WidgetData['doctors'] }) {
    return <DoctorsTable doctors={data.doctors} />;
}

/** A number that opens the list behind it. */
function Count({ label, value, href, tone }: { label: string; value: string; href: string; tone?: 'bad' | 'ok' }) {
    return (
        <Link href={href} className="lift rounded-2xl bg-subtle px-3 py-2.5">
            <p className="text-[12px] text-muted">{label}</p>
            <p className={`font-display text-xl font-bold ${tone === 'bad' ? 'text-bad' : tone === 'ok' ? 'text-ok' : ''}`}>{value}</p>
        </Link>
    );
}

/**
 * The lab board's card (decisions/0293): the doctor's orders to sign, the desk's work back and late, finance's debt
 * to the labs; the role's own part first (`focus`), then the counts.
 */
export function LabWidget({ data }: { data: WidgetData['lab'] }) {
    const at = (filter: string) => route('labwork.index', { filter });
    const lines = (title: string, list: LabLine[]) =>
        list.length > 0 && (
            <div className="border-t border-line px-4 py-3 sm:px-5">
                <p className="mb-1 text-[13px] font-medium">{title}</p>
                <ul className="space-y-1 text-[13px]">
                    {list.map((j) => <li key={j.id} className="truncate"><Link href={route('labwork.show', j.id)} className="hover:text-brand-700">{j.patient.name}</Link> <span className="text-muted">· {j.title} · {j.lab}{j.due_on && ` · موعد ${faDayShort(j.due_on)}`}</span></li>)}
                </ul>
            </div>
        );
    const money_ = data.owed !== null && (
        <div className="grid grid-cols-2 gap-2 px-4 pt-3 sm:px-5">
            <Count label="بدهی به لابراتوارها" value={money(data.owed)} href={route('labwork.accounts')} />
            <Count label="صورت‌حساب سررسیدگذشته" value={faNum(data.overdue_invoices ?? 0)} href={route('labwork.accounts')} tone={data.overdue_invoices ? 'bad' : undefined} />
        </div>
    );
    const sign = lines('دستورهای منتظر امضا', data.to_sign);
    const desk = <>{lines('رسیده، برای تحویل یا امتحان نوبت بدهید', data.back)}{lines('دیرکرده، با لابراتوار تماس بگیرید', data.late)}</>;
    return (
        <>
            {data.mine && <p className="px-4 pt-3 text-[12px] text-muted sm:px-5">کارهای بیماران شما</p>}
            {data.focus === 'finance' && money_}
            {data.counts && (
                <div className="grid grid-cols-2 gap-2 p-4 sm:px-5">
                    <Count label="منتظر امضای پزشک" value={faNum(data.counts.to_sign)} href={at('waiting_doctor')} tone={data.counts.to_sign ? 'bad' : undefined} />
                    <Count label="دیرکرد" value={faNum(data.counts.late)} href={at('late')} tone={data.counts.late ? 'bad' : undefined} />
                    <Count label="رسیده و امتحان" value={faNum(data.counts.back)} href={at('back')} tone={data.counts.back ? 'ok' : undefined} />
                    <Count label="در لابراتوار" value={faNum(data.counts.out)} href={at('sent')} />
                </div>
            )}
            {data.focus === 'doctor' ? <>{sign}{desk}</> : <>{desk}{sign}</>}
            {data.focus !== 'finance' && money_}
        </>
    );
}

/** The doctor's own earning for the last 30 days beside the 30 before. */
export function MyEarningsWidget({ data }: { data: WidgetData['my_earnings'] }) {
    const better = data.current === data.previous ? null : data.current > data.previous;
    return (
        <div className="p-4 sm:px-5">
            <p className="text-[12px] text-muted">از {faDayShort(data.from)} تا امروز</p>
            <p className="mt-1 text-2xl font-bold">{money(data.current)}</p>
            <p className={`mt-1 text-[12px] ${better === null ? 'text-faint' : better ? 'text-ok' : 'text-bad'}`}>۳۰ روز پیش از آن: {money(data.previous)}</p>
            <p className="mt-2 text-[12px] text-muted">دریافتی از بیماران شما: {money(data.collected)}</p>
        </div>
    );
}

/** The till of today and what waits for money. */
export function FinanceWidget({ data }: { data: WidgetData['finance'] }) {
    const payments = route('payments.index');
    return (
        <div className="grid grid-cols-2 gap-2 p-4 sm:px-5">
            <Count label={`دریافتی امروز (${faNum(data.payments_today)} پرداخت)`} value={money(data.received_today)} href={route('till.show')} />
            {data.to_review !== null && <Count label="کارت‌به‌کارت منتظر تأیید" value={faNum(data.to_review)} href={payments} tone={data.to_review ? 'bad' : undefined} />}
            <Count label="نوبت منتظر پرداخت" value={faNum(data.awaiting_payment)} href={payments} />
            <Count label={`قسط عقب‌افتاده (${faNum(data.overdue.count)})`} value={money(data.overdue.amount)} href={payments} tone={data.overdue.count ? 'bad' : undefined} />
        </div>
    );
}

/** One person to call: their page, a line under the name, and «تماس» that asks how it went. */
function CallRow({ href, name, line, mobile, patientId, leadId, tag }: { href: string; name: string; line: string; mobile: string | null; patientId?: number; leadId?: number; tag?: string }) {
    return (
        <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1">
                <Link href={href} className="font-medium hover:text-brand-700">{name}</Link>
                <p className="text-[12px] text-muted">{line}{tag && <> <Badge tone="bad">{tag}</Badge></>}</p>
            </div>
            {mobile && <CallButton number={mobile} patientId={patientId} leadId={leadId} className="btn-ghost min-h-9 px-2 text-[13px]" />}
        </li>
    );
}

/** «متقاضیان امروز»: enquiries whose follow-up day has come, with how many came in today. */
export function LeadsTodayWidget({ data }: { data: WidgetData['leads_today'] }) {
    return (
        <>
            <p className="px-4 pt-3 text-[13px] text-muted sm:px-5">امروز {faNum(data.new_today)} متقاضی تازه · {faNum(data.due_count)} پیگیری</p>
            {data.due.length ? (
                <ul className="divide-y divide-line">
                    {data.due.map((l) => <CallRow key={l.id} href={route('leads.show', l.id)} name={l.name} line={[l.interest, l.next_follow_up_on && `پیگیری ${faDate(l.next_follow_up_on)}`].filter(Boolean).join(' · ')} mobile={l.mobile} leadId={l.id} />)}
                </ul>
            ) : <EmptyState title="پیگیری امروز نمانده است." />}
        </>
    );
}

/** «بیماران بی‌نوبت»: patients in treatment with nothing booked, the lost ones marked. */
export function UnbookedWidget({ data }: { data: WidgetData['unbooked'] }) {
    if (!data.patients.length) return <EmptyState title="همهٔ بیماران در حال درمان نوبت دارند." />;
    return (
        <ul className="divide-y divide-line">
            {data.patients.map((p) => <CallRow key={p.id} href={route('patients.show', p.id)} name={p.name} line={`${faNum(p.days)} روز بی‌نوبت`} mobile={p.mobile} patientId={p.id} tag={p.lost ? 'گم‌شده' : undefined} />)}
        </ul>
    );
}
