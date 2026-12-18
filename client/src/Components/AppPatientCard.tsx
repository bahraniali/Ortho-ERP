/**
 * The patient app card on a patient's record: whether the patient has the app, their plan and tier, attaching and
 * finishing, and the links to the app's inbox and packages.
 * The patient page draws it only while the clinic's app module is on.
 */
import { router, useForm, usePage } from '@inertiajs/react';
import { useCallback, useEffect, useState } from 'react';
import AppPatientPlan, { emptyPlan, inboxUrl, planFromLab, planPayload, TREATMENT_LABELS, type PlanData, type TreatmentType } from '@/Components/AppPatientPlan';
import { Badge, Card, Field, Modal } from '@/Components/ui';
import { ask } from '@/lib/confirm';
import { faDate, faDateTime, faNum, toPersianDigits } from '@/lib/format';
import { getJson, JsonError, postJson } from '@/lib/http';
import { Inbox, Loader2, QrCode, RefreshCw, Smartphone } from '@/lib/icons';
import type { SharedProps } from '@/types';

export interface AppPatientFields {
    id: number;
    mobile: string | null;
    app_account_id: number | null;
    /** Non-zero when this record shares its app account with another record here (decisions/0389). */
    app_link_conflict?: number;
    app_treatment_type: string | null;
    app_attached_at: string | null;
}

interface CardData {
    account_id: number;
    tier: 'full' | 'basic';
    treatment_type: string | null;
    plan: Record<string, unknown> | null;
    profile: { name?: string; last_seen_at?: string | null; wear_hours_7d?: number | null; last_photo_at?: string | null; unread_messages?: number; open_incidents?: number; finished_at?: string | null; invited?: boolean } | null;
    incidents?: Array<{ id: number; status: string }>;
}

export const TIER_LABEL = { full: 'کامل', basic: 'پایه' } as const;

/**
 * The «اپلیکیشن بیمار» card on the patient page: attach with a plan, or the live state and the actions on the link.
 * `defaultType`: the app type the patient's treatment is connected to (decisions/0289), preselected on attach.
 * `siblings`: this clinic's other records on the same mobile that already have the app, warned about before linking
 * (decisions/0389): each record gets its own account, so staff check the number is this patient's.
 */
