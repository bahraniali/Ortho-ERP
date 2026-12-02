/**
 * Settings → «نرخ‌های حقوق» (decisions/0337): the year's legal rates the payslips use — child allowance, the insurance
 * shares, the overtime factor, the month's hours and the monthly tax brackets. The government changes them each year,
 * so the clinic's accountant enters them; until then the law's shares stand and no tax or child allowance is taken.
 */
import { useForm } from '@inertiajs/react';
import MoneyInput from '@/Components/MoneyInput';
import { Card, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Plus, Trash2 } from '@/lib/icons';

interface Bracket { up_to: number | null; pct: number }
interface Rates { child_allowance: number; worker_insurance_pm: number; employer_insurance_pm: number; overtime_factor_pc: number; month_hours: number; tax_brackets: Bracket[]; eidi_days: number; eidi_cap: number | null; eidi_tax_free: number | null; sanavat_days: number }

const digits = (v: string) => Number(v.replace(/[^\d.]/g, '') || 0);

export default function PayrollSettings({ rates }: { rates: Rates }) {
    const form = useForm({ ...rates });
    const errors = form.errors as Record<string, string | undefined>;
    const setBracket = (i: number, patch: Partial<Bracket>) => form.setData('tax_brackets', form.data.tax_brackets.map((b, j) => (j === i ? { ...b, ...patch } : b)));
    const pct = (key: 'worker_insurance_pm' | 'employer_insurance_pm', label: string) => (
        <Field label={label} error={errors[key]}><input className="input w-28" inputMode="decimal" value={form.data[key] / 10} onChange={(e) => form.setData(key, Math.round(digits(e.target.value) * 10))} /></Field>
    );
    return (
        <AppLayout title="نرخ‌های حقوق">
            <PageHeader title="نرخ‌های حقوق" subtitle="نرخ‌هایی که دولت هر سال اعلام می‌کند و در فیش حقوق به کار می‌رود. هر سال پس از ابلاغ، حسابدار مطب آن‌ها را اینجا به‌روز می‌کند." />
            <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); form.put(route('settings.payroll.update'), { preserveScroll: true }); }}>
                <Card title="بیمه و اضافه‌کار">
                    <div className="grid gap-4 sm:grid-cols-2">
                        {pct('worker_insurance_pm', 'سهم بیمهٔ کارمند (درصد)')}
                        {pct('employer_insurance_pm', 'سهم بیمهٔ کارفرما (درصد)')}
                        <Field label="ضریب اضافه‌کار" hint="قانون کار: ۱٫۴" error={errors.overtime_factor_pc}><input className="input w-28" inputMode="decimal" value={form.data.overtime_factor_pc / 100} onChange={(e) => form.setData('overtime_factor_pc', Math.round(digits(e.target.value) * 100))} /></Field>
                        <Field label="ساعت کار ماه" hint="مزد ساعتی = حقوق ماه ÷ این عدد؛ معمولاً ۲۲۰." error={errors.month_hours}><input className="input w-28" inputMode="numeric" value={form.data.month_hours} onChange={(e) => form.setData('month_hours', digits(e.target.value))} /></Field>
                    </div>
                </Card>
                <Card title="حق اولاد">
                    <Field label="برای هر فرزند در ماه" hint="صفر یعنی حق اولاد پرداخت نمی‌شود." error={errors.child_allowance}><MoneyInput value={form.data.child_allowance} onChange={(v) => form.setData('child_allowance', v)} /></Field>
                </Card>
                <Card title="عیدی و سنوات">
                    <p className="mb-3 text-[13px] text-muted">در فیش اسفند، به نسبت ماه‌هایی که همکار در سال کار کرده. بیمه از آن‌ها کم نمی‌شود و سنوات مالیات ندارد.</p>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="عیدی (روز حقوق)" hint="قانون کار: ۶۰ روز؛ صفر یعنی عیدی حساب نمی‌شود." error={errors.eidi_days}><input className="input w-28" inputMode="numeric" value={form.data.eidi_days} onChange={(e) => form.setData('eidi_days', digits(e.target.value))} /></Field>
                        <Field label="سقف عیدی سال" hint="سه برابر حداقل دستمزد امسال؛ خالی یعنی بی‌سقف." error={errors.eidi_cap}><MoneyInput value={form.data.eidi_cap ?? 0} onChange={(v) => form.setData('eidi_cap', v || null)} /></Field>
                        <Field label="بخش معاف از مالیات عیدی" hint="خالی یعنی از عیدی مالیات کم نمی‌شود." error={errors.eidi_tax_free}><MoneyInput value={form.data.eidi_tax_free ?? 0} onChange={(v) => form.setData('eidi_tax_free', v || null)} /></Field>
                        <Field label="سنوات (روز حقوق برای هر سال)" hint="قانون کار: ۳۰ روز؛ صفر یعنی سنوات حساب نمی‌شود." error={errors.sanavat_days}><input className="input w-28" inputMode="numeric" value={form.data.sanavat_days} onChange={(e) => form.setData('sanavat_days', digits(e.target.value))} /></Field>
                    </div>
                </Card>
                <Card title="پله‌های مالیات ماهانه" actions={form.data.tax_brackets.length < 10 && <button type="button" className="btn-ghost text-[13px]" onClick={() => form.setData('tax_brackets', [...form.data.tax_brackets, { up_to: null, pct: 0 }])}><Plus size={16} />پلهٔ تازه</button>}>
                    <p className="mb-3 text-[13px] text-muted">هر پله: درصد مالیات بر بخشی از حقوق ماه تا سقف آن پله. پلهٔ آخر بدون سقف است. بدون پله مالیاتی کم نمی‌شود.</p>
                    <ul className="grid gap-3">
                        {form.data.tax_brackets.map((b, i) => (
                            <li key={i} className="grid grid-cols-[1fr_6rem_auto] items-end gap-2">
                                <Field label={i === 0 ? 'تا سقف (خالی: بقیه)' : undefined}>{b.up_to === null ? <button type="button" className="input text-start text-muted" onClick={() => setBracket(i, { up_to: 0 })}>بدون سقف</button> : <MoneyInput value={b.up_to} onChange={(v) => setBracket(i, { up_to: v || null })} />}</Field>
                                <Field label={i === 0 ? 'درصد' : undefined}><input className="input" inputMode="decimal" value={b.pct} onChange={(e) => setBracket(i, { pct: digits(e.target.value) })} /></Field>
                                <button type="button" className="btn-ghost" aria-label="حذف پله" onClick={() => form.setData('tax_brackets', form.data.tax_brackets.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                            </li>
                        ))}
                    </ul>
                    {(errors.tax_brackets || Object.entries(errors).find(([k]) => k.startsWith('tax_brackets.'))?.[1]) && <p className="mt-2 text-[13px] text-bad">{errors.tax_brackets ?? Object.entries(errors).find(([k]) => k.startsWith('tax_brackets.'))?.[1]}</p>}
                </Card>
                <div><button type="submit" className="btn-primary" disabled={form.processing}>ذخیرهٔ نرخ‌ها</button></div>
            </form>
        </AppLayout>
    );
}
