/** The printable QR cover sheet that goes in front of a patient's papers in the scanner (decisions/0069). */
import { Link } from '@inertiajs/react';
import { Card, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ArrowRight, Printer } from '@/lib/icons';

interface Sheet { code: string; patient_id: number; patient: string; treatment: string | null; kind_label: string | null }

/**
 * The printable QR cover sheet (decisions/0069): put it in front of a patient's papers in the
 * scanner, and «مدارک بی‌پرونده» suggests this patient for the pages after it. The code under the QR
 * is for a PDF or a page the camera cannot read.
 */
export default function CoverSheet({ sheet, qr }: { sheet: Sheet; qr: string }) {
    const code = `${sheet.code.slice(0, 4)} ${sheet.code.slice(4)}`;
    return (
        <AppLayout title={`برگهٔ اول مدارک بیمار ${sheet.patient}`}>
            <div className="print:hidden">
                <PageHeader title="برگهٔ اول مدارک بیمار" subtitle="این برگه را چاپ کنید و پیش از مدارک همین بیمار در اسکنر بگذارید."
                    actions={
                        <>
                            <Link href={route('patients.show', sheet.patient_id)} className="btn-ghost"><ArrowRight size={18} />پرونده</Link>
                            <button type="button" className="btn-primary" onClick={() => window.print()}><Printer size={18} />چاپ</button>
                        </>
                    } />
            </div>
            <Card>
                <div className="mx-auto grid max-w-md justify-items-center gap-4 py-6 text-center print:py-16">
                    <p className="text-[13px] text-muted">برگهٔ اول مدارک</p>
                    <p className="text-2xl font-bold">{sheet.patient}</p>
                    {(sheet.treatment || sheet.kind_label) && <p className="text-[15px]">{[sheet.treatment, sheet.kind_label].filter(Boolean).join(' · ')}</p>}
                    <img src={qr} alt={`QR کد ${code}`} className="size-64" />
                    <p className="ltr font-mono text-3xl font-semibold tracking-[0.3em]">{code}</p>
                    <p className="max-w-xs text-[13px] text-muted">برگه‌های بعد از این برگه تا برگهٔ اول مدارک بعدی، برای همین بیمار پیشنهاد می‌شوند و پیش از ثبت در پرونده دیده و تأیید می‌شوند.</p>
                </div>
            </Card>
        </AppLayout>
    );
}