export default function AppPatientCard({ patient, canManage, defaultType, siblings = [] }: { patient: AppPatientFields; canManage: boolean; defaultType?: string | null; siblings?: string[] }) {
    const { errors } = usePage<SharedProps>().props;
    const [attaching, setAttaching] = useState(false);
    const [editing, setEditing] = useState(false);
    const [pairing, setPairing] = useState(false);
    const attached = !!patient.app_account_id;
    const [data, setData] = useState<CardData | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    useEffect(() => {
        if (!attached) return;
        setData(null);
        setFailed(null);
        getJson<CardData>(route('app.patients.card', patient.id)).then(setData, (e) => setFailed(e instanceof JsonError ? e.message : 'خطا در دریافت اطلاعات اپلیکیشن'));
    }, [attached, patient.id, patient.app_treatment_type]);
    // A failed attach comes back with validation errors: reopen the dialog so they show.
    useEffect(() => {
        if (errors.capacity || errors.treatment_type || errors.aligner_total) setAttaching(!attached);
    }, [errors]);

    const title = <span className="flex items-center gap-2"><Smartphone size={16} />اپلیکیشن بیمار</span>;
    if (!attached) {
        return (
            <Card title={title}>
                <p className="text-[13px] text-muted">با فعال کردن اپلیکیشن، بیمار پیامک دعوت می‌گیرد و برنامه درمان، عکس‌ها و پیام‌هایش از اینجا دنبال می‌شود.</p>
                {!patient.mobile && <p className="mt-2 text-[12px] text-warn">برای فعال کردن اپلیکیشن، پرونده باید شماره موبایل داشته باشد.</p>}
                {siblings.length > 0 && <SiblingsWarning names={siblings} />}
                {canManage && <button type="button" className="btn-primary mt-3" disabled={!patient.mobile} onClick={() => setAttaching(true)}><Smartphone size={16} />فعال کردن اپلیکیشن</button>}
                <PlanDialog open={attaching} onClose={() => setAttaching(false)} patientId={patient.id} mode="attach" initial={emptyPlan((defaultType as TreatmentType | null) ?? undefined)} />
            </Card>
        );
    }
    const p = data?.profile ?? null;
    const finished = !!p?.finished_at;
    const incidents = p?.open_incidents ?? data?.incidents?.filter((i) => i.status === 'open').length ?? 0;
    return (
        <Card title={title} actions={data && <Badge tone={data.tier === 'full' ? 'brand' : 'gray'}>{TIER_LABEL[data.tier]}</Badge>}>
            {!data && !failed && <p className="flex items-center gap-2 text-[13px] text-muted"><Loader2 size={16} className="animate-spin" />در حال دریافت از اپلیکیشن…</p>}
            {failed && <p className="text-[13px] text-bad" role="alert">{failed}</p>}
            {data && (
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                    <div><dt className="text-faint">درمان</dt><dd className="font-medium">{TREATMENT_LABELS[(data.treatment_type ?? patient.app_treatment_type) as TreatmentType] ?? '—'}{finished && <span className="text-muted"> · پایان‌یافته</span>}</dd></div>
                    <div><dt className="text-faint">آخرین بازدید</dt><dd className="font-medium">{p?.last_seen_at ? faDateTime(p.last_seen_at) : p?.invited === false ? '—' : 'هنوز وارد نشده'}</dd></div>
                    <div><dt className="text-faint">ساعت استفاده (۷ روز)</dt><dd className="font-medium">{p?.wear_hours_7d === null || p?.wear_hours_7d === undefined ? '—' : `${faNum(Math.round(p.wear_hours_7d))} ساعت`}</dd></div>
                    <div><dt className="text-faint">آخرین عکس</dt><dd className="font-medium">{p?.last_photo_at ? faDate(p.last_photo_at) : '—'}</dd></div>
                    <div><dt className="text-faint">پیام خوانده‌نشده</dt><dd className="font-medium">{faNum(p?.unread_messages ?? 0)}</dd></div>
                    <div><dt className="text-faint">مشکل باز</dt><dd className={`font-medium ${incidents ? 'text-bad' : ''}`}>{faNum(incidents)}</dd></div>
                </dl>
            )}
            {!!patient.app_link_conflict && (
                <p className="mt-2 rounded-xl bg-peach px-3 py-2 text-[12px] text-peach-ink" role="alert">
                    این حساب اپ با پروندهٔ دیگری در همین مطب مشترک مانده است و تا درست نشود بیمار با آن وارد نمی‌شود. اتصال را قطع کنید و دوباره فعال کنید تا هر بیمار حساب خودش را بگیرد.
                </p>
            )}
            <p className="mt-2 text-[12px] text-faint">متصل از {faDate(patient.app_attached_at)}</p>
            <div className="mt-3 flex flex-wrap gap-2">
                <a href={inboxUrl(patient.app_account_id)} className="btn-secondary text-[13px]"><Inbox size={16} />پیام‌ها</a>
                {canManage && (
                    <>
                        <button type="button" className="btn-secondary text-[13px]" onClick={() => setPairing(true)}><QrCode size={16} />اتصال اپلیکیشن</button>
                        <button type="button" className="btn-secondary text-[13px]" disabled={!data} onClick={() => setEditing(true)}>ویرایش برنامه</button>
                        {!finished && (
                            <button type="button" className="btn-secondary text-[13px]" onClick={async () => (await ask('پایان درمان این بیمار در اپلیکیشن ثبت شود؟ اپلیکیشن او به حالت ریتینر می‌رود و ظرفیت پکیج آزاد می‌شود.', { ok: 'پایان درمان' })) && router.put(route('app.patients.finish', patient.id), {}, { preserveScroll: true })}>
                                پایان درمان
                            </button>
                        )}
                        <button type="button" className="btn-ghost text-[13px] text-bad" onClick={async () => (await ask('اتصال این بیمار به اپلیکیشن قطع شود؟ حساب او شخصی می‌شود و داده‌هایش می‌ماند.', { ok: 'قطع اتصال', danger: true })) && router.delete(route('app.patients.detach', patient.id), { preserveScroll: true })}>
                            قطع اتصال
                        </button>
                    </>
                )}
            </div>
            {pairing && <PairDialog patientId={patient.id} onClose={() => setPairing(false)} />}
            {data && <PlanDialog open={editing} onClose={() => setEditing(false)} patientId={patient.id} mode="plan" initial={planFromLab(data.plan, (data.treatment_type ?? patient.app_treatment_type) as TreatmentType | null)} />}
        </Card>
    );
}

/** «این شماره برای … هم اپ دارد»: the warning before linking a second record on one mobile (decisions/0389). */
function SiblingsWarning({ names }: { names: string[] }) {
    return (
        <p className="mt-2 rounded-xl bg-peach px-3 py-2 text-[12px] text-peach-ink" role="status">
            این شماره برای {names.join('، ')} هم اپ دارد. این بیمار حساب جدای خودش را می‌گیرد؛ مطمئن شوید شماره همین بیمار است.
        </p>
    );
}

