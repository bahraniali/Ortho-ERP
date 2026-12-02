/**
 * «حساب لابراتوار» (decisions/0034): the doctor's account with ORTHO Lab, as the lab's old panel
 * showed it: case packages held and on sale, delivery addresses, standing preferences for the
 * designer and payment, and support requests. Read live from the lab; amounts are rials. Buying
 * and preferences are offered to a clinician or the owner only; the server and the lab check again.
 */
import { Link, router, usePage } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDate, faNum, toman } from '@/lib/format';
import { ArrowRight, Message, Package, Pencil, Plus, Trash2 } from '@/lib/icons';
import type { DeskCase } from './Cases';

interface Held { id: number; name: string; service: string; quantity: number; remaining: number; status: string; expires_on: string | null; days_left: number | null; invoice_id: number | null }
interface OnSale { id: number; name: string; service: string; quantity: number; price_rials: number; unit_price_rials: number; validity_days: number; description: string | null }
interface Address { id: number; title: string; province?: string | null; city?: string | null; address: string; postal_code?: string | null; phone?: string | null; recipient?: string | null; is_default?: boolean }
interface Props {
    account: { packages: Held[]; on_sale: OnSale[]; credit_rials: number; online: boolean };
    settings: { addresses: Address[]; preferences: { designer_note: string | null; payment: 'cash' | 'installments' | null }; topics: Array<{ key: string; label: string; hours: number }>; requests: Array<{ id: number; topic: string; body: string | null; status: string; answer: string | null }> };
    cases: DeskCase[];
}

const PACKAGE_STATUS: Record<string, string> = { active: 'فعال', pending_payment: 'منتظر پرداخت', expired: 'منقضی', used_up: 'تمام‌شده' };

function useMayPay() {
    const clinic = (usePage().props as { auth?: { clinic?: { isClinician?: boolean; role?: string } } }).auth?.clinic;
    return !!clinic && (!!clinic.isClinician || clinic.role === 'owner');
}

export default function LabAccount({ account, settings, cases }: Props) {
    const canPay = useMayPay();
    return (
        <AppLayout title="حساب لابراتوار">
            <PageHeader
                title="حساب لابراتوار"
                subtitle={account.credit_rials > 0 ? `اعتبار شما نزد لابراتوار: ${toman(account.credit_rials)}` : 'بسته‌ها، نشانی‌ها، ترجیحات و پشتیبانی ORTHO Lab'}
                actions={<Link href={route('lab.cases')} className="btn-ghost"><ArrowRight size={18} />پرونده‌ها</Link>}
            />
            <div className="grid gap-5 lg:grid-cols-2">
                <Packages account={account} canPay={canPay} />
                <Addresses addresses={settings.addresses} />
                <Preferences preferences={settings.preferences} canPay={canPay} />
                <Support topics={settings.topics} requests={settings.requests} cases={cases} />
            </div>
        </AppLayout>
    );
}

function Packages({ account, canPay }: { account: Props['account']; canPay: boolean }) {
    const [buying, setBuying] = useState<OnSale | null>(null);
    return (
        <Card title="بسته‌ها">
            {account.packages.length > 0 ? (
                <ul className="mb-4 divide-y divide-line text-[13px]">
                    {account.packages.map((p) => (
                        <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                            <span><Package size={15} className="me-1 inline" />{p.name} <span className="text-muted">· {p.service} · {faNum(p.remaining)} از {faNum(p.quantity)} مانده{p.expires_on && ` · تا ${faDate(p.expires_on)}`}</span></span>
                            <Badge tone={p.status === 'active' ? 'ok' : 'gray'}>{PACKAGE_STATUS[p.status] ?? p.status}</Badge>
                        </li>
                    ))}
                </ul>
            ) : <p className="mb-4 text-[13px] text-muted">بستهٔ فعالی ندارید.</p>}
            {account.on_sale.length > 0 && (
                <>
                    <p className="mb-2 text-[12px] font-medium text-faint">بسته‌های قابل خرید</p>
                    <ul className="divide-y divide-line text-[13px]">
                        {account.on_sale.map((p) => (
                            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                <span>{p.name} <span className="text-muted">· {p.service} · {faNum(p.quantity)} پرونده · {faNum(p.validity_days)} روز</span>{p.description && <span className="block text-[12px] text-faint">{p.description}</span>}</span>
                                <span className="flex items-center gap-2">{toman(p.price_rials)}{canPay && <button type="button" className="btn-secondary text-[13px]" onClick={() => setBuying(p)}>خرید</button>}</span>
                            </li>
                        ))}
                    </ul>
                </>
            )}
            {buying && <BuyModal pkg={buying} onClose={() => setBuying(null)} />}
        </Card>
    );
}

