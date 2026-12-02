/**
 * «چک‌ها» (decisions/0327): the cheques patients gave the clinic, by due date, with the steps finance takes on each
 * (واگذاری به بانک، انتقال به غیر، وصول، برگشت، استرداد، تمدید سررسید; decisions/0328 for the transfer) and the
 * clinic's bank accounts. A cheque is received in
 * «ثبت دریافت» on the patient's page; until it clears its money is not in the patient's account. The amounts and
 * states are the server's; this page never decides a cheque's money.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDateTime, faDayShort, money, toPersianDigits } from '@/lib/format';
import { Banknote, Plus } from '@/lib/icons';

type Status = 'in_hand' | 'deposited' | 'transferred' | 'cleared' | 'bounced' | 'returned';
type Group = 'open' | 'bounced' | 'closed';
type Window = 'all' | 'overdue' | 'week';
interface Step { kind: string; label: string; note: string | null; data: Record<string, unknown> | null; by: string | null; at: string }
interface Cheque {
    id: number;
    status: Status;
    status_label: string;
    sayad_id: string | null;
    serial: string | null;
    bank: string;
    branch: string | null;
    drawer: string | null;
    amount: number;
    due_on: string;
    overdue: boolean;
    sayad_registered: boolean;
    note: string | null;
    account: string | null;
    payee: { kind: PayeeKind; kind_label: string; name: string | null } | null;
    patient: { id: number; name: string } | null;
    covers: string[];
    history: Step[];
}
type PayeeKind = 'lab' | 'supplier' | 'other';
interface Named { id: number; name: string }
interface Account { id: number; title: string; bank: string; branch: string | null; account_no: string | null; iban: string | null; is_active: boolean }
interface Props {
    cheques: Cheque[];
    summary: { in_hand: number; deposited: number; transferred: number; overdue: number; due_week: number };
    accounts: Account[];
    labs: Named[];
    suppliers: Named[];
    payee_kinds: Record<PayeeKind, string>;
    group: Group;
    window: Window;
    patient: { id: number; name: string } | null;
    groups: Record<Group, string>;
    windows: Record<Window, string>;
    banks: string[];
    can_act: boolean;
    can_manage_accounts: boolean;
    can_issue: boolean;
}

const TONES: Record<Status, 'gray' | 'warn' | 'brand' | 'ok' | 'bad'> = { in_hand: 'warn', deposited: 'brand', transferred: 'brand', cleared: 'ok', bounced: 'bad', returned: 'gray' };
type ReasonKind = 'bounce' | 'return' | 'extend';
type Sheet = { kind: 'deposit' | 'transfer'; cheque: Cheque } | { kind: ReasonKind; cheque: Cheque } | { kind: 'account'; account: Account | null };

/** A step that takes a reason (برگشت، استرداد) or a new due date with a reason (تمدید). */
function ReasonSheet({ sheet, onClose }: { sheet: { kind: ReasonKind; cheque: Cheque }; onClose: () => void }) {
    const form = useForm({ reason: '', due_on: sheet.cheque.due_on });
    const errors = form.errors as Record<string, string | undefined>;
    const titles = { bounce: 'ثبت برگشت چک', return: 'استرداد چک به صاحبش', extend: 'تمدید سررسید' };
    const hints = {
        bounce: 'قسط‌هایی که این چک پوشش می‌داد دوباره بدهی می‌شوند و کار «پیگیری چک برگشتی» برای مالی ساخته می‌شود.',
        return: 'چک بدون وصول به صاحبش برمی‌گردد و مبلغش از حساب بیمار پرداخت‌شده حساب نمی‌شود.',
        extend: 'سررسید قبلی در تاریخچهٔ چک می‌ماند.',
    };
    const routes = { bounce: 'cheques.bounce', return: 'cheques.return', extend: 'cheques.extend' };
    return (
        <Modal open onClose={onClose} title={titles[sheet.kind]}>
            <div className="grid gap-3">
                <p className="text-[13px] text-muted">{hints[sheet.kind]}</p>
                {sheet.kind === 'extend' && <Field label="سررسید تازه" error={errors.due_on}><JalaliDateInput value={form.data.due_on} maxYear={1410} onChange={(v) => form.setData('due_on', v)} /></Field>}
                <Field label="دلیل" error={errors.reason ?? errors.cheque}><input className="input" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className={sheet.kind === 'bounce' ? 'btn-danger' : 'btn-primary'} disabled={form.processing} onClick={() => form.post(route(routes[sheet.kind], sheet.cheque.id), { preserveScroll: true, onSuccess: onClose })}>ثبت</button>
                </div>
            </div>
        </Modal>
    );
}

