/**
 * «کارکرد پزشک» (phase 4.9, decisions/0081): each doctor's billed and collected amounts and signed
 * actions in a period, what that earns by their rule, live, and the settlement of a period. Finance
 * edits the rules and settles; a doctor opening «کارکرد من» sees only their own row, read only.
 * Every figure comes from the server; this page only shows it.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import PeriodPicker from '@/Components/PeriodPicker';
import MoneyInput from '@/Components/MoneyInput';
import { DoctorContractLine, type Panel } from '@/Components/earnings/ContractPanel';
import { Badge, Card, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faDayShort, faNum, money, moneyUnitLabel } from '@/lib/format';
import { Check, Wallet } from '@/lib/icons';

type Basis = 'catalogue' | 'collected' | 'billed' | 'none';
/** Bases that take no percent of their own (the price's shares, or none). */
const percentless = (b: Basis) => b === 'none' || b === 'catalogue';
interface Rule { id: number | null; version: number; basis: Basis; percent: number; deduct_materials: boolean; deduct_lab: boolean; per_action: Record<string, number> }
interface Doctor {
    staff_id: number;
    name: string;
    rule: Rule;
    /** `materials`: rials of stock the doctor's signed sessions used (decisions/0100). */
    /** `lab`: rials dental labs charged for the doctor's work (decisions/0203). */
    work: { billed: number; collected: number; materials: number; lab: number; actions: Record<string, number> };
    earning: { share: number; actions: number; total: number };
    /** How the total splits by rule (decisions/0241 §3): the base rule, treatment percent rules, per-case and per-session fees. Absent until the server computes it. */
    fee_split?: { base: number; treatment: number; per_case: number; per_session: number };
    next_from: string | null;
}
export interface Board { from: string; to: string; doctors: Doctor[]; unassigned: { billed: number; collected: number } | null; actions: Array<{ code: string; label: string }>; bases: Record<Basis, string> }
export interface Settlement { id: number; name: string; period_from: string; period_to: string; billed: number; collected: number; materials: number; lab_cost: number; amount: number; fixed: number; top_up: number; tax: number; deductions: number; net: number; paid: number; note: string | null; created_at: string; settled_by: string; rule_version: number | null; actions: Array<{ code: string; count: number; rate: number }> }

/** Yesterday in the clinic's time zone: the last day a period can be settled to. */
const yesterday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date(Date.now() - 86_400_000));

/** « پس از کسر مواد و لابراتوار» for what a percent rule takes off first, or nothing. */
const deductions = (r: Rule) => {
    const parts = [r.deduct_materials && 'مواد', r.deduct_lab && 'لابراتوار'].filter(Boolean);
    return parts.length ? ` پس از کسر ${parts.join(' و ')}` : '';
};
const ruleText = (r: Rule, bases: Board['bases']) => (percentless(r.basis) ? bases[r.basis] : `${faNum(r.percent)}٪ ${bases[r.basis]}${deductions(r)}`) + (Object.keys(r.per_action).length ? ` + ${faNum(Object.keys(r.per_action).length)} کار درمانی با مبلغ ثابت` : '');

function RuleModal({ doctor, board, onClose }: { doctor: Doctor; board: Board; onClose: () => void }) {
    const form = useForm({ staff_id: doctor.staff_id, basis: doctor.rule.basis, percent: doctor.rule.percent, deduct_materials: doctor.rule.deduct_materials, deduct_lab: doctor.rule.id ? doctor.rule.deduct_lab : true, per_action: doctor.rule.per_action });
    const setRate = (code: string, v: number) => form.setData('per_action', { ...form.data.per_action, [code]: v });
    return (
        <Modal open onClose={onClose} title={`قانون کارکرد ${doctor.name}`} wide>
            <div className="grid gap-4">
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="درصد از" error={form.errors.basis}>
                        <select className="input" value={form.data.basis} onChange={(e) => { const basis = e.target.value as Basis; form.setData({ ...form.data, basis, ...(percentless(basis) ? { percent: 0, deduct_materials: false, deduct_lab: false } : {}) }); }}>
                            {(Object.keys(board.bases) as Basis[]).map((b) => <option key={b} value={b}>{board.bases[b]}</option>)}
                        </select>
                    </Field>
                    {!percentless(form.data.basis) && <Field label="درصد" error={form.errors.percent}><input className="input" type="number" min={0} max={100} step={0.01} value={form.data.percent} onChange={(e) => form.setData('percent', Number(e.target.value || 0))} /></Field>}
                </div>
                {!percentless(form.data.basis) && <Toggle checked={form.data.deduct_materials} onChange={(v) => form.setData('deduct_materials', v)} label="درصد پس از کسر هزینهٔ مواد مصرفی جلسه‌های پزشک" />}
                {!percentless(form.data.basis) && <Toggle checked={form.data.deduct_lab} onChange={(v) => form.setData('deduct_lab', v)} label="درصد پس از کسر هزینهٔ لابراتوار کارهای پزشک" />}
                {form.errors.deduct_materials && <p className="text-[13px] text-bad">{form.errors.deduct_materials}</p>}
                <div>
                    <p className="mb-2 text-[13px] font-medium">مبلغ ثابت برای هر کار درمانی امضاشده ({moneyUnitLabel()})</p>
                    {form.errors.per_action && <p className="mb-2 text-[13px] text-bad">{form.errors.per_action}</p>}
                    <div className="grid gap-3 sm:grid-cols-2">
                        {board.actions.map((a) => <Field key={a.code} label={a.label}><MoneyInput value={form.data.per_action[a.code] ?? 0} onChange={(v) => setRate(a.code, v)} /></Field>)}
                    </div>
                </div>
                <p className="text-[12px] text-muted">قانون نسخهٔ تازه می‌شود؛ دوره‌هایی که تسویه شده‌اند با همان نسخه و همان مبلغ می‌مانند.</p>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.put(route('earnings.rules'), { preserveScroll: true, onSuccess: onClose })}><Check size={16} />ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}

