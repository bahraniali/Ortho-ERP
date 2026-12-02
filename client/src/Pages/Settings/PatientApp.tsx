import { useForm } from '@inertiajs/react';
import { Card, ChoiceCards, EmptyState, Field, NumberInput, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { toLatinDigits, toPersianDigits } from '@/lib/format';
import { Gift, Plus, Save, Trash2 } from '@/lib/icons';

/** The lab's ClinicFeatures plus the emergency and kids-reward fields. Unknown keys are kept and sent back untouched. */
interface AppSettings {
    photos: boolean;
    appointments: boolean;
    photoEvery: number;
    wearTarget: number;
    lowWearHours: number;
    chat: boolean;
    chatDays: number[];
    chatFrom: string;
    chatTo: string;
    emergencyPhone: string;
    urgentSms: boolean;
    kidsRewards: { enabled: boolean; starsPerReward: number; rewards: string[] };
}

const DAYS: Array<{ value: number; label: string }> = [
    { value: 6, label: 'شنبه' },
    { value: 0, label: 'یکشنبه' },
    { value: 1, label: 'دوشنبه' },
    { value: 2, label: 'سه‌شنبه' },
    { value: 3, label: 'چهارشنبه' },
    { value: 4, label: 'پنجشنبه' },
    { value: 5, label: 'جمعه' },
];

export default function PatientAppSettings({ settings, lab_error, doctor }: { settings: AppSettings | null; lab_error: string | null; doctor: { name: string; mobile: string } }) {
    return (
        <AppLayout title="اپلیکیشن بیمار">
            <PageHeader title="تنظیمات اپلیکیشن بیمار" subtitle={`آنچه بیماران ${doctor.name} در اپلیکیشن می‌بینند و زمان‌هایی که پاسخ می‌گیرند`} />
            {settings ? <SettingsForm initial={settings} /> : <EmptyState title="تنظیمات از لابراتوار نرسید">{lab_error ?? 'کمی بعد دوباره تلاش کنید.'}</EmptyState>}
        </AppLayout>
    );
}

function SettingsForm({ initial }: { initial: AppSettings }) {
    // The whole object is the form state, so fields the lab adds later ride along and go back untouched.
    const kidsDefaults = { enabled: false, starsPerReward: 10, rewards: [] as string[] };
    const form = useForm<AppSettings>({ ...initial, kidsRewards: { ...kidsDefaults, ...(initial.kidsRewards ?? {}) } });
    const d = form.data;
    const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => form.setData((d0) => ({ ...d0, [k]: v }));
    const errors = form.errors as Record<string, string | undefined>;
    const kids = (patch: Partial<AppSettings['kidsRewards']>) => set('kidsRewards', { ...d.kidsRewards, ...patch });
    const num = (k: 'photoEvery' | 'wearTarget' | 'lowWearHours') => (e: { target: { value: string } }) => set(k, e.target.value === '' ? ('' as unknown as number) : Number(e.target.value));
    const save = (e: React.FormEvent) => {
        e.preventDefault();
        form.put(route('settings.app.update'), { preserveScroll: true });
    };
    const rewards = d.kidsRewards.rewards ?? [];
    return (
        <form className="grid max-w-2xl gap-5" onSubmit={save}>
            {errors._ && <p className="rounded-xl border border-peach-ink/20 bg-peach px-4 py-3 text-peach-ink" role="alert">{errors._}</p>}

            <Card title="عکس و استفاده">
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2 flex flex-wrap gap-6">
                        <Toggle checked={d.photos} onChange={(v) => set('photos', v)} label="بیمار عکس می‌فرستد" />
                        <Toggle checked={d.appointments} onChange={(v) => set('appointments', v)} label="نوبت‌ها در اپلیکیشن نشان داده شود" />
                    </div>
                    <Field label="فاصله‌ی عکس‌گرفتن (روز)" error={form.errors.photoEvery} hint="اپلیکیشن هر چند روز از بیمار عکس می‌خواهد.">
                        <NumberInput className="input" value={d.photoEvery} onChange={num('photoEvery')} disabled={!d.photos} />
                    </Field>
                    <Field label="هدف استفاده‌ی روزانه (ساعت)" error={form.errors.wearTarget} hint="برای الاینر و ریتینر؛ معمولاً ۲۲ ساعت.">
                        <NumberInput className="input" value={d.wearTarget} onChange={num('wearTarget')} />
                    </Field>
                    <Field label="هشدار استفاده‌ی کم (ساعت)" error={form.errors.lowWearHours} hint="کمتر از این در روز، به شما و بیمار هشدار می‌دهد.">
                        <NumberInput className="input" value={d.lowWearHours} onChange={num('lowWearHours')} />
                    </Field>
                </div>
            </Card>

            <Card title="ساعت پاسخ‌گویی">
                <div className="grid gap-4">
                    <Toggle checked={d.chat} onChange={(v) => set('chat', v)} label="گفت‌وگو با بیمار در اپلیکیشن فعال باشد" />
                    <Field label="روزهای پاسخ‌گویی" error={form.errors.chatDays}>
                        <ChoiceCards size="sm" columns={4} multiple value={d.chatDays} onChange={(v: number[]) => set('chatDays', v)} options={DAYS} disabled={!d.chat} />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="از ساعت" error={form.errors.chatFrom}>
                            <input className="input ltr text-left" inputMode="numeric" placeholder="09:00" value={toPersianDigits(d.chatFrom ?? '')} onChange={(e) => set('chatFrom', toLatinDigits(e.target.value))} disabled={!d.chat} />
                        </Field>
                        <Field label="تا ساعت" error={form.errors.chatTo}>
                            <input className="input ltr text-left" inputMode="numeric" placeholder="17:00" value={toPersianDigits(d.chatTo ?? '')} onChange={(e) => set('chatTo', toLatinDigits(e.target.value))} disabled={!d.chat} />
                        </Field>
                    </div>
                    <p className="text-[12px] text-faint">بیرون از این ساعت‌ها، اپلیکیشن به بیمار می‌گوید پیامش در ساعت کاری خوانده می‌شود.</p>
                </div>
            </Card>

            <Card title="اورژانس">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="شماره‌ی اورژانس" error={form.errors.emergencyPhone} hint="بیمار در مشکل فوری (سیم کنده، درد شدید) با این شماره تماس می‌گیرد." className="sm:col-span-2">
                        <input className="input ltr text-left" inputMode="tel" value={toPersianDigits(d.emergencyPhone ?? '')} onChange={(e) => set('emergencyPhone', toLatinDigits(e.target.value))} />
                    </Field>
                    <div className="sm:col-span-2">
                        <Toggle checked={d.urgentSms} onChange={(v) => set('urgentSms', v)} label="مشکل فوری بیمار به همین شماره پیامک شود" />
                    </div>
                </div>
            </Card>

            <Card title={<span className="flex items-center gap-2"><Gift size={18} />جایزه‌های کودکان</span>}>
                <div className="grid gap-4">
                    <Toggle checked={d.kidsRewards.enabled} onChange={(v) => kids({ enabled: v })} label="بچه‌ها با مراقبت درست ستاره بگیرند" />
                    <Field label="هر چند ستاره یک جایزه" error={form.errors['kidsRewards.starsPerReward']} className="max-w-xs">
                        <NumberInput className="input" value={d.kidsRewards.starsPerReward} onChange={(e) => kids({ starsPerReward: e.target.value === '' ? ('' as unknown as number) : Number(e.target.value) })} disabled={!d.kidsRewards.enabled} />
                    </Field>
                    <Field label="جایزه‌ها" error={errors['kidsRewards.rewards'] ?? Object.entries(errors).find(([k]) => k.startsWith('kidsRewards.rewards.'))?.[1]} hint="چیزهایی که خودتان در مطب می‌دهید: برچسب، مداد رنگی، انتخاب رنگ اُرینگ…">
                        <ul className="grid gap-2">
                            {rewards.map((r, i) => (
                                <li key={i} className="flex items-center gap-2">
                                    <input className="input" value={r} maxLength={60} placeholder={`جایزه‌ی ${toPersianDigits(String(i + 1))}`} onChange={(e) => kids({ rewards: rewards.map((x, j) => (j === i ? e.target.value : x)) })} disabled={!d.kidsRewards.enabled} />
                                    <button type="button" className="btn-ghost text-bad" aria-label="حذف جایزه" onClick={() => kids({ rewards: rewards.filter((_, j) => j !== i) })}><Trash2 size={18} /></button>
                                </li>
                            ))}
                        </ul>
                        {rewards.length < 20 && (
                            <button type="button" className="btn-secondary mt-2" disabled={!d.kidsRewards.enabled} onClick={() => kids({ rewards: [...rewards, ''] })}><Plus size={18} />افزودن جایزه</button>
                        )}
                    </Field>
                </div>
            </Card>

            <div className="flex justify-end">
                <button type="submit" className="btn-primary" disabled={form.processing}><Save size={18} />ذخیره</button>
            </div>
        </form>
    );
}