/** «واگذاری به بانک»: which of the clinic's active accounts collects it. */
function DepositSheet({ cheque, accounts, onClose, onNewAccount }: { cheque: Cheque; accounts: Account[]; onClose: () => void; onNewAccount: (() => void) | null }) {
    const active = accounts.filter((a) => a.is_active);
    const form = useForm({ bank_account_id: active[0]?.id ?? 0 });
    const errors = form.errors as Record<string, string | undefined>;
    return (
        <Modal open onClose={onClose} title="واگذاری چک به بانک">
            <div className="grid gap-3">
                {active.length ? (
                    <Field label="به حساب" error={errors.bank_account_id ?? errors.cheque}>
                        <ChoiceCards size="sm" columns={2} value={form.data.bank_account_id} onChange={(v) => form.setData('bank_account_id', v)} options={active.map((a) => ({ value: a.id, label: a.title, hint: a.bank }))} />
                    </Field>
                ) : (
                    <p className="text-[13px] text-muted">هنوز حساب بانکی فعالی برای مطب ثبت نشده است.{onNewAccount ? '' : ' از مالی بخواهید یکی اضافه کند.'}</p>
                )}
                <div className="flex justify-end gap-2">
                    {!active.length && onNewAccount && <button type="button" className="btn-secondary" onClick={onNewAccount}><Plus size={16} />افزودن حساب</button>}
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.bank_account_id} onClick={() => form.post(route('cheques.deposit', cheque.id), { preserveScroll: true, onSuccess: onClose })}>واگذاری</button>
                </div>
            </div>
        </Modal>
    );
}

/**
 * «انتقال به غیر»: the cheque is endorsed to a lab (which it pays now, in «حساب لابراتوارها»), a supplier or anyone
 * named. The patient's money stays waiting until the payee cashes it.
 */
function TransferSheet({ cheque, labs, suppliers, kinds, onClose }: { cheque: Cheque; labs: Named[]; suppliers: Named[]; kinds: Record<PayeeKind, string>; onClose: () => void }) {
    const form = useForm({ payee_kind: (labs.length ? 'lab' : suppliers.length ? 'supplier' : 'other') as PayeeKind, lab_id: labs[0]?.id ?? 0, supplier_id: suppliers[0]?.id ?? 0, payee_name: '', note: '' });
    const errors = form.errors as Record<string, string | undefined>;
    const hints: Record<PayeeKind, string> = {
        lab: `${money(cheque.amount)} همین حالا از بدهی مطب به لابراتوار کم می‌شود؛ اگر چک برگشت بخورد، دوباره به آن اضافه می‌شود.`,
        supplier: 'نام تأمین‌کننده کنار چک می‌ماند.',
        other: 'نام گیرنده کنار چک می‌ماند.',
    };
    return (
        <Modal open onClose={onClose} title="انتقال چک به غیر">
            <div className="grid gap-3">
                <Field label="به" error={errors.payee_kind ?? errors.cheque}>
                    <ChoiceCards size="sm" columns={3} value={form.data.payee_kind} onChange={(v) => form.setData('payee_kind', v)} options={(Object.keys(kinds) as PayeeKind[]).map((k) => ({ value: k, label: kinds[k] }))} />
                </Field>
                {form.data.payee_kind === 'lab' && (
                    <Field label="لابراتوار" error={errors.lab_id}>
                        {labs.length ? <select className="input" value={form.data.lab_id} onChange={(e) => form.setData('lab_id', Number(e.target.value))}>{labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select> : <p className="text-[13px] text-muted">لابراتوار فعالی ثبت نشده است.</p>}
                    </Field>
                )}
                {form.data.payee_kind === 'supplier' && (
                    <Field label="تأمین‌کننده" error={errors.supplier_id}>
                        {suppliers.length ? <select className="input" value={form.data.supplier_id} onChange={(e) => form.setData('supplier_id', Number(e.target.value))}>{suppliers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select> : <p className="text-[13px] text-muted">تأمین‌کنندهٔ فعالی ثبت نشده است.</p>}
                    </Field>
                )}
                {form.data.payee_kind === 'other' && <Field label="نام گیرنده" error={errors.payee_name}><input className="input" value={form.data.payee_name} maxLength={120} onChange={(e) => form.setData('payee_name', e.target.value)} /></Field>}
                <Field label="شرح (اختیاری)" error={errors.note}><input className="input" value={form.data.note} maxLength={300} onChange={(e) => form.setData('note', e.target.value)} placeholder="مثلاً بابت صورت‌حساب مهر" /></Field>
                <p className="text-[13px] text-muted">{hints[form.data.payee_kind]}</p>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('cheques.transfer', cheque.id), { preserveScroll: true, onSuccess: onClose })}>ثبت انتقال</button>
                </div>
            </div>
        </Modal>
    );
}

