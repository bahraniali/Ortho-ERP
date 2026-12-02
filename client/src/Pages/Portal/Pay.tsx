/** Paying for a portal visit: the fee, what is paid, the choices the clinic allows, and the gateway. */
import { Link, router, usePage } from '@inertiajs/react';
import { useRef, useState } from 'react';
import { Card, Field } from '@/Components/ui';
import { faDateTime, faDay, faTime, toLatinDigits, toman, toPersianDigits } from '@/lib/format';
import { JsonError, postJson, uploadFile } from '@/lib/http';
import { ArrowRight, Cash, CheckCircle2, Copy, CreditCard, Loader2, Receipt } from '@/lib/icons';
import PortalLayout from '@/Layouts/PortalLayout';
import type { SharedProps } from '@/types';

interface Props {
    appointment: { id: number; day: string; start: string; type: string; clinician: string | null; status: string };
    options: {
        fee: number;
        paid: number;
        submitted: number;
        due: number;
        status: string;
        due_at: string | null;
        methods: { zarinpal: boolean; card: { number: string; holder: string | null } | null; cash: boolean };
    };
}

const groups = (n: string) => n.replace(/(\d{4})(?=\d)/g, '$1-');

/** Pay the fee of a waiting visit: online, by card transfer (finance checks it), or at the desk. */
export default function Pay({ appointment: a, options: o }: Props) {
    const [online, setOnline] = useState(false);
    const [card, setCard] = useState({ tracking_code: '', card_last4: '' });
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [sending, setSending] = useState(false);
    const [done, setDone] = useState(false);
    const [copied, setCopied] = useState(false);
    const file = useRef<HTMLInputElement>(null);
    const pageErrors = usePage<SharedProps>().props.errors;
    const waiting = o.status === 'pending_payment' && o.due > 0 && o.submitted < o.due;

    const payOnline = () => {
        setOnline(true);
        router.post(route('portal.pay.online', a.id), {}, { onFinish: () => setOnline(false) });
    };
    const sendCard = async () => {
        setSending(true);
        setErrors({});
        try {
            const r = await postJson<{ payment_id: number }>(route('portal.pay.card', a.id), { tracking_code: card.tracking_code, card_last4: card.card_last4 || null });
            const f = file.current?.files?.[0];
            if (f) await uploadFile(route('portal.pay.receipt', r.payment_id), f).catch(() => setErrors({ file: 'اطلاعات واریز ثبت شد اما رسید ارسال نشد؛ مشکلی نیست.' }));
            setDone(true);
        } catch (e) {
            setErrors(e instanceof JsonError ? { ...e.errors, ...(Object.keys(e.errors).length ? {} : { payment: e.message }) } : { payment: 'ثبت ناموفق بود.' });
        } finally {
            setSending(false);
        }
    };

    return (
        <PortalLayout title="پرداخت نوبت">
            <Link href={route('portal')} className="btn-ghost mb-3 min-h-10 px-0"><ArrowRight size={16} />بازگشت</Link>
            <Card>
                <p className="font-semibold">{faDay(a.day)}، ساعت {faTime(a.start)}</p>
                <p className="text-[13px] text-muted">{a.type}{a.clinician ? `، ${a.clinician}` : ''}</p>
                <div className="mt-4 flex items-end justify-between gap-2 border-t border-line pt-4">
                    <span className="text-muted">مبلغ قابل پرداخت</span>
                    <span className="text-xl font-bold">{toman(o.due)}</span>
                </div>
                {waiting && o.due_at && <p className="mt-2 text-[13px] text-warn">مهلت پرداخت: {faDateTime(o.due_at)}. پس از آن نوبت آزاد می‌شود.</p>}
                {!waiting && !done && <p className="mt-3 rounded-xl bg-canvas px-3 py-2 text-[13px] text-muted">{o.submitted >= o.due && o.due > 0 ? 'رسید پرداخت شما ثبت شده و در انتظار تأیید واحد مالی است.' : 'این نوبت پرداخت معوقی ندارد.'}</p>}
            </Card>

            {done ? (
                <Card className="mt-4">
                    <div className="flex flex-col items-center gap-2 py-4 text-center">
                        <CheckCircle2 size={36} className="text-ok" />
                        <p className="font-semibold">اطلاعات واریز ثبت شد</p>
                        <p className="text-[13px] text-muted">پس از تأیید واحد مالی، نوبت قطعی می‌شود. تا آن زمان نوبت برای شما نگه داشته می‌شود.</p>
                        {errors.file && <p className="text-[12px] text-warn">{errors.file}</p>}
                        <Link href={route('portal')} className="btn-primary mt-2 min-h-11">بازگشت به نوبت‌ها</Link>
                    </div>
                </Card>
            ) : waiting && (
                <div className="mt-4 grid gap-4">
                    {o.methods.zarinpal && (
                        <Card title={<span className="flex items-center gap-2"><CreditCard size={16} />پرداخت آنلاین</span>}>
                            <p className="mb-3 text-[13px] text-muted">با همه کارت‌های بانکی عضو شتاب، از درگاه امن زرین‌پال. نوبت بلافاصله قطعی می‌شود.</p>
                            <button type="button" className="btn-primary min-h-11 w-full" disabled={online} onClick={payOnline}>
                                {online && <Loader2 size={16} className="animate-spin" />}پرداخت {toman(o.due)}
                            </button>
                            {pageErrors.payment && <p className="mt-2 text-[13px] text-bad" role="alert">{pageErrors.payment}</p>}
                        </Card>
                    )}
                    {o.methods.card && (
                        <Card title={<span className="flex items-center gap-2"><Receipt size={16} />کارت‌به‌کارت</span>}>
                            <div className="grid gap-3">
                                <div className="flex items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2">
                                    <span>
                                        <span className="ltr block text-right text-[16px] font-semibold tracking-wide">{toPersianDigits(groups(o.methods.card.number))}</span>
                                        {o.methods.card.holder && <span className="block text-[12px] text-muted">به نام {o.methods.card.holder}</span>}
                                    </span>
                                    <button type="button" className="btn-ghost min-h-10" onClick={() => navigator.clipboard?.writeText(o.methods.card!.number).then(() => setCopied(true))}>
                                        <Copy size={16} />{copied ? 'کپی شد' : 'کپی'}
                                    </button>
                                </div>
                                <p className="text-[13px] text-muted">پس از واریز {toman(o.due)}، کد پیگیری را بنویسید. واحد مالی واریز را بررسی و نوبت را قطعی می‌کند.</p>
                                <Field label="کد پیگیری یا شماره مرجع" error={errors.tracking_code}>
                                    <input className="input ltr text-left" inputMode="numeric" value={toPersianDigits(card.tracking_code)} onChange={(e) => setCard({ ...card, tracking_code: toLatinDigits(e.target.value) })} />
                                </Field>
                                <Field label="چهار رقم آخر کارت شما (اختیاری)" error={errors.card_last4}>
                                    <input className="input ltr text-left" inputMode="numeric" maxLength={4} value={toPersianDigits(card.card_last4)} onChange={(e) => setCard({ ...card, card_last4: toLatinDigits(e.target.value).replace(/\D/g, '') })} />
                                </Field>
                                <Field label="تصویر رسید (اختیاری)">
                                    <input ref={file} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="input py-2" />
                                </Field>
                                {errors.payment && <p className="text-[13px] text-bad">{errors.payment}</p>}
                                <button type="button" className="btn-secondary min-h-11" disabled={sending || card.tracking_code.length < 4} onClick={sendCard}>
                                    {sending && <Loader2 size={16} className="animate-spin" />}ثبت اطلاعات واریز
                                </button>
                            </div>
                        </Card>
                    )}
                    {o.methods.cash && (
                        <Card title={<span className="flex items-center gap-2"><Cash size={16} />پرداخت در مطب</span>}>
                            <p className="text-[13px] text-muted">می‌توانید هزینه را تا پایان مهلت در پذیرش مطب پرداخت کنید؛ پذیرش پرداخت را ثبت و نوبت را قطعی می‌کند.</p>
                        </Card>
                    )}
                    {!o.methods.zarinpal && !o.methods.card && !o.methods.cash && <Card><p className="text-[13px] text-muted">برای پرداخت با پذیرش مطب تماس بگیرید.</p></Card>}
                </div>
            )}
        </PortalLayout>
    );
}
