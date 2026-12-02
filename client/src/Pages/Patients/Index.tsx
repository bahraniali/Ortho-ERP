/**
 * «بیماران»: people who started a treatment, with search, the ready filters and labels, and per row
 * the last visit, next visit and what the patient owes (decisions/0204). Consultees are on the CRM board,
 * not here (decisions/0235); a line says how many the search finds there. Every figure comes from the
 * server.
 */
import { Link, router, usePage } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import ExportButton from '@/Components/ExportButton';
import { Badge, Card, EmptyState, PageHeader, Pagination } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faDayShort, faNum, money, toLatinDigits, toPersianDigits } from '@/lib/format';
import { Search, UserPlus } from '@/lib/icons';
import type { Page, SharedProps } from '@/types';

interface Row { id: number; first_name: string; last_name: string; mobile: string | null; national_code: string | null; file_no: number | null; treatments: string[]; last_visit: string | null; next_visit: string | null; balance: number; tags: string[] }
type Filter = 'treating' | 'debt' | 'behind' | 'lost';
interface Narrow { filter: Filter | null; tag: string | null }

/** «بدهکار ۲٬۰۰۰٬۰۰۰» in red, a credit in green, nothing when settled. */
function Balance({ amount }: { amount: number }) {
    if (!amount) return <span className="text-faint">—</span>;
    return amount > 0 ? <span className="text-bad">بدهکار {money(amount)}</span> : <span className="text-ok">بستانکار {money(-amount)}</span>;
}

/** The last visit and the next one, in a line. */
const visitsText = (p: Row) => `${p.last_visit ? `آخرین ویزیت ${faDayShort(p.last_visit)}` : 'بی ویزیت'} · ${p.next_visit ? `نوبت ${faDateTime(p.next_visit)}` : 'بی نوبت'}`;

/** The file number: everyone listed has one (decisions/0235). */
function FileTag({ fileNo }: { fileNo: number | null }) {
    return <span className="text-[12px] text-faint">پروندهٔ {faNum(fileNo)}</span>;
}

export default function PatientsIndex({ patients, q, filter, filters, tag, tags, consultees }: { patients: Page<Row>; q: string; filter: Filter | null; filters: Record<Filter, string>; tag: string | null; tags: string[]; consultees: number }) {
    const { auth } = usePage<SharedProps>().props;
    const [term, setTerm] = useState(q);
    const now: Narrow = { filter, tag };
    const visit = (n: Narrow, t: string) => router.get(route('patients.index'), { ...(t ? { q: toLatinDigits(t) } : {}), ...(n.filter ? { filter: n.filter } : {}), ...(n.tag ? { tag: n.tag } : {}) }, { preserveState: true, replace: true });
    useEffect(() => {
        if (term === q) return;
        const t = setTimeout(() => visit(now, term), 300);
        return () => clearTimeout(t);
    }, [term]);
    const chip = (key: string, pressed: boolean, label: string, next: Narrow) => (
        <button key={key} type="button" onClick={() => visit(next, term)} aria-pressed={pressed}
            className={`min-h-9 rounded-full border px-3 text-[13px] transition-colors ${pressed ? 'border-brand-300 bg-brand-50 font-medium text-brand-700' : 'border-line text-muted hover:bg-canvas'}`}>
            {label}
        </button>
    );
    return (
        <AppLayout title="بیماران">
            <PageHeader title="بیماران" subtitle={`${faNum(patients.total)} پرونده`} actions={auth!.permissions.includes('patients.manage') && <Link href={route('patients.create')} className="btn-primary"><UserPlus size={18} />بیمار جدید</Link>} />
            <div className="relative mb-4">
                <Search size={18} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-faint" />
                <input type="search" className="input min-h-11 pr-10" placeholder="جستجو با نام، موبایل، کد ملی یا شمارهٔ پرونده" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="جستجوی بیمار" />
            </div>
            <div className="mb-4 flex flex-wrap items-center gap-2">
                {(Object.keys(filters) as Filter[]).map((f) => chip(f, filter === f, filters[f], { ...now, filter: filter === f ? null : f }))}
                {tags.length > 0 && (
                    <select className="input max-w-48 min-h-9 py-1 text-[13px]" value={tag ?? ''} onChange={(e) => visit({ ...now, tag: e.target.value || null }, term)} aria-label="برچسب">
                        <option value="">همهٔ برچسب‌ها</option>
                        {tags.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                )}
            </div>
            {consultees > 0 && (
                <Link href={route('leads.index', q ? { view: 'list', q } : {})} className="mb-3 block text-[13px] text-brand-700">{faNum(consultees)} متقاضی بی‌درمان در «متقاضیان»</Link>
            )}
            <Card padded={false}>
                {patients.data.length ? (
                    <>
                        <table className="data-table hidden md:table">
                            <thead><tr><th>نام</th><th>پرونده</th><th>موبایل</th><th>آخرین ویزیت</th><th>نوبت بعدی</th><th>مانده</th><th>درمان فعال</th></tr></thead>
                            <tbody>
                                {patients.data.map((p) => (
                                    <tr key={p.id} className="cursor-pointer hover:bg-canvas" onClick={() => router.visit(route('patients.show', p.id))}>
                                        <td>
                                            <Link href={route('patients.show', p.id)} className="font-medium hover:text-brand-700">{p.first_name} {p.last_name}</Link>
                                            {p.tags.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{p.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>}
                                        </td>
                                        <td><FileTag fileNo={p.file_no} /></td>
                                        <td className="ltr text-right">{p.mobile ? toPersianDigits(p.mobile) : '—'}</td>
                                        <td className="text-muted">{p.last_visit ? faDayShort(p.last_visit) : '—'}</td>
                                        <td className="text-muted">{p.next_visit ? faDateTime(p.next_visit) : '—'}</td>
                                        <td><Balance amount={p.balance} /></td>
                                        <td><div className="flex flex-wrap gap-1">{p.treatments.map((t) => <Badge key={t} tone="brand">{t}</Badge>)}</div></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <ul className="divide-y divide-line md:hidden">
                            {patients.data.map((p) => (
                                <li key={p.id}>
                                    <Link href={route('patients.show', p.id)} className="flex min-h-14 items-center justify-between gap-2 px-4 py-3">
                                        <span>
                                            <span className="flex items-center gap-2 font-medium">{p.first_name} {p.last_name} <FileTag fileNo={p.file_no} /></span>
                                            <span className="ltr block text-right text-[12px] text-muted">{p.mobile ? toPersianDigits(p.mobile) : ''}</span>
                                            <span className="block text-[12px] text-muted">{visitsText(p)}</span>
                                            {p.balance !== 0 && <span className="block text-[12px]"><Balance amount={p.balance} /></span>}
                                        </span>
                                        <span className="flex flex-wrap justify-end gap-1">{p.treatments.map((t) => <Badge key={t} tone="brand">{t}</Badge>)}</span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                        <Pagination data={patients} />
                    </>
                ) : (
                    <EmptyState title={q || filter || tag ? 'بیماری با این مشخصات پیدا نشد.' : 'هنوز بیماری ثبت نشده است.'} action={auth!.permissions.includes('patients.manage') && <Link href={route('patients.create')} className="btn-primary"><UserPlus size={18} />ثبت اولین بیمار</Link>} />
                )}
            </Card>
            <ExportButton dataset="patients" filters={{ q, filter, tag }} />
        </AppLayout>
    );
}
