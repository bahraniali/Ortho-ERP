/**
 * «چک‌های پرداختی» (decisions/0329): the cheques the clinic writes, from its chequebooks, to a lab (paid in its account
 * at once), a supplier or anyone named; the steps finance takes on each (پاس شد، برگشت خورد، ابطال), and the
 * chequebooks with their next free leaf. The leaves, amounts and states are the server's; this page decides nothing.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDateTime, faDayShort, money, toLatinDigits, toPersianDigits } from '@/lib/format';
import { todayIso } from '@/lib/jalali';
import { Banknote, Plus } from '@/lib/icons';

type Status = 'issued' | 'passed' | 'bounced' | 'void';
type Group = 'open' | 'closed';
type PayeeKind = 'lab' | 'supplier' | 'other';
interface Named { id: number; name: string }
interface Step { kind: string; label: string; note: string | null; by: string | null; at: string }
interface Issued {
    id: number;
    status: Status;
    status_label: string;
    serial: string | null;
    series: string | null;
    sayad_id: string | null;
    bank: string;
    account: string | null;
    amount: number;
    due_on: string;
    overdue: boolean;
    payee: { kind: PayeeKind; kind_label: string; name: string | null } | null;
    note: string | null;
    history: Step[];
}
interface Book { id: number; account: string; bank: string; series: string | null; first_serial: number; sheets: number; used: number; next_serial: number | null; is_active: boolean }
interface Account { id: number; title: string; bank: string }
interface Props {
    cheques: Issued[];
    summary: { outstanding: number; due_week: number; overdue: number };
    chequebooks: Book[];
    accounts: Account[];
    labs: Named[];
    suppliers: Named[];
    payee_kinds: Record<PayeeKind, string>;
    group: Group;
    groups: Record<Group, string>;
    can_manage_books: boolean;
}

const TONES: Record<Status, 'warn' | 'ok' | 'bad' | 'gray'> = { issued: 'warn', passed: 'ok', bounced: 'bad', void: 'gray' };
type Sheet = { kind: 'issue' } | { kind: 'book' } | { kind: 'bounce' | 'void'; cheque: Issued } | { kind: 'leaf'; book: Book };
const bookLabel = (b: Book) => `${b.account}${b.series ? ` · سری ${b.series}` : ''} · ${toPersianDigits(String(b.first_serial))} تا ${toPersianDigits(String(b.first_serial + b.sheets - 1))}`;

/** «صدور چک»: a free leaf of an active book, the amount, the due date and who it goes to. */
function IssueSheet({ books, labs, suppliers, kinds, onClose }: { books: Book[]; labs: Named[]; suppliers: Named[]; kinds: Record<PayeeKind, string>; onClose: () => void }) {
    const open = books.filter((b) => b.is_active && b.next_serial !== null);
    const form = useForm({ chequebook_id: open[0]?.id ?? 0, serial: String(open[0]?.next_serial ?? ''), sayad_id: '', amount: 0, due_on: todayIso(), payee_kind: (labs.length ? 'lab' : suppliers.length ? 'supplier' : 'other') as PayeeKind, lab_id: labs[0]?.id ?? 0, supplier_id: suppliers[0]?.id ?? 0, payee_name: '', note: '' });
    const errors = form.errors as Record<string, string | undefined>;
    const pickBook = (id: number) => {
        form.setData((d) => ({ ...d, chequebook_id: id, serial: String(open.find((b) => b.id === id)?.next_serial ?? '') }));
    };
    if (!open.length) {
        return (
            <Modal open onClose={onClose} title="صدور چک">
                <p className="text-[13px] text-muted">دسته‌چک فعالی با برگ خالی نیست. اول یک دسته‌چک اضافه کنید.</p>
            </Modal>
        );
    }
    return (
        <Modal open onClose={onClose} title="صدور چک">
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                    <Field label="دسته‌چک" error={errors.chequebook_id}>
                        <select className="input" value={form.data.chequebook_id} onChange={(e) => pickBook(Number(e.target.value))}>{open.map((b) => <option key={b.id} value={b.id}>{bookLabel(b)}</option>)}</select>
                    </Field>
                </div>
                <Field label="شمارهٔ برگ" error={errors.serial}><input className="input ltr" inputMode="numeric" value={form.data.serial} onChange={(e) => form.setData('serial', toLatinDigits(e.target.value).replace(/\D/g, ''))} /></Field>
                <Field label="شمارهٔ صیادی (اختیاری)" error={errors.sayad_id}><input className="input ltr" inputMode="numeric" maxLength={16} value={form.data.sayad_id} onChange={(e) => form.setData('sayad_id', toLatinDigits(e.target.value).replace(/\D/g, ''))} /></Field>
                <Field label="مبلغ" error={errors.amount}><MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} /></Field>
                <Field label="تاریخ سررسید" error={errors.due_on}><JalaliDateInput value={form.data.due_on} maxYear={1410} onChange={(v) => form.setData('due_on', v)} /></Field>
                <div className="sm:col-span-2">
                    <Field label="در وجه" error={errors.payee_kind}>
                        <ChoiceCards size="sm" columns={3} value={form.data.payee_kind} onChange={(v) => form.setData('payee_kind', v)} options={(Object.keys(kinds) as PayeeKind[]).map((k) => ({ value: k, label: kinds[k] }))} />
                    </Field>
                </div>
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
                {form.data.payee_kind === 'other' && <Field label="نام گیرنده" error={errors.payee_name}><input className="input" maxLength={120} value={form.data.payee_name} onChange={(e) => form.setData('payee_name', e.target.value)} /></Field>}
                <Field label="شرح (اختیاری)" error={errors.note}><input className="input" maxLength={300} value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} placeholder="مثلاً اجارهٔ آذر" /></Field>
                {form.data.payee_kind === 'lab' && <p className="text-[13px] text-muted sm:col-span-2">مبلغ همین حالا از بدهی مطب به لابراتوار کم می‌شود؛ اگر چک برگشت بخورد یا باطل شود، دوباره به آن اضافه می‌شود.</p>}
                <div className="flex justify-end gap-2 sm:col-span-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.amount} onClick={() => form.post(route('cheques.issue'), { preserveScroll: true, onSuccess: onClose })}>صدور</button>
                </div>
            </div>
        </Modal>
    );
}