function SettleModal({ doctor, onClose }: { doctor: Doctor; onClose: () => void }) {
    const form = useForm({ staff_id: doctor.staff_id, from: doctor.next_from ?? '', to: yesterday(), note: '' });
    return (
        <Modal open onClose={onClose} title={`تسویهٔ ${doctor.name}`}>
            <div className="grid gap-4">
                {doctor.next_from ? <p className="text-[13px]">از {faDayShort(doctor.next_from)}، روز پس از آخرین تسویه.</p> : <Field label="آغاز نخستین دوره" error={form.errors.from}><JalaliDateInput value={form.data.from} onChange={(v) => form.setData('from', v ?? '')} maxYear={1410} /></Field>}
                <Field label="تا" error={form.errors.to}><JalaliDateInput value={form.data.to} onChange={(v) => form.setData('to', v ?? '')} maxYear={1410} /></Field>
                <Field label="یادداشت" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                <p className="text-[12px] text-muted">مبلغ با قانون فعلی پزشک حساب و همان‌طور نگه داشته می‌شود. هر روز فقط یک بار تسویه می‌شود.</p>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.to || (!doctor.next_from && !form.data.from)} onClick={() => form.post(route('earnings.settle'), { preserveScroll: true, onSuccess: onClose })}><Wallet size={16} />ثبت تسویه</button>
                </div>
            </div>
        </Modal>
    );
}

export default function Earnings({ board, settlements, panel, mine }: { board: Board; settlements: Settlement[]; panel?: Panel; mine: boolean }) {
    const pick = (from: string, to: string) => router.get(route(mine ? 'earnings.mine' : 'earnings.index'), { from, to }, { preserveScroll: true, preserveState: true });
    const title = mine ? 'کارکرد من' : 'کارکرد پزشکان';
    return (
        <AppLayout title={title}>
            <PageHeader title={title} subtitle="درصد از دریافتی یا صورت‌حساب بیماران هر پزشک، به‌اضافهٔ مبلغ ثابت هر کار درمانی امضاشده. این عددها همیشه به‌روزند و تسویهٔ هر دوره ثابت می‌ماند." actions={mine ? undefined : <Link href={route('earnings.treatments')} className="btn-secondary">سود هر درمان</Link>} />
            <EarningsBoard board={board} settlements={settlements} panel={panel} readOnly={mine} onPeriod={pick} />
        </AppLayout>
    );
}

/**
 * The period, each doctor's work and earning, and the recent settlements; with `readOnly` false, the rule
 * and settlement buttons too. Shared by «کارکرد پزشکان» and the doctor profile's «مالی» (decisions/0220). With `panel`, each
 * doctor's contract and open advances, and each settlement links to its statement (decisions/0339): a read-only board is
 * the doctor's own, so it links to their own copy.
 */
