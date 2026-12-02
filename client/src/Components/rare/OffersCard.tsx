/**
 * «پیشنهادهای پیشین» on the record's page (pricing stage 2, decisions/0132; merged into «پروندهٔ درمان»,
 * decisions/0307): the offers given before the merge, with their status, read-only but for what an open one still
 * allows until it expires: withdrawing it, approving its discount, and «شروع درمان» from it so the treatment keeps its
 * prices. New proposals are rows of the treatment file (its extras, offered levels and discount), so the card's
 * action opens the file. What the clinic keeps comes zeroed for those who may not see it, and is not shown.
 */
import { Link, router } from '@inertiajs/react';
import { Card, StatusDot } from '@/Components/ui';
import { faDate, faNum, money } from '@/lib/format';
import type { PriceUnit } from '@/lib/priceUnits';
import { Check, ListCheck, Play, Undo } from '@/lib/icons';

/** A service's catalogue as the offer form picks from it (domain/services/store.ts startableServices). */
export interface OfferService {
    id: number;
    name: string;
    price: number;
    /** Each level's `terms`: its own installment plan, else the service's (decisions/0295). */
    /** `unit`: what each price is per (decisions/0304); none: «کل درمان». */
    pricing: { unit?: PriceUnit; levels: Array<{ key: string; label: string; amount: number; unit?: PriceUnit; included: Record<string, number>; answers?: Record<string, string>; terms?: ServerTerms }>; extras: Array<{ key: string; label: string; amount: number }>; default_level: string | null };
}

interface Quote { lines: Array<{ kind: string; key: string; label: string; qty: number; included: number; amount: number }>; subtotal: number; discount: number; total: number; discount_percent: number; doctor_share: number; materials: number; profit_before_discount: number; profit: number }
/** A level's or a service's installment plan as the server turns it into the plan form's terms (pricing.ts planTerms). */
export interface ServerTerms { down_percent: number | null; down_payment: number; split: 'count'; count: number; every_months: number }
/** The patient's insurer's part of an option if it started today (decisions/0213); frozen only at «شروع درمان». */
interface Cover { insurer: string; split: { insurer: number; franchise: number; remainder: number; waived: number } }
interface Option { level: string | null; label: string; patient_label: string; chosen: boolean; quote: Quote; plan: Array<{ label: string; amount: number; after_days: number }>; terms: ServerTerms; cover?: Cover | null }

/** An offer as the record shows it (domain/services/offers.ts OfferView). */
export interface Offer {
    id: number;
    service: { id: number; name: string };
    status: 'open' | 'awaiting_approval' | 'accepted' | 'withdrawn' | 'expired';
    status_label: string;
    valid_until: string;
    level: string | null;
    discount: number;
    discount_reason: string | null;
    created_by: string | null;
    approved_by: string | null;
    /** When the patient chose the level and plan in the app (decisions/0188). */
    chosen_in_app_at: string | null;
    /** Offers made together share it (decisions/0190); the record shows their total once. */
    group_id: number | null;
    teeth: string | null;
    /** Units of a per-tooth or per-arch price (decisions/0304). */
    quantity?: number;
    options: Option[];
}

const TONE: Record<Offer['status'], 'brand' | 'warn' | 'ok' | 'idle'> = { open: 'brand', awaiting_approval: 'warn', accepted: 'ok', withdrawn: 'idle', expired: 'idle' };