function PlanDialog({ open, onClose, patientId, mode, initial }: { open: boolean; onClose: () => void; patientId: number; mode: 'attach' | 'plan'; initial: PlanData }) {
    const form = useForm<PlanData>(initial);
    const errors = form.errors as Record<string, string>;
    const submit = () => {
        const opts = { preserveScroll: true, onSuccess: () => { form.reset(); onClose(); } };
        form.transform(planPayload);
        if (mode === 'attach') form.post(route('app.patients.attach', patientId), opts);
        else form.put(route('app.patients.plan', patientId), opts);
    };
    return (
        <Modal open={open} onClose={onClose} title={mode === 'attach' ? 'فعال کردن اپلیکیشن بیمار' : 'ویرایش برنامه درمان'}>
            <div className="grid gap-4">
                {mode === 'attach' && <p className="text-[13px] text-muted">پیامک دعوت به شماره موبایل بیمار می‌رود. اگر از قبل حساب شخصی داشته باشد، همان حساب به این مطب وصل می‌شود.</p>}
                <AppPatientPlan value={form.data} onChange={(v) => form.setData(v)} errors={errors} />
                {errors.mobile && <Field error={errors.mobile}><span /></Field>}
                <div className="flex justify-end gap-2 border-t border-line pt-4">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={submit}>{form.processing && <Loader2 size={16} className="animate-spin" />}{mode === 'attach' ? 'فعال کردن و ارسال دعوت' : 'ذخیره برنامه'}</button>
                </div>
            </div>
        </Modal>
    );
}

/** A pairing code from the lab (POST app.patients.pair_code): eight digits, its end, and a QR code of the app link. */
interface PairCode { code: string; expires_at: string; link: string; qr: string }

const secondsLeft = (until: string) => Math.max(0, Math.round((new Date(until).getTime() - Date.now()) / 1000));
const mmss = (s: number) => toPersianDigits(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

/**
 * «اتصال اپلیکیشن» (decisions/0036): reception signs the patient's phone in to the app without an SMS.
 * The patient scans the QR code or types the code in the app; it works once, for ten minutes, and
 * a new code voids the older one. Opening the dialog asks for a code; the countdown says when to ask again.
 */
function PairDialog({ patientId, onClose }: { patientId: number; onClose: () => void }) {
    const [pair, setPair] = useState<PairCode | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [left, setLeft] = useState(0);
    const ask = useCallback(() => {
        setBusy(true);
        setFailed(null);
        postJson<PairCode>(route('app.patients.pair_code', patientId), {})
            .then((p) => {
                setPair(p);
                setLeft(secondsLeft(p.expires_at));
            }, (e) => setFailed(e instanceof JsonError ? e.message : 'کد اتصال ساخته نشد.'))
            .finally(() => setBusy(false));
    }, [patientId]);
    useEffect(ask, [ask]);
    useEffect(() => {
        if (!pair) return;
        const t = window.setInterval(() => setLeft(secondsLeft(pair.expires_at)), 1000);
        return () => window.clearInterval(t);
    }, [pair]);
    const expired = !!pair && left === 0;
    return (
        <Modal open onClose={onClose} title="اتصال گوشی بیمار به اپلیکیشن">
            <div className="grid justify-items-center gap-4 text-center">
                <p className="text-[13px] text-muted">بیمار با دوربین گوشی کد QR را اسکن کند، یا در صفحهٔ ورود اپلیکیشن (my.ortho.ir) «کد مطب دارم» را بزند و این کد را وارد کند. کد فقط یک بار و تا پایان زمان کار می‌کند.</p>
                {busy && !pair && <p className="flex items-center gap-2 text-[13px] text-muted"><Loader2 size={16} className="animate-spin" />در حال گرفتن کد…</p>}
                {failed && <p className="text-[13px] text-bad" role="alert">{failed}</p>}
                {pair && (
                    <>
                        <img src={pair.qr} alt="کد QR اتصال اپلیکیشن" width={208} height={208} className={`rounded-xl border border-line bg-white ${expired ? 'opacity-20' : ''}`} />
                        <p className={`ltr text-3xl font-bold tracking-[0.2em] ${expired ? 'text-faint line-through' : ''}`} aria-label="کد اتصال">{toPersianDigits(`${pair.code.slice(0, 4)} ${pair.code.slice(4)}`)}</p>
                        <p className={`text-[13px] ${expired ? 'text-bad' : left < 60 ? 'text-warn' : 'text-muted'}`} aria-live="polite">{expired ? 'زمان این کد تمام شد.' : `اعتبار کد: ${mmss(left)}`}</p>
                    </>
                )}
                <div className="flex gap-2">
                    {(expired || failed) && <button type="button" className="btn-primary" disabled={busy} onClick={ask}><RefreshCw size={16} />کد تازه</button>}
                    <button type="button" className="btn-secondary" onClick={onClose}>بستن</button>
                </div>
            </div>
        </Modal>
    );
}