/** A new chequebook: which account, its series, the first leaf's number and how many leaves. */
function BookSheet({ accounts, onClose }: { accounts: Account[]; onClose: () => void }) {
    const form = useForm({ bank_account_id: accounts[0]?.id ?? 0, series: '', first_serial: '', sheets: 25 });
    const errors = form.errors as Record<string, string | undefined>;
    return (
        <Modal open onClose={onClose} title="دسته‌چک تازه">
            {accounts.length ? (
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                        <Field label="حساب" error={errors.bank_account_id}>
                            <ChoiceCards size="sm" columns={2} value={form.data.bank_account_id} onChange={(v) => form.setData('bank_account_id', v)} options={accounts.map((a) => ({ value: a.id, label: a.title, hint: a.bank }))} />
                        </Field>
                    </div>
                    <Field label="سری (اختیاری)" error={errors.series}><input className="input" maxLength={20} value={form.data.series} onChange={(e) => form.setData('series', e.target.value)} /></Field>
                    <Field label="شمارهٔ نخستین برگ" error={errors.first_serial}><input className="input ltr" inputMode="numeric" value={form.data.first_serial} onChange={(e) => form.setData('first_serial', toLatinDigits(e.target.value).replace(/\D/g, ''))} /></Field>
                    <Field label="تعداد برگ" error={errors.sheets}>
                        <ChoiceCards size="sm" columns={4} value={form.data.sheets} onChange={(v) => form.setData('sheets', v)} options={[10, 25, 50, 100].map((n) => ({ value: n, label: toPersianDigits(String(n)) }))} />
                    </Field>
                    <div className="flex items-end justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('chequebooks.store'), { preserveScroll: true, onSuccess: onClose })}>ذخیره</button>
                    </div>
                </div>
            ) : (
                <p className="text-[13px] text-muted">اول در صفحهٔ «چک‌ها» یک حساب بانکی فعال برای مطب اضافه کنید.</p>
            )}
        </Modal>
    );
}