function BuyModal({ pkg, onClose }: { pkg: OnSale; onClose: () => void }) {
    const errors = (usePage().props.errors ?? {}) as Record<string, string>;
    const [accept, setAccept] = useState(false);
    return (
        <Modal open onClose={onClose} title={`خرید ${pkg.name}`}>
            <div className="grid gap-4 text-[13px]">
                <p>{faNum(pkg.quantity)} پرونده {pkg.service} به مبلغ <span className="font-semibold">{toman(pkg.price_rials)}</span>، معتبر {faNum(pkg.validity_days)} روز.</p>
                <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
                    <span>می‌دانم پرونده‌های استفاده‌نشده پس از پایان مدت می‌سوزد.</span>
                </label>
                {errors.accept_terms && <p role="alert" className="text-bad">{errors.accept_terms}</p>}
                <p className="text-muted">لابراتوار صورت‌حساب صادر می‌کند و پس از پرداخت، بسته فعال می‌شود.</p>
                <button type="button" className="btn-primary w-fit" disabled={!accept} onClick={() => router.post(route('lab.packages.buy'), { package_id: pkg.id, accept_terms: true })}>صدور صورت‌حساب</button>
            </div>
        </Modal>
    );
}

const EMPTY_ADDRESS: Omit<Address, 'id'> = { title: '', province: '', city: '', address: '', postal_code: '', phone: '', recipient: '', is_default: false };

function Addresses({ addresses }: { addresses: Address[] }) {
    const [editing, setEditing] = useState<Address | Omit<Address, 'id'> | null>(null);
    const destroy = async (a: Address) => {
        if (await ask(`نشانی «${a.title}» حذف شود؟`)) router.delete(route('lab.addresses.destroy', a.id), { preserveScroll: true });
    };
    return (
        <Card title="نشانی‌های ارسال" actions={<button type="button" className="btn-secondary text-[13px]" onClick={() => setEditing(EMPTY_ADDRESS)}><Plus size={15} />نشانی تازه</button>}>
            {addresses.length ? (
                <ul className="divide-y divide-line text-[13px]">
                    {addresses.map((a) => (
                        <li key={a.id} className="flex items-start justify-between gap-2 py-2">
                            <span><span className="font-medium">{a.title}</span>{a.is_default && <Badge tone="brand">پیش‌فرض</Badge>}<span className="block text-muted">{[a.province, a.city, a.address].filter(Boolean).join('، ')}</span></span>
                            <span className="flex shrink-0 gap-1">
                                <button type="button" className="btn-ghost min-h-9 min-w-9" aria-label="ویرایش" onClick={() => setEditing(a)}><Pencil size={15} /></button>
                                <button type="button" className="btn-ghost min-h-9 min-w-9 text-bad" aria-label="حذف" onClick={() => destroy(a)}><Trash2 size={15} /></button>
                            </span>
                        </li>
                    ))}
                </ul>
            ) : <EmptyState title="نشانی‌ای ثبت نشده است." />}
            {editing && <AddressModal address={editing} onClose={() => setEditing(null)} />}
        </Card>
    );
}

function AddressModal({ address, onClose }: { address: Address | Omit<Address, 'id'>; onClose: () => void }) {
    const errors = (usePage().props.errors ?? {}) as Record<string, string>;
    const [form, setForm] = useState({ ...EMPTY_ADDRESS, ...address });
    const id = 'id' in address ? address.id : null;
    const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
    const save = () => {
        const data = { title: form.title, province: form.province || null, city: form.city || null, address: form.address, postal_code: form.postal_code || null, phone: form.phone || null, recipient: form.recipient || null, is_default: !!form.is_default };
        const opts = { preserveScroll: true, onSuccess: onClose };
        if (id) router.put(route('lab.addresses.update', id), data, opts);
        else router.post(route('lab.addresses.store'), data, opts);
    };
    return (
        <Modal open onClose={onClose} title={id ? 'ویرایش نشانی' : 'نشانی تازه'}>
            <div className="grid gap-3 text-[13px]">
                <Field label="عنوان" error={errors.title}><input className="input" maxLength={80} value={form.title} onChange={set('title')} /></Field>
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="استان"><input className="input" maxLength={60} value={form.province ?? ''} onChange={set('province')} /></Field>
                    <Field label="شهر"><input className="input" maxLength={60} value={form.city ?? ''} onChange={set('city')} /></Field>
                </div>
                <Field label="نشانی" error={errors.address}><textarea className="input min-h-20" maxLength={400} value={form.address} onChange={set('address')} /></Field>
                <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="کد پستی"><input className="input ltr" maxLength={20} value={form.postal_code ?? ''} onChange={set('postal_code')} /></Field>
                    <Field label="تلفن"><input className="input ltr" maxLength={20} value={form.phone ?? ''} onChange={set('phone')} /></Field>
                    <Field label="گیرنده"><input className="input" maxLength={120} value={form.recipient ?? ''} onChange={set('recipient')} /></Field>
                </div>
                <label className="flex items-center gap-2"><input type="checkbox" checked={!!form.is_default} onChange={(e) => setForm({ ...form, is_default: e.target.checked })} />نشانی پیش‌فرض</label>
                <button type="button" className="btn-primary w-fit" onClick={save}>ذخیره</button>
            </div>
        </Modal>
    );
}

