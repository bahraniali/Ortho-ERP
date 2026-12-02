/**
 * «شروع درمان» (decisions/0299, phase 5 of the treatment overhaul; the dialog of decisions/0133, 0186, 0295 moved out of
 * the patient page so the consultation's page opens the same one): the treatment picked by search and group instead of
 * a long column of cards, its doctor (required, only those allowed for it), its start questions with what each answer
 * changes («۴۵ میلیون، پلاک هاولی») and which answers are still the default, the price line, insurance, the instalments,
 * the full file for a consultee, and «فعال کردن اپ و نمایش QR» for a treatment connected to the patient app. «شروع»
 * sits in a bar fixed at the bottom; a refused start scrolls to its first error. The server opens the new treatment
 * with its «قدم بعدی».
 * Loaded lazily from Components/rare (the `setup` file): it opens a few times a day, never with the first page.
 * Never: start a consultation (that is «مشاوره», decisions/0299) or price anything itself (the server does).
 */
import { useForm } from '@inertiajs/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import ServiceForm, { formDefaults, type ServiceField } from '@/Components/ServiceForm';
import PlanTerms, { type Terms } from '@/Components/PlanTerms';
import StartCover, { patientPart, type InsuranceChoice, type StartCoverData } from '@/Components/insurance/StartCover';
import type { KindGroup } from '@/Components/PatientDocuments';
import type { Offer, OfferService, ServerTerms } from '@/Components/rare/OffersCard';
import { Badge, ChoiceCards, Field, Modal } from '@/Components/ui';
import { todayIso } from '@/lib/jalali';
import { faDate, faNum, money, moneyUnit, toLatinDigits } from '@/lib/format';
import { AlertTriangle, Play, QrCode, Search } from '@/lib/icons';
import { parseTeeth, quantityOf, quantityText } from '@/lib/priceUnits';
import type { DocumentRow } from '@/types';

/** A treatment the desk can start, as `startChoices` sends it (domain/treatments/guidedStart.ts). */
export interface StartableService extends OfferService {
    summary: string | null;
    makes_patient: boolean;
    bundle_kind: 'periodic' | 'general';
    team: Array<{ code: string; label: string; specialty: string | null }>;
    terms: ServerTerms;
    fields: ServiceField[];
    documents: Array<{ kind: string; required: boolean }>;
    plan: Array<{ label: string; amount: number; after_days: number }>;
    /** The doctors allowed to do it (decisions/0299). */
    doctors: number[];
    /** Its group in the picker: its category, else its branch. */
    group: string;
    /** The patient-app type it is connected to (decisions/0289); null when not. */
    app_type: string | null;
    lab_works: Array<{ name: string; answers: Record<string, string> }>;
}

/** What a consultee's light record lacks for a full file (decisions/0135), asked once at the start. */
export interface FileGaps { nationalCode: boolean; medical: boolean; guardian: boolean }

/** The plan form's starting point from the terms the server sends (the level's or the service's plan). */
const termsFrom = (t: ServerTerms): Terms => ({ ...t, installment_amount: 0, percent: 10, first_due_on: todayIso() });

/** «۴۵ میلیون» for a price beside an answer: short, in the clinic's unit. */
function shortMoney(rial: number): string {
    const n = moneyUnit() === 'rial' ? rial : rial / 10;
    const unit = moneyUnit() === 'rial' ? 'ریال' : 'تومان';
    if (n >= 1_000_000) return `${faNum(Math.round((n / 1_000_000) * 10) / 10)} میلیون ${unit}`;
    return money(rial);
}

/**
 * What each start-question option changes, by field then option (decisions/0299): the price of the level it picks and
 * the lab works it picks. A level counts for an option when its answers name it and agree with the other answers given.
 */
