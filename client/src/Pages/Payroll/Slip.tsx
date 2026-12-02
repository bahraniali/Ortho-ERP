/**
 * A payslip (decisions/0337): its earnings and deductions as computed, the attendance it used, printed for the
 * colleague. Finance makes it final (or back to draft before payment) and records the payment here; the colleague
 * sees only their own final or paid payslip.
 */
import { Link, router } from '@inertiajs/react';
import { useState } from 'react';
import { duration } from '@/Components/attendance/month';
import { Badge, Card, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faNum, money } from '@/lib/format';
import { JALALI_MONTHS } from '@/lib/jalali';
import { ArrowRight, Printer } from '@/lib/icons';

interface Line { key: string; label: string; kind: 'earning' | 'deduction'; amount: number }
interface Slip { id: number; name: string; clinic: string; month: string; status: 'draft' | 'final' | 'paid'; lines: Line[]; attendance: { worked_min: number; overtime_min: number; absent_days: number } | null; gross: number; deductions: number; net: number; employer_insurance: number; finalized_at: string | null; paid_at: string | null; paid_method: string | null }
interface Props { slip: Slip; methods: Record<string, string>; states: Record<string, string>; manage: boolean }

const monthName = (m: string) => `${JALALI_MONTHS[Number(m.slice(5)) - 1]} ${faNum(Number(m.slice(0, 4))).replace(/٬/g, '')}`;

export default function PayrollSlip({ slip: s, methods, states, manage }: Props) {
    const [method, setMethod] = useState('bank');
    const move = (to: 'final' | 'draft' | 'paid') => router.post(route('payroll.payslips.move', s.id), { to, method: to === 'paid' ? method : undefined }, { preserveScroll: true });
    const part = (kind: Line['kind']) => s.lines.filter((l) => l.kind === kind);
    return (
        <AppLayout title={`فیش حقوق ${s.name}`}>
            <div className="print:hidden">
                <PageHeader
                    title={`فیش حقوق ${monthName(s.month)}`}
                    subtitle={<span className="flex flex-wrap items-center gap-2">{s.name} <Badge tone={s.status === 'paid' ? 'ok' : s.status === 'final' ? 'brand' : 'gray'}>{states[s.status]}</Badge>{s.paid_at && `پرداخت ${faDateTime(s.paid_at)} · ${methods[s.paid_method ?? ''] ?? ''}`}</span>}
                    actions={<>
                        <Link href={manage ? route('payroll.index', { month: s.month }) : route('payroll.mine')} className="btn-ghost"><ArrowRight size={18} />بازگشت</Link>
                        <button type="button" className="btn-primary" onClick={() => window.print()}><Printer size={18} />چاپ</button>
                    </>}
                />
                {manage && s.status !== 'paid' && (
                    <Card className="mb-4">
                        <div className="flex flex-wrap items-center gap-3 text-[13px]">
                            {s.status === 'draft' && <><span className="flex-1 text-muted">پیش‌نویس با هر «محاسبه» دوباره حساب می‌شود. پس از بررسی قطعی کنید.</span><button type="button" className="btn-primary" onClick={() => move('final')}>قطعی شود</button></>}
                            {s.status === 'final' && (
                                <>
                                    <select className="input w-44" aria-label="روش پرداخت" value={method} onChange={(e) => setMethod(e.target.value)}>{Object.entries(methods).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                                    <button type="button" className="btn-primary" onClick={() => move('paid')}>پرداخت ثبت شود</button>
                                    <button type="button" className="btn-ghost" onClick={() => move('draft')}>برگرداندن به پیش‌نویس</button>
                                </>
                            )}
                        </div>
                    </Card>
                )}
            </div>
            <Card>
                <div className="mx-auto grid max-w-xl gap-4 py-2 text-[14px] print:py-8">
                    <div className="text-center">
                        <p className="text-lg font-bold">{s.clinic}</p>
                        <p className="text-[13px] text-muted">فیش حقوق {monthName(s.month)} · {s.name}</p>
                    </div>
                    {s.attendance && (
                        <p className="text-center text-[13px] text-muted">کارکرد {duration(s.attendance.worked_min)} · اضافه‌کار {duration(s.attendance.overtime_min)} · غیبت {faNum(s.attendance.absent_days)} روز</p>
                    )}
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Part title="پرداختی‌ها" lines={part('earning')} total={s.gross} />
                        <Part title="کسورات" lines={part('deduction')} total={s.deductions} />
                    </div>
                    <p className="flex justify-between rounded-xl border border-line bg-canvas px-4 py-3 font-bold"><span>خالص پرداختی</span><span>{money(s.net)}</span></p>
                    {manage && s.employer_insurance > 0 && <p className="text-[13px] text-muted print:hidden">بیمهٔ سهم کارفرما (جدا از فیش): {money(s.employer_insurance)}</p>}
                    <div className="grid grid-cols-2 gap-6 pt-8 text-center text-[13px] text-muted">
                        <p className="border-t border-line pt-2">امضای همکار</p>
                        <p className="border-t border-line pt-2">امضای مطب</p>
                    </div>
                </div>
            </Card>
        </AppLayout>
    );
}

function Part({ title, lines, total }: { title: string; lines: Line[]; total: number }) {
    return (
        <div>
            <p className="mb-2 font-medium">{title}</p>
            <dl className="grid gap-1 text-[13px]">
                {lines.length ? lines.map((l) => <div key={l.key} className="flex justify-between gap-2"><dt className="text-muted">{l.label}</dt><dd>{money(l.amount)}</dd></div>) : <p className="text-muted">—</p>}
                <div className="mt-1 flex justify-between gap-2 border-t border-line pt-1 font-medium"><dt>جمع</dt><dd>{money(total)}</dd></div>
            </dl>
        </div>
    );
}
