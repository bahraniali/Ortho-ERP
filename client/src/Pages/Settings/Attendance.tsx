/**
 * Settings → «حضور و غیاب» (decisions/0336): switch it on, pick where clock-ins come from (a ZKTeco device through
 * «پل مطب», Finto's web service, or the app on the clinic's internet), the grace before an arrival is late, and who
 * each device number or Finto person is. The Finto token is written here but never shown back.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { Card, ChoiceCards, EmptyState, Field, PageHeader, PasswordInput, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faNum } from '@/lib/format';
import { ATTENDANCE_SOURCES, type AttendanceSource } from '../../../../shared/attendance';

interface Settings { enabled: boolean; source: AttendanceSource; networks: string[]; grace_min: number; finto: { has_token: boolean; synced_at: string | null; error: string | null } }
interface Person { source: 'device' | 'finto'; device_user: string; name: string | null; staff_id: number | null }
interface Waiting { device_user: string; punches: number; last_at: string | null }
interface Props { settings: Settings; people: { matched: Person[]; waiting: Waiting[] }; staff: Array<{ id: number; name: string }>; current_ip: string }

const SOURCES = Object.keys(ATTENDANCE_SOURCES) as AttendanceSource[];

export default function Attendance({ settings, people, staff, current_ip }: Props) {
    const form = useForm({ enabled: settings.enabled, source: settings.source, networks: settings.networks.join('\n'), grace_min: settings.grace_min, finto_token: '' });
    const errors = form.errors as Record<string, string | undefined>;
    form.transform((d) => ({ ...d, networks: d.networks.split(/[\s,،]+/).filter(Boolean) }));
    const save = () => form.put(route('settings.attendance.update'), { preserveScroll: true, onSuccess: () => form.setData('finto_token', '') });
    const addMyAddress = () => form.setData('networks', [...form.data.networks.split('\n').filter(Boolean), current_ip].filter((v, i, a) => a.indexOf(v) === i).join('\n'));
    const rows = people.matched.filter((p) => p.source === form.data.source);
    return (
        <AppLayout title="حضور و غیاب">
            <PageHeader title="حضور و غیاب" subtitle="ورود و خروج همکاران از یک جا خوانده می‌شود و گزارش ماهانهٔ تأخیر، غیبت و اضافه‌کار از روی شیفت هر کس در «ساعت کاری» و مرخصی‌ها ساخته می‌شود. اثر انگشت و چهره هیچ‌وقت از دستگاه بیرون نمی‌آید." actions={settings.enabled && <Link href={route('attendance.index')} className="btn-ghost text-[13px]">گزارش ماهانه</Link>} />
            <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); save(); }}>
                <Card>
                    <Toggle checked={form.data.enabled} onChange={(v) => form.setData('enabled', v)} label="حضور و غیاب روشن است" />
                </Card>
                <Card title="ورود و خروج از کجا ثبت می‌شود">
                    <ChoiceCards columns={3} value={form.data.source} onChange={(v: AttendanceSource) => form.setData('source', v)} options={SOURCES.map((k) => ({ value: k, label: ATTENDANCE_SOURCES[k].label }))} />
                    <p className="mt-3 text-[13px] text-muted">{ATTENDANCE_SOURCES[form.data.source].hint}</p>
                    {form.data.source === 'device' && (
                        <p className="mt-3 text-[13px]">
                            در <Link href={route('settings.devices')} className="text-brand underline">دستگاه‌های مطب</Link> برای پل مطب «دستگاه حضور و غیاب» را بزنید و نشانی دستگاه را در تنظیم پل بنویسید (درگاه ۴۳۷۰). دستگاهی که به شبکه وصل نیست: فایل attlog.dat را از فلش در گزارش ماهانه بفرستید.
                        </p>
                    )}
                    {form.data.source === 'app' && (
                        <Field className="mt-4" label="نشانی اینترنت مطب" hint="هر نشانی در یک خط؛ بازه هم پذیرفته است (مثل 5.160.12.0/24). ورود و خروج فقط از همین نشانی‌ها پذیرفته می‌شود." error={errors.networks}>
                            <textarea className="input ltr min-h-24" value={form.data.networks} onChange={(e) => form.setData('networks', e.target.value)} />
                            <button type="button" className="btn-ghost mt-2 text-[13px]" onClick={addMyAddress}>نشانی فعلی من ({current_ip})</button>
                        </Field>
                    )}
                    {form.data.source === 'finto' && (
                        <div className="mt-4 grid gap-3">
                            <Field label="کلید وب‌سرویس فینتو" hint={settings.finto.has_token ? 'کلید ذخیره شده است؛ برای عوض کردن، کلید تازه را بنویسید.' : 'در پنل فینتو، بخش وب‌سرویس، کلید بسازید و اینجا بگذارید.'} error={errors.finto_token}>
                                <PasswordInput className="input ltr" autoComplete="off" value={form.data.finto_token} onChange={(v) => form.setData('finto_token', v)} />
                            </Field>
                            {settings.finto.has_token && (
                                <div className="flex flex-wrap items-center gap-3 text-[13px]">
                                    <span className={settings.finto.error ? 'text-bad' : 'text-muted'}>{settings.finto.error ?? (settings.finto.synced_at ? `آخرین خواندن ${faDateTime(settings.finto.synced_at)}` : 'هنوز خوانده نشده')}</span>
                                    <button type="button" className="btn-ghost text-[13px]" onClick={() => router.post(route('settings.attendance.finto_sync'), {}, { preserveScroll: true })}>همین حالا بخوان</button>
                                </div>
                            )}
                        </div>
                    )}
                </Card>
                <Card title="تأخیر">
                    <Field label="چند دقیقه دیرتر هنوز تأخیر نیست" error={errors.grace_min}>
                        <input className="input w-32" inputMode="numeric" value={form.data.grace_min} onChange={(e) => form.setData('grace_min', Number(e.target.value.replace(/\D/g, '') || 0))} />
                    </Field>
                </Card>
                <div><button type="submit" className="btn-primary" disabled={form.processing}>ذخیرهٔ تنظیمات</button></div>
            </form>
            {settings.source !== 'app' && (
                <Card className="mt-5" title={settings.source === 'finto' ? 'افراد فینتو' : 'شمارهٔ هر همکار در دستگاه'}>
                    <p className="mb-3 text-[13px] text-muted">هر شماره یا فرد را به همکارش وصل کنید؛ ورود و خروج‌های گذشتهٔ آن شماره هم به نام او می‌شود.</p>
                    {!rows.length && !(settings.source === 'device' && people.waiting.length) ? (
                        <EmptyState title={settings.source === 'finto' ? 'هنوز کسی از فینتو خوانده نشده است.' : 'هنوز ورود و خروجی از دستگاه نرسیده است.'} />
                    ) : (
                        <ul className="divide-y divide-line">
                            {settings.source === 'device' && people.waiting.map((w) => <MatchRow key={`w${w.device_user}`} source="device" user={w.device_user} label={`شمارهٔ ${faNum(w.device_user)} · ${faNum(w.punches)} ثبت، آخرین ${faDateTime(w.last_at)}`} staffId={null} staff={staff} />)}
                            {rows.map((p) => <MatchRow key={`${p.source}${p.device_user}`} source={p.source} user={p.device_user} label={p.name ? `${p.name} (${p.device_user})` : `شمارهٔ ${faNum(p.device_user)}`} staffId={p.staff_id} staff={staff} />)}
                        </ul>
                    )}
                </Card>
            )}
        </AppLayout>
    );
}

/** One device number or Finto person and the colleague it is; a change is saved at once. */
function MatchRow({ source, user, label, staffId, staff }: { source: 'device' | 'finto'; user: string; label: string; staffId: number | null; staff: Props['staff'] }) {
    const pick = (value: string) => router.put(route('settings.attendance.people'), { source, device_user: user, staff_id: value || null }, { preserveScroll: true });
    return (
        <li className="flex flex-wrap items-center gap-3 py-2 text-[13px]">
            <span className="min-w-0 flex-1">{label}</span>
            <select className="input w-56" aria-label={`همکارِ ${label}`} value={staffId ?? ''} onChange={(e) => pick(e.target.value)}>
                <option value="" disabled={source === 'device'}>{staffId ? 'بدون همکار' : 'انتخاب همکار…'}</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
        </li>
    );
}
