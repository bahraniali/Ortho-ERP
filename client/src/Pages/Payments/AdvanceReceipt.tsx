/** The printable receipt for an advance payment, on the clinic's letterhead. */
import { Link } from '@inertiajs/react';
import { Fragment } from 'react';
import { Card, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { money, toPersianDigits } from '@/lib/format';
import { ArrowRight, Printer } from '@/lib/icons';

interface Receipt {
    id: number;
    clinic: string;
    patient: { id: number; name: string; file_number: number | null };
    amount: number;
    method: string;
    code: string | null;
    day: string;
    service: string | null;
    consent: string;
    by: string | null;
    applied_to: string | null;
}

/**
 * The receipt of a treatment's advance (decisions/0172): what was paid, how, and the consent the
 * patient agreed to, word for word as saved, with lines for both signatures. Printed and handed over.
 */
export default function AdvanceReceipt({ receipt: r }: { receipt: Receipt }) {
    const rows: Array<[string, string]> = [
        ['بیمار', r.patient.name + (r.patient.file_number ? ` · پرونده ${toPersianDigits(String(r.patient.file_number))}` : '')],
        ['مبلغ', money(r.amount)],
        ['روش', r.method + (r.code ? ` · ${toPersianDigits(r.code)}` : '')],
        ['تاریخ', r.day],
        ['برای درمان', r.service ?? 'هنوز معلوم نیست'],
        ['دریافت‌کننده', r.by ?? '—'],
    ];
    return (
        <AppLayout title={`رسید پیش‌دریافت ${r.patient.name}`}>
            <div className="print:hidden">
                <PageHeader title="رسید پیش‌دریافت درمان" subtitle={r.applied_to ? `از قسط اول «${r.applied_to}» کم شد.` : 'هنگام شروع درمان از قسط اول کم می‌شود.'}
                    actions={
                        <>
                            <Link href={route('patients.show', r.patient.id)} className="btn-ghost"><ArrowRight size={18} />پرونده</Link>
                            <button type="button" className="btn-primary" onClick={() => window.print()}><Printer size={18} />چاپ</button>
                        </>
                    } />
            </div>
            <Card>
                <div className="mx-auto grid max-w-lg gap-4 py-2 print:py-10">
                    <div className="text-center">
                        <p className="text-lg font-bold">{r.clinic}</p>
                        <p className="text-[13px] text-muted">رسید پیش‌دریافت درمان · شمارهٔ {toPersianDigits(String(r.id))}</p>
                    </div>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[14px]">
                        {rows.map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k}</dt><dd className="font-medium">{v}</dd></Fragment>)}
                    </dl>
                    <p className="rounded-xl border border-line bg-canvas p-3 text-[13px] leading-7">{r.consent}</p>
                    <div className="grid grid-cols-2 gap-6 pt-8 text-center text-[13px] text-muted">
                        <p className="border-t border-line pt-2">امضای بیمار یا ولی</p>
                        <p className="border-t border-line pt-2">امضای مطب</p>
                    </div>
                </div>
            </Card>
        </AppLayout>
    );
}
