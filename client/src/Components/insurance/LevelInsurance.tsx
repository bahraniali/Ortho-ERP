/**
 * «بیمه در صف قیمت» (decisions/0223, owner's ask 2026-11-03): under one price level of a treatment, each
 * insurer's tariff («پرداختی بیمه» and «سهم بیمار», in rials) and what happens when the level's price is above
 * that tariff. Rows save at once (not with the treatment's draft), like the insurers' coverage; a new row
 * starts from the insurer's defaults in Settings → «بیمه‌ها». The split a patient gets is the server's
 * (domain/payments/levelTariffs.ts); here only the tariff and the difference are shown. A tariff is per unit of the level
 * (decisions/0304): for «هر دندان» it is per tooth, and the patient's share is that tariff times their teeth.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import MoneyInput from '@/Components/MoneyInput';
import { Field, Modal } from '@/Components/ui';
import { money } from '@/lib/format';
import { Pencil, Plus, Trash2 } from '@/lib/icons';
import { OVER_TARIFF, OVER_TARIFF_OPTIONS, type OverTariff } from './tariff';
import { UNIT_LABELS, type PriceUnit } from '@/lib/priceUnits';

/** A stored tariff row. `level_key` is '' for a treatment without levels. */
export interface LevelTariff { id: number; insurer_id: number; level_key: string; insurer_pays: number; patient_share: number; over_tariff: OverTariff }

/** An active insurer with its defaults for a new row. */
export interface TariffInsurer { id: number; name: string; default_over_tariff: OverTariff; default_share_percent: number }

/** The patient's share a default percent of the tariff gives: share = pays × p / (100 − p). */
const shareFor = (pays: number, percent: number) => (percent > 0 && percent < 100 ? Math.round((pays * percent) / (100 - percent)) : 0);

/** The rows of one level and «+ بیمه». Inputs: the treatment, the level's key and price, all its rows and the insurers. */
export default function LevelInsurance({ serviceId, levelKey, price, unit, tariffs, insurers }: { serviceId: number; levelKey: string; price: number; unit?: PriceUnit; tariffs: LevelTariff[]; insurers: TariffInsurer[] }) {
    const per = unit && unit !== 'treatment' ? ` (${UNIT_LABELS[unit]})` : '';
    const [editing, setEditing] = useState<LevelTariff | 'new' | null>(null);
    const rows = tariffs.filter((t) => t.level_key === levelKey);
    const nameOf = (id: number) => insurers.find((i) => i.id === id)?.name ?? 'بیمهٔ خاموش';
    const free = insurers.filter((i) => !rows.some((r) => r.insurer_id === i.id));
    return (
        <div className="grid gap-2 sm:col-span-2">
            <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium">بیمه{per}</span>
                {free.length > 0 && <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => setEditing('new')}><Plus size={14} />بیمه</button>}
            </div>
            {rows.length === 0 && <p className="text-[12px] text-faint">{insurers.length ? 'تعرفهٔ بیمه‌ای برای این صف ثبت نشده؛ پوشش درصدی بیمه (اگر باشد) به کار می‌رود.' : 'بیمهٔ فعالی ثبت نشده؛ در «تنظیمات ← بیمه‌ها» اضافه کنید.'}</p>}
            {rows.length > 0 && (
                <ul className="grid gap-1 rounded-xl bg-canvas p-2 text-[13px]">
                    {rows.map((r) => {
                        const tariff = r.insurer_pays + r.patient_share;
                        return (
                            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="font-medium">{nameOf(r.insurer_id)}</span>
                                <span className="text-muted">پرداختی بیمه {money(r.insurer_pays)}</span>
                                <span className="text-muted">سهم بیمار {money(r.patient_share)}</span>
                                {price > tariff && <span className="text-muted">بالاتر از تعرفه {money(price - tariff)}: {OVER_TARIFF[r.over_tariff]}</span>}
                                <span className="ms-auto flex gap-1">
                                    <button type="button" className="btn-ghost min-h-8 px-2" aria-label={`ویرایش ${nameOf(r.insurer_id)}`} onClick={() => setEditing(r)}><Pencil size={14} /></button>
                                    <button type="button" className="btn-ghost min-h-8 px-2 text-bad" aria-label={`حذف ${nameOf(r.insurer_id)}`} onClick={() => router.delete(route('services.tariffs.destroy', [serviceId, r.id]), { preserveScroll: true, preserveState: true })}><Trash2 size={14} /></button>
                                </span>
                            </li>
                        );
                    })}
                </ul>
            )}
            {editing && <TariffEditor serviceId={serviceId} levelKey={levelKey} price={price} row={editing === 'new' ? null : editing} insurers={editing === 'new' ? free : insurers} onClose={() => setEditing(null)} />}
        </div>
    );
}