function optionEffects(service: StartableService | undefined, answers: Record<string, unknown>): Record<string, Record<string, string>> {
    if (!service) return {};
    const out: Record<string, Record<string, string>> = {};
    for (const f of service.fields) {
        for (const o of f.options ?? []) {
            const levels = service.pricing.levels.filter((l) => l.answers?.[f.key] === o.value);
            const level = levels.find((l) => Object.entries(l.answers ?? {}).every(([k, v]) => k === f.key || String(answers[k] ?? '') === v)) ?? (levels.length === 1 ? levels[0] : undefined);
            const labs = service.lab_works.filter((w) => w.answers[f.key] === o.value).map((w) => w.name);
            const words = [...(level ? [shortMoney(level.amount)] : []), ...labs];
            if (words.length) (out[f.key] ??= {})[o.value] = words.join('، ');
        }
    }
    return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StartForm = { service_id: number | null; clinician_id: number | null; offer_id: number | null; form: Record<string, any>; record_plan: boolean; plan: Terms | null; national_code: string; team: Record<string, number | null>; insurance: InsuranceChoice | null; insurer_id: number | null; request_key: string; zero_price_ok: boolean; app: boolean };

export default function StartTreatment({ preset, onClose, patientId, services: all, offers, clinicians, fileGaps, documents, kinds, openBundle, appOffer }: {
    preset: { serviceId: number | null; offerId: number | null } | null;
    onClose: () => void;
    patientId: number;
    services: StartableService[];
    offers: Offer[];
    clinicians: Array<{ id: number; name: string }>;
    /** Null for a patient; for a consultee, what the full file still lacks (decisions/0135). */
    fileGaps: FileGaps | null;
    documents: DocumentRow[];
    kinds: KindGroup[];
    /** The title of the patient's open general bundle, where a short treatment goes (decisions/0199); null when none. */
    openBundle: string | null;
    /** The clinic has the patient app and this patient is not in it yet: offer it for a treatment connected to it. */
    appOffer: boolean;
}) {
    // A consultation opens with «مشاوره», not here (decisions/0299).
    const services = useMemo(() => all.filter((s) => s.makes_patient), [all]);
    const form = useForm<StartForm>({ service_id: null, clinician_id: null, offer_id: null, form: {}, record_plan: true, plan: null, national_code: '', team: {}, insurance: null, insurer_id: null, request_key: crypto.randomUUID(), zero_price_ok: false, app: true });
    const [cover, setCover] = useState<StartCoverData | null>(null);
    /** Start questions the desk answered by hand; the rest still hold their default and say so. */
    const [touched, setTouched] = useState<Set<string>>(new Set());
    const service = services.find((s) => s.id === form.data.service_id);
    const doctors = service ? clinicians.filter((c) => service.doctors.includes(c.id)) : clinicians;
    const startable = offers.filter((o) => o.status === 'open' && o.service.id === form.data.service_id && o.options.some((x) => x.chosen));
    const offer = startable.find((o) => o.id === form.data.offer_id);
    const priced = offer?.options.find((x) => x.chosen);
    // An offer's level answers its form questions, and without one the form's answers pick the level (decisions/0186).
    const levels = service?.pricing.levels ?? [];
    const answered = levels.find((l) => l.key === offer?.level)?.answers ?? {};
    const matched = levels.find((l) => Object.keys(l.answers ?? {}).length > 0 && Object.entries(l.answers ?? {}).every(([k, v]) => String(form.data.form[k] ?? '') === v));
    // A per-tooth price counts the teeth typed (decisions/0304); the server prices again with the same rule.
    const pricedLevel = matched ?? levels.find((l) => l.key === service?.pricing.default_level) ?? levels[0];
    const unit = levels.length ? pricedLevel?.unit : service?.pricing.unit;
    const quantity = priced ? offer?.quantity ?? 1 : quantityOf(unit, parseTeeth(String(form.data.form.teeth ?? '')));
    const unitPrice = matched?.amount ?? service?.price ?? 0;
    const total = priced ? priced.quote.total : unitPrice * quantity;
    const level = priced?.level ?? offer?.level ?? matched?.key ?? service?.pricing.default_level ?? null;
    // The installments are the patient's own part: the insurer's is a claim (decisions/0213, 0224).
    const ownTotal = patientPart(total, cover, form.data.insurance);
    const askedFields = service?.fields.filter((f) => !(f.key in answered)) ?? [];
    const defaulted = askedFields.filter((f) => f.default !== undefined && f.default !== '' && !touched.has(f.key) && String(form.data.form[f.key] ?? '') === String(f.default)).map((f) => f.key);
    const effects = useMemo(() => optionEffects(service, form.data.form), [service, form.data.form]);
    const planErrors = Object.fromEntries(Object.entries(form.errors).filter(([k]) => k.startsWith('plan.')).map(([k, m]) => [k.slice(5), m]));
    const pick = (id: number | null, offerId: number | null = null) => {
        const s = services.find((x) => x.id === id);
        const allowed = s ? clinicians.filter((c) => s.doctors.includes(c.id)) : [];
        setTouched(new Set());
        form.setData((d) => ({ ...d, service_id: id, offer_id: offerId, form: formDefaults(s?.fields ?? []), team: {}, insurance: null, insurer_id: null, zero_price_ok: false, clinician_id: allowed.length === 1 ? allowed[0].id : allowed.some((c) => c.id === d.clinician_id) ? d.clinician_id : null }));
    };
    useEffect(() => {
        if (preset?.serviceId) pick(preset.serviceId, preset.offerId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [preset?.serviceId, preset?.offerId]);
    // A new service, offer or level brings its own plan; what the desk typed for the old one does not carry over.
    // The level the answers pick has its own terms, not the default level's (decisions/0295).
    const levelRow = levels.find((l) => l.key === level);
    const sourceTerms = priced?.terms ?? levelRow?.terms ?? service?.terms;
    useEffect(() => {
        form.setData('plan', sourceTerms ? termsFrom(sourceTerms) : null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [form.data.service_id, form.data.offer_id, level]);
    const zeroPrice = !!service && total === 0;
    const withApp = appOffer && !!service?.app_type;
    form.transform((d) => ({ ...d, plan: d.record_plan && ownTotal > 0 ? d.plan : null, national_code: d.national_code ? toLatinDigits(d.national_code) : null, app: withApp && d.app }));
    const fullFile = fileGaps && service ? fileGaps : null;
    const body = useRef<HTMLDivElement>(null);
    const errorCount = Object.keys(form.errors).length;
    const submit = () =>
        form.post(route('treatments.store', patientId), {
            onSuccess: onClose,
            // A refused start shows its first error, wherever it is in the long form (decisions/0299).
            onError: () => requestAnimationFrame(() => body.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' })),
        });
    return (
        <Modal open onClose={onClose} title="شروع درمان" wide>
            <div ref={body} className="grid gap-5">
                {service ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-100 bg-brand-50/40 px-4 py-3">
                        <span><span className="text-[12px] text-muted">درمان</span><span className="block font-semibold">{service.name}</span></span>
                        <button type="button" className="btn-ghost min-h-10 text-[13px]" onClick={() => pick(null)}>تغییر درمان</button>
                    </div>
                ) : (
                    <ServicePicker services={services} error={form.errors.service_id} onPick={(id) => pick(id)} />
                )}
                {service && (
                    <>
                        <p className="rounded-xl bg-canvas px-3 py-2 text-[13px] text-muted" role="note">
                            {service.bundle_kind === 'periodic' ? 'دورهٔ ارتودنسی تازه‌ای باز می‌شود.' : openBundle ? `به دورهٔ باز «${openBundle}» افزوده می‌شود.` : 'دورهٔ درمان تازه‌ای باز می‌شود.'}
                        </p>
                        {clinicians.length > 0 && (
                            <Field label={<>{service.team.length ? `پزشک (${service.team[0].label})` : 'پزشک'}<span className="text-bad"> *</span></>} error={form.errors.clinician_id}
                                hint={doctors.length < clinicians.length ? 'فقط پزشکانی که ویزیت‌های این درمان را انجام می‌دهند.' : undefined}>
                                <select className="input" aria-label="پزشک" value={form.data.clinician_id ?? ''} onChange={(e) => form.setData('clinician_id', e.target.value ? Number(e.target.value) : null)}>
                                    <option value="">انتخاب کنید</option>
                                    {doctors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </select>
                            </Field>
                        )}
                        {/* «تیم درمان» (decisions/0202): a person for each further role; the first role is the doctor above. */}
                        {service.team.length > 1 && (
                            <div className="grid gap-3 sm:grid-cols-2">
                                {service.team.slice(1).map((r) => (
                                    <Field key={r.code} label={r.label} hint="خالی بماند تا بعد تعیین شود" error={(form.errors as Record<string, string>)[`team.${r.code}`]}>
                                        <select className="input" value={form.data.team[r.code] ?? ''} onChange={(e) => form.setData('team', { ...form.data.team, [r.code]: e.target.value ? Number(e.target.value) : null })}>
                                            <option value="">تعیین نشده</option>
                                            {clinicians.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                        </select>
                                    </Field>
                                ))}
                            </div>
                        )}
                        {askedFields.length > 0 && (
                            <ServiceForm fields={askedFields} value={form.data.form} errors={form.errors as Record<string, string>} effects={effects} defaulted={defaulted}
                                onChange={(v) => { setTouched(new Set([...touched, ...Object.keys(v).filter((k) => v[k] !== form.data.form[k])])); form.setData('form', v); }} />
                        )}
                        {startable.length > 0 && (
                            <Field label="قیمت از پیشنهاد" error={form.errors.offer_id} hint="درمانی که از پیشنهاد شروع شود همان قیمت و تخفیف را نگه می‌دارد.">
                                <ChoiceCards allowEmpty value={form.data.offer_id} onChange={(v) => form.setData('offer_id', v)} columns={2}
                                    options={startable.map((o) => { const x = o.options.find((c) => c.chosen)!; return { value: o.id, label: `${x.label}، ${money(x.quote.total)}`, hint: `معتبر تا ${faDate(o.valid_until)}` }; })} />
                            </Field>
                        )}
                        <PriceLine level={priced?.label ?? levelRow?.label ?? null} units={priced ? '' : quantityText(unit, quantity, unitPrice)} amount={total} zero={zeroPrice} confirmed={form.data.zero_price_ok} onConfirm={(v) => form.setData('zero_price_ok', v)} error={(form.errors as Record<string, string>).zero_price_ok} defaulted={!priced && defaulted.some((k) => levels.some((l) => k in (l.answers ?? {})))} />
                        {total > 0 && <StartCover patientId={patientId} serviceId={service.id} level={level} price={total} quantity={quantity} value={form.data.insurance} onChange={(v) => form.setData('insurance', v)} insurerId={form.data.insurer_id} onInsurer={(id) => form.setData((d) => ({ ...d, insurer_id: id, insurance: null }))} onCover={setCover} error={(form.errors as Record<string, string>).insurance} />}
                        {ownTotal > 0 && form.data.plan && (
                            <section className="grid gap-4 rounded-xl border border-line p-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="font-semibold">اقساط</h3>
                                    <span className="text-[13px]">{ownTotal < total ? 'سهم بیمار' : 'مبلغ درمان'}: <span className="font-semibold">{money(ownTotal)}</span></span>
                                </div>
                                <ChoiceCards size="sm" columns={2} value={form.data.record_plan ? 1 : 0} onChange={(v) => form.setData('record_plan', v === 1)}
                                    options={[{ value: 1, label: 'ثبت اقساط با شروع درمان', hint: 'بدهی و قسط‌ها همین حالا در «مالی» ثبت می‌شود.' }, { value: 0, label: 'بعداً در «مالی»' }]} />
                                {form.data.record_plan && <PlanTerms total={ownTotal} value={form.data.plan} onChange={(v) => form.setData('plan', v)} errors={planErrors} />}
                            </section>
                        )}
                        {fullFile && <FullFile patientId={patientId} gaps={fullFile} required={service.documents.filter((d) => d.required).map((d) => d.kind)} documents={documents} kinds={kinds} nationalCode={form.data.national_code} onNationalCode={(v) => form.setData('national_code', v)} error={form.errors.national_code} />}
                        {!fullFile && service.documents.some((d) => d.required) && <p className="text-[12px] text-faint">مدارک لازم این درمان در مراحل آن بررسی می‌شوند.</p>}
                        {withApp && (
                            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-line px-4 py-3 text-[13px]">
                                <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={form.data.app} onChange={(e) => form.setData('app', e.target.checked)} />
                                <QrCode size={18} className="shrink-0 text-faint" />
                                <span className="min-w-0 flex-1"><span className="font-medium">فعال کردن اپ و نمایش QR</span><span className="block text-[12px] text-muted">این درمان به اپلیکیشن بیمار وصل است؛ با شروع، دسترسی بیمار ساخته می‌شود و QR اتصال در «اپلیکیشن و دستورها» آماده است.</span></span>
                            </label>
                        )}
                    </>
                )}
                <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap items-center justify-end gap-2 rounded-b-2xl border-t border-line bg-surface px-5 py-3">
                    {errorCount > 0 && <span className="me-auto text-[13px] text-bad" role="status">{faNum(errorCount)} مورد را درست کنید.</span>}
                    {service && total > 0 && errorCount === 0 && <span className="me-auto text-[13px] text-muted">{money(total)}</span>}
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={!service || form.processing || (zeroPrice && !form.data.zero_price_ok)} onClick={submit}><Play size={16} />شروع</button>
                </div>
            </div>
        </Modal>
    );
}

/**
 * The treatment, found by typing part of its name or by its group (decisions/0299): seventeen cards in one column was
 * the review's «یک ستون بلند». Each line names the treatment and its short description.
 */
function ServicePicker({ services, error, onPick }: { services: StartableService[]; error?: string; onPick: (id: number) => void }) {
    const [q, setQ] = useState('');
    const groups = [...new Set(services.map((s) => s.group))];
    const [group, setGroup] = useState<string | null>(null);
    const words = q.trim();
    const shown = services.filter((s) => (!group || s.group === group) && (!words || s.name.includes(words) || (s.summary ?? '').includes(words)));
    return (
        <Field label="درمان" error={error}>
            <div className="grid gap-3">
                <label className="relative block">
                    <Search size={18} className="pointer-events-none absolute inset-y-0 start-3 my-auto text-faint" />
                    <input className="input ps-10" type="search" aria-label="جستجوی درمان" placeholder="نام درمان را بنویسید" value={q} onChange={(e) => setQ(e.target.value)} />
                </label>
                {groups.length > 1 && (
                    <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label="گروه درمان">
                        {[null, ...groups].map((g) => (
                            <button key={g ?? 'all'} type="button" role="radio" aria-checked={group === g} onClick={() => setGroup(g)}
                                className={`min-h-9 shrink-0 rounded-full border px-3 text-[13px] ${group === g ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-line bg-surface text-muted'}`}>{g ?? 'همه'}</button>
                        ))}
                    </div>
                )}
                <ul className="grid max-h-80 gap-1.5 overflow-y-auto sm:grid-cols-2" role="listbox" aria-label="درمان‌ها">
                    {shown.map((s) => (
                        <li key={s.id}>
                            <button type="button" role="option" aria-selected={false} className="press w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-right text-[13px] hover:border-brand-500" onClick={() => onPick(s.id)}>
                                <span className="block font-medium">{s.name}</span>
                                {s.summary && <span className="mt-0.5 block text-[12px] text-faint">{s.summary}</span>}
                            </button>
                        </li>
                    ))}
                    {shown.length === 0 && <li className="py-3 text-center text-[13px] text-muted">درمانی با این نام نیست.</li>}
                </ul>
            </div>
        </Field>
    );
}

/**
 * The treatment's price as it will start (decisions/0295): the level the answers or the offer pick and its amount,
 * always shown, so the desk never starts a treatment at an amount it did not see. At 0 rials a clear warning and
 * «شروع با مبلغ صفر», which the start needs. `defaulted`: the level comes from an answer nobody changed yet.
 */
function PriceLine({ level, units, amount, zero, confirmed, onConfirm, error, defaulted }: { level: string | null; units: string; amount: number; zero: boolean; confirmed: boolean; onConfirm: (v: boolean) => void; error?: string; defaulted: boolean }) {
    return (
        <section className={`grid gap-2 rounded-xl border p-4 ${zero ? 'border-sun-ink/25 bg-sun' : 'border-line'}`} aria-label="مبلغ درمان">
            <p className="flex flex-wrap items-center justify-between gap-2 text-[14px]">
                <span className="text-muted">{level ? <>سطح: <span className="font-medium text-ink">{level}</span>{defaulted && <> <Badge tone="warn">از پاسخ پیش‌فرض</Badge></>}</> : 'مبلغ درمان'}</span>
                <span className="font-semibold">{units && <span className="font-normal text-muted">{units} = </span>}{amount > 0 ? money(amount) : 'بدون قیمت (۰ ریال)'}</span>
            </p>
            {zero && (
                <>
                    <p className="flex items-start gap-2 text-[13px] text-warn" role="alert"><AlertTriangle size={16} className="mt-0.5 shrink-0" />این درمان قیمت ندارد و با صفر ریال شروع می‌شود؛ بدهی و قسطی برای بیمار ثبت نمی‌شود. اگر درست نیست، اول در صفحهٔ درمان قیمت بگذارید.</p>
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[13px] font-medium">
                        <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} />
                        شروع با مبلغ صفر
                    </label>
                </>
            )}
            {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
        </section>
    );
}

/**
 * «تشکیل پرونده کامل»: the consultee becomes a patient with this start, so the desk sees at once what
 * the full file lacks. Only the national code is typed here; the rest is a reminder, never a block,
 * because the completion list («تکمیل پرونده») keeps asking for it (decisions/0135). A minor without a guardian
 * links to the record's edit page, where the guardian is added (decisions/0299).
 */
function FullFile({ patientId, gaps, required, documents, kinds, nationalCode, onNationalCode, error }: { patientId: number; gaps: FileGaps; required: string[]; documents: DocumentRow[]; kinds: KindGroup[]; nationalCode: string; onNationalCode: (v: string) => void; error?: string }) {
    const label = (code: string) => kinds.flatMap((g) => g.kinds).find((k) => k.code === code)?.label ?? code;
    const missingDocs = required.filter((k) => !documents.some((d) => d.kind === k));
    const reminders = [...(gaps.medical ? ['تاریخچهٔ پزشکی کامل نیست'] : []), ...(missingDocs.length ? [`مدارک نیامده: ${missingDocs.map(label).join('، ')}`] : [])];
    return (
        <section className="grid gap-3 rounded-xl border border-brand-100 bg-brand-50/40 p-4">
            <div>
                <h3 className="font-semibold">تشکیل پرونده کامل</h3>
                <p className="text-[12px] text-muted">با این درمان، مراجعه‌کننده بیمار مطب می‌شود و شمارهٔ پرونده می‌گیرد.</p>
            </div>
            {gaps.nationalCode && (
                <Field label="کد ملی" error={error} hint="برای قرارداد و رسید لازم است؛ اگر الان در دسترس نیست، بعداً در «تکمیل پرونده» خواسته می‌شود.">
                    <input className="input ltr" inputMode="numeric" maxLength={10} value={nationalCode} onChange={(e) => onNationalCode(toLatinDigits(e.target.value))} />
                </Field>
            )}
            {gaps.guardian && (
                <p className="flex flex-wrap items-start gap-2 text-[13px] text-warn"><AlertTriangle size={16} className="mt-0.5 shrink-0" />بیمار زیر ۱۸ سال است و ولی ثبت نشده؛ کد امضای قرارداد فقط برای ولی می‌رود.
                    <a href={route('patients.edit', patientId)} className="font-medium text-brand-700 underline">افزودن ولی</a></p>
            )}
            {reminders.length > 0 ? (
                <ul className="grid gap-1 text-[13px] text-warn">{reminders.map((t) => <li key={t} className="flex items-start gap-2"><AlertTriangle size={16} className="mt-0.5 shrink-0" />{t}</li>)}</ul>
            ) : (
                !gaps.nationalCode && !gaps.guardian && <p className="text-[13px] text-ok">پرونده کامل است.</p>
            )}
        </section>
    );
}
