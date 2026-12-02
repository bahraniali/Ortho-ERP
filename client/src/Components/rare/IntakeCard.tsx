/**
 * «فرم پیش‌پذیرش» on the record's page (decisions/0106): send the link, copy it to give by hand, read
 * what the patient sent and press «ثبت در پرونده». Fields already on the record are not replaced
 * (the server decides); the card only says so.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Card } from '@/Components/ui';
import { faDate, toPersianDigits } from '@/lib/format';
import { ClipboardCheck, Copy, Send } from '@/lib/icons';

export interface Intake {
    id: number;
    state: 'open' | 'submitted' | 'expired' | 'applied';
    sent_at: string;
    submitted_at: string | null;
    applied_at: string | null;
    expires_at: string;
    link: string | null;
    answers: {
        national_code: string | null;
        birth_date: string | null;
        gender: 'female' | 'male' | null;
        guardian: { name: string; mobile: string; relation?: string | null } | null;
        medical: Record<string, { yes?: boolean | null; detail?: string | null }>;
        note: string | null;
    } | null;
}

const STATE: Record<Intake['state'], string> = { open: 'فرستاده شد، منتظر بیمار', submitted: 'پر شد، منتظر بازبینی', expired: 'مهلت تمام شد', applied: 'در پرونده ثبت شد' };

export default function IntakeCard({ patientId, intake, canEdit, questionLabels }: { patientId: number; intake: Intake | null; canEdit: boolean; questionLabels: Record<string, string> }) {
    const [copied, setCopied] = useState(false);
    const send = () => router.post(`/patients/${patientId}/intake`, {}, { preserveScroll: true });
    const apply = () => intake && router.post(`/patients/${patientId}/intake/${intake.id}/apply`, {}, { preserveScroll: true });
    const copy = async () => {
        if (!intake?.link) return;
        await navigator.clipboard.writeText(intake.link);
        setCopied(true);
    };
    const a = intake?.state === 'submitted' ? intake.answers : null;
    return (
        <Card title={<span className="flex items-center gap-2"><ClipboardCheck size={16} />فرم پیش‌پذیرش</span>} actions={canEdit && intake?.state !== 'submitted' && <button type="button" className="btn-ghost text-[13px]" onClick={send}><Send size={16} />{intake ? 'ارسال دوباره' : 'ارسال'}</button>}>
            {!intake ? (
                <p className="text-[13px] text-muted">بیمار پیش از ویزیت کد ملی، تاریخ تولد، همراه، سابقهٔ پزشکی و OPG را خودش از یک لینک می‌فرستد.</p>
            ) : (
                <div className="grid gap-2 text-[13px]">
                    <p>{STATE[intake.state]} <span className="text-faint">· {faDate(intake.submitted_at ?? intake.sent_at)}</span></p>
                    {intake.link && canEdit && (
                        <button type="button" className="btn-secondary min-h-9 text-[13px]" onClick={() => void copy()}><Copy size={16} />{copied ? 'کپی شد' : 'کپی لینک برای ارسال دستی'}</button>
                    )}
                    {a && (
                        <dl className="grid gap-1 rounded-xl bg-canvas p-2">
                            {a.national_code && <Row label="کد ملی" value={toPersianDigits(a.national_code)} />}
                            {a.birth_date && <Row label="تاریخ تولد" value={faDate(a.birth_date)} />}
                            {a.gender && <Row label="جنسیت" value={a.gender === 'female' ? 'زن' : 'مرد'} />}
                            {a.guardian && <Row label="همراه" value={`${a.guardian.name} (${a.guardian.relation || '—'}) ${toPersianDigits(a.guardian.mobile)}`} />}
                            {Object.entries(a.medical).filter(([, v]) => v.yes || v.detail).map(([code, v]) => <Row key={code} label={questionLabels[code] ?? code} value={[v.yes ? 'بله' : null, v.detail].filter(Boolean).join(' · ')} />)}
                            {a.note && <Row label="یادداشت بیمار" value={a.note} />}
                        </dl>
                    )}
                    {a && canEdit && (
                        <>
                            <p className="text-faint">موردهایی که در پرونده پر شده‌اند عوض نمی‌شوند. سابقهٔ پزشکی پس از ثبت منتظر تأیید پزشک است.</p>
                            <button type="button" className="btn-primary min-h-9 text-[13px]" onClick={apply}><ClipboardCheck size={16} />ثبت در پرونده</button>
                        </>
                    )}
                </div>
            )}
        </Card>
    );
}

function Row({ label, value }: { label: string; value: string }) {
    return <div className="flex gap-2"><dt className="shrink-0 text-faint">{label}:</dt><dd>{value}</dd></div>;
}