export function EarningsBoard({ board, settlements, panel, readOnly, onPeriod }: { board: Board; settlements: Settlement[]; panel?: Panel; readOnly: boolean; onPeriod: (from: string, to: string) => void }) {
    const [editing, setEditing] = useState<Doctor | null>(null);
    const [settling, setSettling] = useState<Doctor | null>(null);
    const label = (code: string) => board.actions.find((a) => a.code === code)?.label ?? code;
    return (
        <>
            <div className="grid gap-5">
                <Card title="دوره" actions={<PeriodPicker from={board.from} to={board.to} onChange={onPeriod} />} padded={false}>
                    {board.doctors.length ? (
                        <ul className="divide-y divide-line">
                            {board.doctors.map((d) => (
                                <li key={d.staff_id} className="grid gap-2 px-4 py-3 text-[13px]">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <p className="flex-1 font-medium">{d.name} <span className="font-normal text-muted">· {d.rule.id ? `${ruleText(d.rule, board.bases)} (نسخهٔ ${faNum(d.rule.version)})` : 'قانونی ثبت نشده'}</span></p>
                                        <p className="text-[15px] font-semibold">{money(d.earning.total)}</p>
                                        {!readOnly && <button type="button" className="btn-secondary min-h-9 px-3" onClick={() => setEditing(d)}>قانون</button>}
                                        {!readOnly && <button type="button" className="btn-primary min-h-9 px-3" onClick={() => setSettling(d)}><Wallet size={16} />تسویه</button>}
                                    </div>
                                    <p className="text-muted">صورت‌حساب {money(d.work.billed)} · دریافتی {money(d.work.collected)} · مواد مصرفی {money(d.work.materials)}{d.work.lab ? ` · لابراتوار ${money(d.work.lab)}` : ''} · سهم درصدی {money(d.earning.share)} · کارهای درمانی {money(d.earning.actions)}</p>
                                    {d.fee_split && <p className="text-[12px] text-faint">قانون پایه {money(d.fee_split.base)} · قانون درمان {money(d.fee_split.treatment)} · به ازای هر بیمار {money(d.fee_split.per_case)} · هر جلسه {money(d.fee_split.per_session)}</p>}
                                    {!!Object.keys(d.work.actions).length && <p className="text-muted">{Object.entries(d.work.actions).map(([c, n]) => `${label(c)} ${faNum(n)}`).join('، ')}</p>}
                                    {panel && <DoctorContractLine staffId={d.staff_id} name={d.name} panel={panel} readOnly={readOnly} />}
                                </li>
                            ))}
                        </ul>
                    ) : <p className="px-5 py-6 text-center text-[13px] text-muted">پزشک فعالی در مطب نیست.</p>}
                    {board.unassigned && (board.unassigned.billed !== 0 || board.unassigned.collected !== 0) && (
                        <p className="border-t border-line px-4 py-3 text-[12px] text-muted">بدون پزشک (ردیف‌هایی که نه به نوبت وصل‌اند نه به درمان): صورت‌حساب {money(board.unassigned.billed)} · دریافتی {money(board.unassigned.collected)}</p>
                    )}
                </Card>
                <Card title="تسویه‌های اخیر" padded={false}>
                    {settlements.length ? (
                        <ul className="divide-y divide-line">
                            {settlements.map((s) => (
                                <li key={s.id} className="grid gap-1 px-4 py-3 text-[13px]">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <p className="flex-1 font-medium">{s.name} · {faDayShort(s.period_from)} تا {faDayShort(s.period_to)} · خالص {money(s.net)}</p>
                                        {s.paid >= s.net ? <Badge tone="ok">پرداخت‌شده</Badge> : s.paid > 0 ? <Badge tone="brand">ماندهٔ {money(s.net - s.paid)}</Badge> : <Badge tone="gray">پرداخت‌نشده</Badge>}
                                        <Link href={route(readOnly ? 'earnings.mine.settlement' : 'earnings.settlements.show', s.id)} className="btn-ghost min-h-8 px-2 text-[12px]">صورت‌حساب</Link>
                                    </div>
                                    <p className="text-muted">سهم {money(s.amount)}{s.fixed ? ` · ثابت ${money(s.fixed)}` : ''}{s.top_up ? ` · تکمیل حداقل ${money(s.top_up)}` : ''}{s.tax ? ` · مالیات ${money(s.tax)}` : ''}{s.deductions ? ` · کسورات ${money(s.deductions)}` : ''} · صورت‌حساب {money(s.billed)} · دریافتی {money(s.collected)} · مواد {money(s.materials)}{s.lab_cost ? ` · لابراتوار ${money(s.lab_cost)}` : ''}{s.rule_version ? ` · قانون نسخهٔ ${faNum(s.rule_version)}` : ''} · {s.settled_by} · {faDateTime(s.created_at)}{s.note ? ` · ${s.note}` : ''}</p>
                                </li>
                            ))}
                        </ul>
                    ) : <p className="px-5 py-6 text-center text-[13px] text-muted">هنوز تسویه‌ای ثبت نشده است.</p>}
                </Card>
            </div>
            {editing && <RuleModal doctor={editing} board={board} onClose={() => setEditing(null)} />}
            {settling && <SettleModal doctor={settling} onClose={() => setSettling(null)} />}
        </>
    );
}