export default function OffersCard({ patientId, offers, canOffer, canStart, onStart }: { patientId: number; offers: Offer[]; canOffer: boolean; canStart: boolean; onStart: (serviceId: number, offerId: number) => void }) {
    // Nothing to show once no offer from before the merge is left (decisions/0307): proposals live in the file.
    if (!offers.length) return null;
    const post = (name: string, id: number) => router.post(route(name, id), {}, { preserveScroll: true });
    return (
        <Card title="پیشنهادهای پیشین" padded={false} actions={canOffer && <Link href={route('plans.show', patientId)} className="btn-ghost text-[13px]"><ListCheck size={16} />پیشنهاد در پروندهٔ درمان</Link>}>
            <ul className="divide-y divide-line">
                {offers.map((o) => {
                    const group = o.group_id === o.id ? offers.filter((x) => x.group_id === o.id) : [];
                    const chosen = o.options.find((x) => x.chosen);
                    const live = o.status === 'open' || o.status === 'awaiting_approval';
                    return (
                        <li key={o.id} className="grid gap-2 px-4 py-3 text-[13px]">
                            {group.length > 1 && <GroupTotal offers={group} />}
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium">{o.service.name}{o.teeth && <span className="font-normal text-muted"> · دندان {o.teeth}</span>}</span>
                                <StatusDot tone={TONE[o.status]}>{o.status_label}</StatusDot>
                                <span className="ms-auto text-[12px] text-faint">{live ? `معتبر تا ${faDate(o.valid_until)}` : faDate(o.valid_until)}</span>
                            </div>
                            <ul className="grid gap-1">
                                {o.options.map((x) => (
                                    <li key={String(x.level)} className={`rounded-xl px-2 py-1 ${x.chosen ? 'bg-brand-50 font-medium text-brand-700' : 'text-muted'}`}>
                                        <span className="flex items-center justify-between gap-2"><span>{x.label}{x.chosen && ' (انتخاب)'}</span><span>{money(x.quote.total)}</span></span>
                                        {x.cover && <span className="block text-[12px] font-normal text-muted">{x.cover.insurer}: {money(x.cover.split.insurer)} · سهم بیمار {money(x.cover.split.franchise + x.cover.split.remainder)}{x.cover.split.waived ? ` · تخفیف تعرفه ${money(x.cover.split.waived)}` : ''}</span>}
                                    </li>
                                ))}
                            </ul>
                            {o.discount > 0 && <p className="text-[12px] text-muted">تخفیف {money(o.discount)} ({faNum(chosen?.quote.discount_percent ?? 0)}٪): {o.discount_reason}{o.approved_by && ` · تأیید ${o.approved_by}`}</p>}
                            {!chosen && live && <p className="text-[12px] text-faint">بیمار هنوز سطح را انتخاب نکرده است.</p>}
                            {o.chosen_in_app_at && <p className="text-[12px] text-brand-700">بیمار در اپلیکیشن انتخاب کرد · {faDate(o.chosen_in_app_at)}</p>}
                            {live && (
                                <div className="flex flex-wrap justify-end gap-2">
                                    {canOffer && <button type="button" className="btn-ghost text-[13px]" onClick={() => post('offers.withdraw', o.id)}><Undo size={16} />پس گرفتن</button>}
                                    {canOffer && o.status === 'awaiting_approval' && <button type="button" className="btn-secondary text-[13px]" onClick={() => post('offers.approve', o.id)}><Check size={16} />تأیید تخفیف</button>}
                                    {canStart && o.status === 'open' && chosen && <button type="button" className="btn-primary text-[13px]" onClick={() => onStart(o.service.id, o.id)}><Play size={16} />شروع درمان</button>}
                                </div>
                            )}
                        </li>
                    );
                })}
            </ul>
        </Card>
    );
}

/** «پیشنهاد چندخدمتی» (decisions/0190): the offers made together, and their total as each is chosen so far. */
function GroupTotal({ offers }: { offers: Offer[] }) {
    const chosen = offers.map((o) => o.options.find((x) => x.chosen) ?? (o.options.length === 1 ? o.options[0] : undefined));
    const known = chosen.every(Boolean);
    const total = chosen.reduce((n, x) => n + (x?.quote.total ?? 0), 0);
    return <p className="rounded-xl bg-canvas px-2 py-1 text-[12px] text-muted">پیشنهاد چندخدمتی، {faNum(offers.length)} خدمت · جمع {known ? money(total) : 'پس از انتخاب سطح‌ها'}</p>;
}