function TariffEditor({ serviceId, levelKey, price, row, insurers, onClose }: { serviceId: number; levelKey: string; price: number; row: LevelTariff | null; insurers: TariffInsurer[]; onClose: () => void }) {
    const first = insurers[0];
    const form = useForm({
        insurer_id: row?.insurer_id ?? first?.id ?? 0,
        level_key: levelKey,
        insurer_pays: row?.insurer_pays ?? 0,
        patient_share: row?.patient_share ?? 0,
        over_tariff: row?.over_tariff ?? first?.default_over_tariff ?? ('patient_choice' as OverTariff),
    });
    // A new row's share follows the insurer's default percent until someone types a share.
    const [shareTouched, setShareTouched] = useState(!!row);
    const d = form.data;
    const insurer = insurers.find((i) => i.id === d.insurer_id);
    const pickInsurer = (id: number) => {
        const i = insurers.find((x) => x.id === id);
        form.setData({ ...d, insurer_id: id, over_tariff: row ? d.over_tariff : i?.default_over_tariff ?? d.over_tariff, patient_share: shareTouched ? d.patient_share : shareFor(d.insurer_pays, i?.default_share_percent ?? 0) });
    };
    const setPays = (v: number) => form.setData({ ...d, insurer_pays: v, patient_share: shareTouched ? d.patient_share : shareFor(v, insurer?.default_share_percent ?? 0) });
    const tariff = d.insurer_pays + d.patient_share;
    const save = () => form.put(route('services.tariffs.save', serviceId), { preserveScroll: true, preserveState: true, onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title={row ? 'ویرایش تعرفهٔ بیمه' : 'بیمه برای این صف قیمت'}>
            <div className="grid gap-3">
                <Field label="بیمه" error={form.errors.insurer_id}>
                    <select className="input" value={d.insurer_id} disabled={!!row} onChange={(e) => pickInsurer(Number(e.target.value))}>
                        {insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="پرداختی بیمه" error={form.errors.insurer_pays}><MoneyInput value={d.insurer_pays} onChange={setPays} /></Field>
                    <Field label="سهم بیمار" error={form.errors.patient_share} hint={!shareTouched && insurer?.default_share_percent ? `از پیش‌فرض بیمه: ${insurer.default_share_percent}٪ تعرفه` : undefined}>
                        <MoneyInput value={d.patient_share} onChange={(v) => { setShareTouched(true); form.setData('patient_share', v); }} />
                    </Field>
                </div>
                <p className="text-[13px] text-muted">تعرفهٔ بیمه {money(tariff)}{price > 0 ? ` · قیمت این صف ${money(price)}${price > tariff && tariff > 0 ? ` · ${money(price - tariff)} بالاتر از تعرفه` : ''}` : ''}</p>
                <Field label="اگر تعرفهٔ درمان بالاتر از تعرفهٔ بیمه بود" error={form.errors.over_tariff}>
                    <select className="input" value={d.over_tariff} onChange={(e) => form.setData('over_tariff', e.target.value as OverTariff)}>
                        {OVER_TARIFF_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !d.insurer_id} onClick={save}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