function Preferences({ preferences, canPay }: { preferences: Props['settings']['preferences']; canPay: boolean }) {
    const [note, setNote] = useState(preferences.designer_note ?? '');
    const [payment, setPayment] = useState<string>(preferences.payment ?? '');
    return (
        <Card title="ترجیحات">
            <div className="grid gap-3 text-[13px]">
                <Field label="یادداشت همیشگی برای طراح"><textarea className="input min-h-20" maxLength={2000} disabled={!canPay} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
                <Field label="روش پرداخت دلخواه">
                    <select className="input" disabled={!canPay} value={payment} onChange={(e) => setPayment(e.target.value)}>
                        <option value="">بدون ترجیح</option>
                        <option value="cash">نقدی</option>
                        <option value="installments">اقساطی</option>
                    </select>
                </Field>
                {canPay ? (
                    <button type="button" className="btn-primary w-fit" onClick={() => router.put(route('lab.preferences'), { designer_note: note || null, payment: payment || null }, { preserveScroll: true })}>ذخیره</button>
                ) : <p className="text-muted">ترجیحات را پزشک یا مدیر مطب تغییر می‌دهد.</p>}
            </div>
        </Card>
    );
}

function Support({ topics, requests, cases }: { topics: Props['settings']['topics']; requests: Props['settings']['requests']; cases: DeskCase[] }) {
    const errors = (usePage().props.errors ?? {}) as Record<string, string>;
    const [topic, setTopic] = useState('');
    const [body, setBody] = useState('');
    const [caseId, setCaseId] = useState('');
    const label = (key: string) => topics.find((t) => t.key === key)?.label ?? key;
    const send = () => router.post(route('lab.support'), { topic, body: body || null, case_id: caseId ? Number(caseId) : null }, { preserveScroll: true, onSuccess: () => { setBody(''); setTopic(''); setCaseId(''); } });
    return (
        <Card title="پشتیبانی لابراتوار">
            <div className="grid gap-3 text-[13px]">
                <Field label="موضوع" error={errors.topic}>
                    <select className="input" value={topic} onChange={(e) => setTopic(e.target.value)}>
                        <option value="">انتخاب موضوع</option>
                        {topics.map((t) => <option key={t.key} value={t.key}>{t.label} (پاسخ تا {faNum(t.hours)} ساعت)</option>)}
                    </select>
                </Field>
                {cases.length > 0 && (
                    <Field label="دربارهٔ پرونده (اختیاری)">
                        <select className="input" value={caseId} onChange={(e) => setCaseId(e.target.value)}>
                            <option value="">—</option>
                            {cases.map((c) => <option key={c.id} value={c.id}>{c.code ?? c.id} · {c.patient_name ?? 'بیمار'}</option>)}
                        </select>
                    </Field>
                )}
                <Field label="توضیح"><textarea className="input min-h-20" maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
                <button type="button" className="btn-primary w-fit" disabled={!topic} onClick={send}><Message size={15} />ارسال درخواست</button>
            </div>
            {requests.length > 0 && (
                <ul className="mt-4 divide-y divide-line border-t border-line text-[13px]">
                    {requests.map((r) => (
                        <li key={r.id} className="py-2">
                            <p className="flex items-center gap-2"><span className="font-medium">{label(r.topic)}</span><Badge tone={r.status === 'open' ? 'warn' : 'ok'}>{r.status === 'open' ? 'باز' : 'پاسخ داده شد'}</Badge></p>
                            {r.body && <p className="text-muted">{r.body}</p>}
                            {r.answer && <p className="mt-1 rounded-xl bg-canvas px-2 py-1">{r.answer}</p>}
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}