/** One of the clinic's bank accounts: add, change or switch off. */
function AccountSheet({ account, banks, onClose }: { account: Account | null; banks: string[]; onClose: () => void }) {
    const form = useForm({ title: account?.title ?? '', bank: account?.bank ?? '', branch: account?.branch ?? '', account_no: account?.account_no ?? '', iban: account?.iban ?? '', is_active: account?.is_active ?? true });
    const errors = form.errors as Record<string, string | undefined>;
    const save = () => (account ? form.put(route('bank_accounts.update', account.id), { preserveScroll: true, onSuccess: onClose }) : form.post(route('bank_accounts.store'), { preserveScroll: true, onSuccess: onClose }));
    return (
        <Modal open onClose={onClose} title={account ? 'ویرایش حساب بانکی' : 'حساب بانکی تازه'}>
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="نام حساب" hint="مثلاً «حساب جاری مطب»" error={errors.title}><input className="input" value={form.data.title} onChange={(e) => form.setData('title', e.target.value)} /></Field>
                <Field label="بانک" error={errors.bank}>
                    <input className="input" list="account-banks" value={form.data.bank} onChange={(e) => form.setData('bank', e.target.value)} />
                    <datalist id="account-banks">{banks.map((b) => <option key={b} value={b} />)}</datalist>
                </Field>
                <Field label="شمارهٔ حساب (اختیاری)" error={errors.account_no}><input className="input ltr" value={form.data.account_no} onChange={(e) => form.setData('account_no', e.target.value)} /></Field>
                <Field label="شبا (اختیاری)" error={errors.iban}><input className="input ltr" placeholder="IR" value={form.data.iban} onChange={(e) => form.setData('iban', e.target.value)} /></Field>
                <Field label="شعبه (اختیاری)" error={errors.branch}><input className="input" value={form.data.branch} onChange={(e) => form.setData('branch', e.target.value)} /></Field>
                {account && <div className="self-end"><Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فعال" /></div>}
                <div className="flex justify-end gap-2 sm:col-span-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}

/** The totals above the list («انتقال به غیر» only when there is any). */
function Summary({ summary }: { summary: Props['summary'] }) {
    const items = [
        { label: 'در صندوق', value: summary.in_hand },
        { label: 'واگذار به بانک', value: summary.deposited },
        ...(summary.transferred > 0 ? [{ label: 'انتقال به غیر', value: summary.transferred }] : []),
        { label: 'سررسید تا هفت روز', value: summary.due_week },
        { label: 'سررسید گذشته', value: summary.overdue, bad: summary.overdue > 0 },
    ];
    return (
        <div className={`mb-4 grid grid-cols-2 gap-3 ${items.length > 4 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
            {items.map((i) => (
                <Card key={i.label}>
                    <p className="text-[12px] text-muted">{i.label}</p>
                    <p className={`mt-1 text-[17px] font-semibold ${i.bad ? 'text-bad' : ''}`}>{money(i.value)}</p>
                </Card>
            ))}
        </div>
    );
}

function ChequeRow({ c, canAct, open }: { c: Cheque; canAct: boolean; open: (kind: 'deposit' | 'transfer' | 'bounce' | 'return' | 'extend', c: Cheque) => void }) {
    const [showHistory, setShowHistory] = useState(false);
    const clear = async () => {
        const question = c.status === 'transferred' ? `${c.payee?.name ?? 'گیرنده'} چک را وصول کرد؟` : `وصول ${money(c.amount)} ثبت شود؟`;
        if (await ask(`${question} مبلغ به حساب ${c.patient?.name ?? 'بیمار'} می‌رود.`, { ok: 'ثبت وصول' })) router.post(route('cheques.clear', c.id), {}, { preserveScroll: true });
    };
    const live = c.status === 'in_hand' || c.status === 'deposited' || c.status === 'transferred';
    return (
        <li className="px-4 py-3 text-[13px] sm:px-5">
            <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 basis-64">
                    <p className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-semibold">{money(c.amount)}</span>
                        {c.patient && <Link href={route('patients.show', c.patient.id)} className="font-medium hover:text-brand-700">{c.patient.name}</Link>}
                        <Badge tone={TONES[c.status]}>{c.status_label}</Badge>
                        {c.overdue && <Badge tone="bad">سررسید گذشته</Badge>}
                    </p>
                    <p className="mt-1 text-muted">
                        سررسید {faDayShort(c.due_on)} · بانک {c.bank}{c.branch ? ` (${c.branch})` : ''}
                        {c.sayad_id && <> · صیادی <span className="ltr font-mono">{toPersianDigits(c.sayad_id)}</span></>}
                        {c.drawer && <> · {c.drawer}</>}
                        {c.account && <> · {c.account}</>}
                        {c.payee && <> · به {c.payee.kind === 'other' ? '' : `${c.payee.kind_label} `}{c.payee.name}</>}
                        {!c.sayad_registered && live && <span className="text-warn"> · در صیاد ثبت نشده</span>}
                    </p>
                    {c.covers.length > 0 && <p className="text-faint">بابت {c.covers.join('، ')}</p>}
                </div>
                <span className="flex flex-wrap gap-1">
                    {canAct && c.status === 'in_hand' && <button type="button" className="btn-ghost text-[13px]" onClick={() => open('deposit', c)}>واگذاری به بانک</button>}
                    {canAct && c.status === 'in_hand' && <button type="button" className="btn-ghost text-[13px]" onClick={() => open('transfer', c)}>انتقال به غیر</button>}
                    {canAct && live && <button type="button" className="btn-primary text-[13px]" onClick={clear}>وصول شد</button>}
                    {canAct && live && <button type="button" className="btn-ghost text-[13px] text-bad" onClick={() => open('bounce', c)}>برگشت خورد</button>}
                    {canAct && c.status === 'in_hand' && <button type="button" className="btn-ghost text-[13px]" onClick={() => open('extend', c)}>تمدید</button>}
                    {canAct && (c.status === 'in_hand' || c.status === 'bounced') && <button type="button" className="btn-ghost text-[13px]" onClick={() => open('return', c)}>استرداد</button>}
                    <button type="button" className="btn-ghost text-[13px]" onClick={() => setShowHistory((v) => !v)}>{showHistory ? 'بستن تاریخچه' : 'تاریخچه'}</button>
                </span>
            </div>
            {showHistory && (
                <ol className="mt-2 grid gap-1 border-s-2 border-line ps-3 text-[12px] text-muted">
                    {c.history.map((h, n) => (
                        <li key={n}>
                            <span className="font-medium text-ink">{h.label}</span> · {faDateTime(h.at)}{h.by ? ` · ${h.by}` : ''}
                            {h.kind === 'transferred' && h.data?.payee ? <> · به {String(h.data.payee)}</> : null}
                            {h.kind === 'extended' && h.data ? <> · از {faDayShort(String(h.data.from))} به {faDayShort(String(h.data.to))}</> : null}
                            {h.note ? ` · ${h.note}` : ''}
                        </li>
                    ))}
                </ol>
            )}
        </li>
    );
}

export default function Cheques({ cheques, summary, accounts, labs, suppliers, payee_kinds, group, window, patient, groups, windows, banks, can_act, can_manage_accounts, can_issue }: Props) {
    const [sheet, setSheet] = useState<Sheet | null>(null);
    const show = (next: { group?: Group; window?: Window; patient?: number | null }) =>
        router.get(route('cheques.index'), { group: next.group ?? group, window: (next.window ?? window) === 'all' ? undefined : (next.window ?? window), patient: (next.patient === undefined ? patient?.id : next.patient) || undefined }, { preserveScroll: true });
    const close = () => setSheet(null);
    const total = cheques.reduce((n, c) => n + c.amount, 0);
    return (
        <AppLayout title="چک‌ها">
            <PageHeader
                title="چک‌ها"
                subtitle="چک‌هایی که بیماران داده‌اند، به ترتیب سررسید. چک را در «ثبت دریافت» صفحهٔ بیمار بگیرید؛ تا وصول نشده، مبلغش به حساب بیمار نمی‌رود."
                actions={
                    <span className="flex flex-wrap gap-2">
                        {can_issue && <Link href={route('cheques.issued')} className="btn-secondary">چک‌های پرداختی</Link>}
                        {can_manage_accounts && <button type="button" className="btn-secondary" onClick={() => setSheet({ kind: 'account', account: null })}><Plus size={18} />حساب بانکی</button>}
                    </span>
                }
            />
            <Summary summary={summary} />
            <div className="mb-4 flex flex-wrap items-center gap-3">
                <ChoiceCards size="sm" columns={3} value={group} onChange={(v) => show({ group: v })} options={(Object.keys(groups) as Group[]).map((g) => ({ value: g, label: groups[g] }))} />
                {group === 'open' && <ChoiceCards size="sm" columns={3} value={window} onChange={(v) => show({ window: v })} options={(Object.keys(windows) as Window[]).map((k) => ({ value: k, label: windows[k] }))} />}
                {patient && <button type="button" className="btn-ghost text-[13px]" onClick={() => show({ patient: null })}>فقط {patient.name} ✕</button>}
                {cheques.length > 0 && <span className="text-[13px] text-muted">جمع: <span className="font-semibold text-ink">{money(total)}</span></span>}
            </div>
            {!cheques.length ? <Card><EmptyState title={group === 'open' ? 'چک جاری‌ای نیست' : group === 'bounced' ? 'چک برگشتی‌ای نیست' : 'هنوز چکی وصول یا مسترد نشده است'} /></Card> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">{cheques.map((c) => <ChequeRow key={c.id} c={c} canAct={can_act} open={(kind, cheque) => setSheet(kind === 'deposit' || kind === 'transfer' ? { kind, cheque } : { kind, cheque })} />)}</ul>
                </Card>
            )}
            {can_manage_accounts && accounts.length > 0 && (
                <Card className="mt-5" title={<span className="flex items-center gap-2"><Banknote size={16} />حساب‌های بانکی مطب</span>} padded={false}>
                    <ul className="divide-y divide-line">
                        {accounts.map((a) => (
                            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[13px]">
                                <span>
                                    <span className="font-medium">{a.title}</span> · {a.bank}{a.branch ? ` (${a.branch})` : ''}
                                    {a.iban && <span className="ltr ms-2 font-mono text-muted">{a.iban}</span>}
                                    {!a.is_active && <Badge tone="gray">غیرفعال</Badge>}
                                </span>
                                <button type="button" className="btn-ghost text-[13px]" onClick={() => setSheet({ kind: 'account', account: a })}>ویرایش</button>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
            {sheet?.kind === 'deposit' && <DepositSheet cheque={sheet.cheque} accounts={accounts} onClose={close} onNewAccount={can_manage_accounts ? () => setSheet({ kind: 'account', account: null }) : null} />}
            {sheet?.kind === 'transfer' && <TransferSheet cheque={sheet.cheque} labs={labs} suppliers={suppliers} kinds={payee_kinds} onClose={close} />}
            {(sheet?.kind === 'bounce' || sheet?.kind === 'return' || sheet?.kind === 'extend') && <ReasonSheet sheet={sheet} onClose={close} />}
            {sheet?.kind === 'account' && <AccountSheet account={sheet.account} banks={banks} onClose={close} />}
        </AppLayout>
    );
}
