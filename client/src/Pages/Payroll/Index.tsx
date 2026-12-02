/**
 * «حقوق و دستمزد» (decisions/0337): finance's month — each colleague's contract and payslip (draft, final, paid) with
 * gross, deductions and net, «محاسبهٔ ماه» from «حضور و غیاب», and advances and loans. A payslip is checked and paid
 * on its own page; the legal rates are in settings.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { MonthSwitch } from '@/Components/attendance/month';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDay, faNum, money } from '@/lib/format';
import { todayIso } from '@/lib/jalali';
import { Cash, Pencil, Plus } from '@/lib/icons';

type PayKind = 'monthly' | 'hourly';
interface Contract { pay_kind: PayKind; base: number; housing: number; groceries: number; other_allowance: number; children: number; insured: boolean }
interface Advance { id: number; kind: 'advance' | 'loan'; amount: number; installments: number; given_on: string; method: string; note: string | null; owed: number }
interface Row { staff_id: number; name: string; contract: Contract | null; slip: { id: number; status: 'draft' | 'final' | 'paid'; gross: number; deductions: number; net: number } | null; advances: Advance[] }
interface Props { month: string; board: Row[]; attendance: boolean; methods: Record<string, string>; states: Record<string, string>; today: string }

const STATE_TONE = { draft: 'gray', final: 'brand', paid: 'ok' } as const;

export default function PayrollIndex({ month, board, attendance, methods, states }: Props) {
    const [contractOf, setContractOf] = useState<Row | null>(null);
    const [advanceOf, setAdvanceOf] = useState<Row | null>(null);
    const compute = () => router.post(route('payroll.compute'), { month }, { preserveScroll: true });
    const total = board.reduce((n, r) => n + (r.slip?.net ?? 0), 0);
    return (
        <AppLayout title="حقوق و دستمزد">
            <PageHeader
                title="حقوق و دستمزد"
                subtitle={attendance ? 'فیش هر همکار از قرارداد او و کارکرد ماهش در «حضور و غیاب» حساب می‌شود: غیبت، اضافه‌کار، بیمه، مالیات و قسط مساعده و وام.' : 'حضور و غیاب روشن نیست؛ فیش‌ها ماه کامل و بدون اضافه‌کار حساب می‌شوند.'}
                actions={<Link href={route('settings.payroll')} className="btn-ghost text-[13px]">نرخ‌های قانونی</Link>}
            />
            <div className="mb-4 flex flex-wrap items-center gap-3">
                <MonthSwitch month={month} routeName="payroll.index" />
                <button type="button" className="btn-primary" onClick={compute}>محاسبهٔ فیش‌های این ماه</button>
                {total > 0 && <span className="text-[13px] text-muted">جمع خالص پرداختی {money(total)}</span>}
            </div>
            {!board.length ? <EmptyState title="همکار فعالی نیست." /> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {board.map((r) => (
                            <li key={r.staff_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-[13px]">
                                <div className="min-w-40 flex-1">
                                    <p className="font-medium text-[14px]">{r.name}</p>
                                    <p className="text-muted">{r.contract ? `${r.contract.pay_kind === 'monthly' ? 'ماهانه' : 'ساعتی'} ${money(r.contract.base)}${r.contract.insured ? '' : ' · بدون بیمه'}` : 'بدون قرارداد'}{r.advances.length > 0 && ` · بدهی مساعده و وام ${money(r.advances.reduce((n, a) => n + a.owed, 0))}`}</p>
                                </div>
                                {r.slip ? (
                                    <Link href={route('payroll.payslips.show', r.slip.id)} className="flex items-center gap-2 rounded-xl border border-line px-3 py-1.5 hover:bg-canvas">
                                        <Badge tone={STATE_TONE[r.slip.status]}>{states[r.slip.status]}</Badge>
                                        <span>خالص {money(r.slip.net)}</span>
                                    </Link>
                                ) : r.contract ? <span className="text-muted">فیش این ماه حساب نشده</span> : null}
                                <button type="button" className="btn-ghost text-[13px]" onClick={() => setContractOf(r)}><Pencil size={16} />قرارداد</button>
                                <button type="button" className="btn-ghost text-[13px]" onClick={() => setAdvanceOf(r)}><Cash size={16} />مساعده و وام</button>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
            {contractOf && <ContractForm row={contractOf} onClose={() => setContractOf(null)} />}
            {advanceOf && <Advances row={advanceOf} methods={methods} onClose={() => setAdvanceOf(null)} />}
        </AppLayout>
    );
}

function ContractForm({ row, onClose }: { row: Row; onClose: () => void }) {
    const c = row.contract;
    const form = useForm({ staff_id: row.staff_id, pay_kind: c?.pay_kind ?? ('monthly' as PayKind), base: c?.base ?? 0, housing: c?.housing ?? 0, groceries: c?.groceries ?? 0, other_allowance: c?.other_allowance ?? 0, children: c?.children ?? 0, insured: c?.insured ?? true });
    const errors = form.errors as Record<string, string | undefined>;
    const money = (key: 'base' | 'housing' | 'groceries' | 'other_allowance', label: string, hint?: string) => (
        <Field label={label} hint={hint} error={errors[key]}><MoneyInput value={form.data[key]} onChange={(v) => form.setData(key, v)} /></Field>
    );
    return (
        <Modal open onClose={onClose} title={`قرارداد ${row.name}`}>
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); form.put(route('payroll.contracts'), { preserveScroll: true, onSuccess: onClose }); }}>
                <ChoiceCards columns={2} size="sm" value={form.data.pay_kind} onChange={(v: PayKind) => form.setData('pay_kind', v)} options={[{ value: 'monthly', label: 'حقوق ماهانه' }, { value: 'hourly', label: 'ساعتی' }]} />
                {money('base', form.data.pay_kind === 'monthly' ? 'حقوق پایهٔ ماه' : 'مزد هر ساعت', form.data.pay_kind === 'monthly' ? 'برای ۳۰ روز؛ هر روز غیبت ۱/۳۰ کم می‌شود.' : 'ساعت‌های کارکرد از «حضور و غیاب» خوانده می‌شود.')}
                <div className="grid gap-4 sm:grid-cols-2">
                    {money('housing', 'حق مسکن')}
                    {money('groceries', 'بن خواربار')}
                    {money('other_allowance', 'سایر مزایای ماهانه')}
                    <Field label="تعداد فرزند" hint="حق اولاد از نرخ‌های قانونی." error={errors.children}><input className="input" inputMode="numeric" value={form.data.children} onChange={(e) => form.setData('children', Number(e.target.value.replace(/\D/g, '') || 0))} /></Field>
                </div>
                <Toggle checked={form.data.insured} onChange={(v) => form.setData('insured', v)} label="بیمهٔ تأمین اجتماعی دارد" />
                <div className="flex gap-2"><button type="submit" className="btn-primary" disabled={form.processing}>ذخیره</button><button type="button" className="btn-ghost" onClick={onClose}>انصراف</button></div>
            </form>
        </Modal>
    );
}

function Advances({ row, methods, onClose }: { row: Row; methods: Record<string, string>; onClose: () => void }) {
    const form = useForm({ staff_id: row.staff_id, kind: 'advance' as 'advance' | 'loan', amount: 0, installments: 3, given_on: todayIso(), method: 'cash', note: '' });
    const errors = form.errors as Record<string, string | undefined>;
    return (
        <Modal open onClose={onClose} title={`مساعده و وام ${row.name}`}>
            {row.advances.length > 0 && (
                <ul className="mb-4 divide-y divide-line rounded-xl border border-line text-[13px]">
                    {row.advances.map((a) => (
                        <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                            <span className="flex-1">{a.kind === 'advance' ? 'مساعده' : `وام ${faNum(a.installments)} قسطی`} {money(a.amount)} · {faDay(a.given_on)} · مانده {money(a.owed)}</span>
                            {a.owed === a.amount && <button type="button" className="btn-ghost text-[13px] text-bad" onClick={() => router.post(route('payroll.advances.void', a.id), {}, { preserveScroll: true, onSuccess: onClose })}>باطل</button>}
                        </li>
                    ))}
                </ul>
            )}
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); form.post(route('payroll.advances.store'), { preserveScroll: true, onSuccess: onClose }); }}>
                <ChoiceCards columns={2} size="sm" value={form.data.kind} onChange={(v: 'advance' | 'loan') => form.setData('kind', v)} options={[{ value: 'advance', label: 'مساعده (از فیش بعدی کم می‌شود)' }, { value: 'loan', label: 'وام (قسطی)' }]} />
                <Field label="مبلغ" error={errors.amount}><MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} /></Field>
                {form.data.kind === 'loan' && <Field label="تعداد قسط" error={errors.installments}><input className="input w-32" inputMode="numeric" value={form.data.installments} onChange={(e) => form.setData('installments', Number(e.target.value.replace(/\D/g, '') || 1))} /></Field>}
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="روز پرداخت" error={errors.given_on}><input type="date" className="input ltr" value={form.data.given_on} max={todayIso()} onChange={(e) => form.setData('given_on', e.target.value)} /></Field>
                    <Field label="از کجا" error={errors.method}>
                        <select className="input" value={form.data.method} onChange={(e) => form.setData('method', e.target.value)}>{Object.entries(methods).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                    </Field>
                </div>
                <Field label="توضیح" error={errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                <div className="flex gap-2"><button type="submit" className="btn-primary" disabled={form.processing}><Plus size={16} />ثبت</button><button type="button" className="btn-ghost" onClick={onClose}>بستن</button></div>
            </form>
        </Modal>
    );
}
