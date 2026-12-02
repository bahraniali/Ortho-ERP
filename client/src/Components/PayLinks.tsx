/**
 * «ارسال لینک پرداخت» in «دفتر بیمار» (decisions/0351, owner's decision 2026-11-15): reception sends the patient one
 * link for the balance, or part of it, and sees the last links' state (sent, opened, paid, expired, cancelled) with
 * «لغو» for an open one. The server sends it through the patient app, else Bale, else SMS; when nothing could be
 * sent the link is shown here to hand over. Amounts travel in rials and are typed and shown in the clinic's unit.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Field, Modal } from '@/Components/ui';
import { faDateTime, money, moneyUnitLabel, toPersianDigits } from '@/lib/format';
import { Copy, Send, X } from '@/lib/icons';

type State = 'sending' | 'sent' | 'not_sent' | 'opened' | 'paid' | 'expired' | 'cancelled';
export type PayLink = { id: number; amount: number; state: State; state_label: string; channel_label: string | null; created_at: string; expires_at: string; by: string | null; can_cancel: boolean; link: string };
/** `online`: the clinic's gateway is on, so a link can be paid. */
export type PayLinksPanel = { online: boolean; hours: number; links: PayLink[] };

const TONES: Record<State, 'gray' | 'brand' | 'ok' | 'bad'> = { sending: 'gray', sent: 'brand', opened: 'brand', not_sent: 'bad', paid: 'ok', expired: 'gray', cancelled: 'gray' };

/** The button for the card's header; renders nothing without a debt or the clinic's gateway. */
export function PayLinkButton({ patientId, balance, panel }: { patientId: number; balance: number; panel: PayLinksPanel }) {
    const [open, setOpen] = useState(false);
    const form = useForm({ amount: balance, request_key: '' });
    if (!panel.online || balance <= 0) return null;
    const start = () => {
        form.setData({ amount: balance, request_key: crypto.randomUUID() });
        form.clearErrors();
        setOpen(true);
    };
    return (
        <>
            <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={start}><Send size={16} />ارسال لینک پرداخت</button>
            <Modal open={open} onClose={() => setOpen(false)} title="ارسال لینک پرداخت">
                <div className="grid gap-4">
                    <Field label={`مبلغ (${moneyUnitLabel()})`} error={form.errors.amount ?? (form.errors as Record<string, string>).payment}>
                        <MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} autoFocus />
                    </Field>
                    <p className="text-[12px] text-muted">
                        مانده حساب {money(balance)}. لینک در برنامهٔ بیمار، وگرنه با بله یا پیامک فرستاده می‌شود، {toPersianDigits(String(panel.hours))} ساعت معتبر است و یک بار پرداخت می‌شود؛ لینک باز قبلی لغو می‌شود.
                    </p>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing || form.data.amount <= 0 || form.data.amount > balance} onClick={() => form.post(route('pay_links.store', patientId), { preserveScroll: true, onSuccess: () => setOpen(false) })}><Send size={16} />ارسال</button>
                    </div>
                </div>
            </Modal>
        </>
    );
}

/** The last links, newest first; nothing when none was ever sent. */
export function PayLinkList({ links }: { links: PayLink[] }) {
    if (!links.length) return null;
    const cancel = (id: number) => router.post(route('pay_links.cancel', id), {}, { preserveScroll: true });
    return (
        <div className="border-b border-line px-4 py-2.5">
            <p className="text-[12px] font-semibold text-muted">لینک‌های پرداخت</p>
            <ul className="mt-1 grid gap-1.5">
                {links.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                        <Badge tone={TONES[l.state]}>{l.state_label}</Badge>
                        <span className="font-medium">{money(l.amount)}</span>
                        <span className="min-w-0 flex-1 text-[12px] text-faint">{faDateTime(l.created_at)}{l.channel_label ? ` · ${l.channel_label}` : ''}{l.by ? ` · ${l.by}` : ''}</span>
                        {l.state === 'not_sent' && l.can_cancel && <button type="button" className="btn-ghost min-h-8 px-2 text-[12px]" onClick={() => void navigator.clipboard?.writeText(l.link)}><Copy size={14} />رونوشت لینک</button>}
                        {l.can_cancel && <button type="button" className="btn-ghost min-h-8 px-2 text-[12px]" onClick={() => cancel(l.id)}><X size={14} />لغو</button>}
                    </li>
                ))}
            </ul>
        </div>
    );
}