/** A step that takes a reason: «برگشت خورد», «ابطال» of a cheque, or writing off a spoiled leaf. */
function ReasonSheet({ sheet, onClose }: { sheet: Extract<Sheet, { kind: 'bounce' | 'void' | 'leaf' }>; onClose: () => void }) {
    const form = useForm({ reason: '', serial: sheet.kind === 'leaf' ? String(sheet.book.next_serial ?? '') : '' });
    const errors = form.errors as Record<string, string | undefined>;
    const title = { bounce: 'برگشت چک مطب', void: 'ابطال چک', leaf: 'ابطال برگ خراب' }[sheet.kind];
    const hint = {
        bounce: 'اگر چک در وجه لابراتوار بوده، مبلغش دوباره به بدهی مطب به لابراتوار اضافه می‌شود.',
        void: 'چک پس گرفته شد و پرداخت نمی‌شود. اگر در وجه لابراتوار بوده، مبلغش دوباره به بدهی مطب اضافه می‌شود.',
        leaf: 'این برگ دیگر صادر نمی‌شود.',
    }[sheet.kind];
    const submit = () => {
        if (sheet.kind === 'leaf') form.post(route('chequebooks.void_leaf', sheet.book.id), { preserveScroll: true, onSuccess: onClose });
        else form.post(route(sheet.kind === 'bounce' ? 'cheques.issued.bounce' : 'cheques.issued.void', sheet.cheque.id), { preserveScroll: true, onSuccess: onClose });
    };
    return (
        <Modal open onClose={onClose} title={title}>
            <div className="grid gap-3">
                <p className="text-[13px] text-muted">{hint}</p>
                {sheet.kind === 'leaf' && <Field label="شمارهٔ برگ" error={errors.serial}><input className="input ltr" inputMode="numeric" value={form.data.serial} onChange={(e) => form.setData('serial', toLatinDigits(e.target.value).replace(/\D/g, ''))} /></Field>}
                <Field label="دلیل" error={errors.reason ?? errors.cheque}><input className="input" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className={sheet.kind === 'leaf' ? 'btn-primary' : 'btn-danger'} disabled={form.processing} onClick={submit}>ثبت</button>
                </div>
            </div>
        </Modal>
    );
}

function IssuedRow({ c, open }: { c: Issued; open: (kind: 'bounce' | 'void', c: Issued) => void }) {
    const [showHistory, setShowHistory] = useState(false);
    const pass = async () => {
        if (await ask(`پاس شدن چک ${money(c.amount)} ثبت شود؟`, { ok: 'پاس شد' })) router.post(route('cheques.issued.pass', c.id), {}, { preserveScroll: true });
    };
    return (
        <li className="px-4 py-3 text-[13px] sm:px-5">
            <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 basis-64">
                    <p className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-semibold">{c.status === 'void' && !c.amount ? 'برگ باطل' : money(c.amount)}</span>
                        {c.payee && <span className="font-medium">در وجه {c.payee.kind === 'other' ? '' : `${c.payee.kind_label} `}{c.payee.name}</span>}
                        <Badge tone={TONES[c.status]}>{c.status_label}</Badge>
                        {c.overdue && <Badge tone="bad">سررسید گذشته</Badge>}
                    </p>
                    <p className="mt-1 text-muted">
                        {c.amount > 0 && <>سررسید {faDayShort(c.due_on)} · </>}برگ <span className="ltr">{toPersianDigits(c.serial ?? '')}</span>{c.series ? ` (سری ${c.series})` : ''} · {c.account ?? c.bank}
                        {c.sayad_id && <> · صیادی <span className="ltr font-mono">{toPersianDigits(c.sayad_id)}</span></>}
                        {c.note && <> · {c.note}</>}
                    </p>
                </div>
                <span className="flex flex-wrap gap-1">
                    {c.status === 'issued' && <button type="button" className="btn-primary text-[13px]" onClick={pass}>پاس شد</button>}
                    {c.status === 'issued' && <button type="button" className="btn-ghost text-[13px] text-bad" onClick={() => open('bounce', c)}>برگشت خورد</button>}
                    {c.status === 'issued' && <button type="button" className="btn-ghost text-[13px]" onClick={() => open('void', c)}>ابطال</button>}
                    <button type="button" className="btn-ghost text-[13px]" onClick={() => setShowHistory((v) => !v)}>{showHistory ? 'بستن تاریخچه' : 'تاریخچه'}</button>
                </span>
            </div>
            {showHistory && (
                <ol className="mt-2 grid gap-1 border-s-2 border-line ps-3 text-[12px] text-muted">
                    {c.history.map((h, n) => <li key={n}><span className="font-medium text-ink">{h.label}</span> · {faDateTime(h.at)}{h.by ? ` · ${h.by}` : ''}{h.note ? ` · ${h.note}` : ''}</li>)}
                </ol>
            )}
        </li>
    );
}

export default function IssuedCheques({ cheques, summary, chequebooks, accounts, labs, suppliers, payee_kinds, group, groups, can_manage_books }: Props) {
    const [sheet, setSheet] = useState<Sheet | null>(null);
    const close = () => setSheet(null);
    const items = [
        { label: 'چک‌های پاس‌نشده', value: summary.outstanding },
        { label: 'سررسید تا هفت روز', value: summary.due_week },
        { label: 'سررسید گذشته', value: summary.overdue, bad: summary.overdue > 0 },
    ];
    return (
        <AppLayout title="چک‌های پرداختی">
            <PageHeader
                title="چک‌های پرداختی"
                subtitle="چک‌هایی که مطب از دسته‌چک‌هایش می‌کشد. چک در وجه لابراتوار همان لحظه در حساب لابراتوار پرداخت ثبت می‌شود."
                actions={
                    <span className="flex flex-wrap gap-2">
                        <Link href={route('cheques.index')} className="btn-secondary">چک‌های دریافتی</Link>
                        <button type="button" className="btn-primary" onClick={() => setSheet({ kind: 'issue' })}><Plus size={18} />صدور چک</button>
                    </span>
                }
            />
            <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
                {items.map((i) => (
                    <Card key={i.label}>
                        <p className="text-[12px] text-muted">{i.label}</p>
                        <p className={`mt-1 text-[17px] font-semibold ${i.bad ? 'text-bad' : ''}`}>{money(i.value)}</p>
                    </Card>
                ))}
            </div>
            <div className="mb-4">
                <ChoiceCards size="sm" columns={2} value={group} onChange={(v) => router.get(route('cheques.issued'), { group: v }, { preserveScroll: true })} options={(Object.keys(groups) as Group[]).map((g) => ({ value: g, label: groups[g] }))} />
            </div>
            {!cheques.length ? <Card><EmptyState title={group === 'open' ? 'چک پاس‌نشده‌ای نیست' : 'هنوز چکی پاس، برگشت یا باطل نشده است'} /></Card> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">{cheques.map((c) => <IssuedRow key={c.id} c={c} open={(kind, cheque) => setSheet({ kind, cheque })} />)}</ul>
                </Card>
            )}
            <Card
                className="mt-5"
                title={<span className="flex items-center gap-2"><Banknote size={16} />دسته‌چک‌ها</span>}
                actions={can_manage_books && <button type="button" className="btn-ghost text-[13px]" onClick={() => setSheet({ kind: 'book' })}><Plus size={16} />دسته‌چک تازه</button>}
                padded={false}
            >
                {chequebooks.length ? (
                    <ul className="divide-y divide-line">
                        {chequebooks.map((b) => (
                            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[13px]">
                                <span>
                                    <span className="font-medium">{bookLabel(b)}</span>
                                    <span className="text-muted"> · {toPersianDigits(String(b.used))} از {toPersianDigits(String(b.sheets))} برگ{b.next_serial !== null ? ` · برگ بعدی ${toPersianDigits(String(b.next_serial))}` : ' · تمام شد'}</span>
                                    {!b.is_active && <Badge tone="gray">غیرفعال</Badge>}
                                </span>
                                <span className="flex gap-1">
                                    {b.is_active && b.next_serial !== null && <button type="button" className="btn-ghost text-[13px]" onClick={() => setSheet({ kind: 'leaf', book: b })}>ابطال برگ</button>}
                                    {can_manage_books && <button type="button" className="btn-ghost text-[13px]" onClick={() => router.put(route('chequebooks.update', b.id), { is_active: !b.is_active }, { preserveScroll: true })}>{b.is_active ? 'غیرفعال کن' : 'فعال کن'}</button>}
                                </span>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="px-4 py-3 text-[13px] text-muted">هنوز دسته‌چکی ثبت نشده است.</p>
                )}
            </Card>
            {sheet?.kind === 'issue' && <IssueSheet books={chequebooks} labs={labs} suppliers={suppliers} kinds={payee_kinds} onClose={close} />}
            {sheet?.kind === 'book' && <BookSheet accounts={accounts} onClose={close} />}
            {(sheet?.kind === 'bounce' || sheet?.kind === 'void' || sheet?.kind === 'leaf') && <ReasonSheet sheet={sheet} onClose={close} />}
        </AppLayout>
    );
}
