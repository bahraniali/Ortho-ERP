/**
 * Settings → «پشتیبان‌گیری» (desktop edition, docs/desktop/contract.md §13.4, decisions/0369): the
 * folder on a second disk or a USB drive the clinic server backs up into every night, how many days
 * of backups to keep, the hour, the latest runs and «پشتیبان‌گیری الان». The backup holds the
 * sealed files and the database, never APP_KEY: the operator guide says where that is kept.
 */
import { router, useForm } from '@inertiajs/react';
import { Badge, Card, EmptyState, Field, NumberInput, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faNum } from '@/lib/format';
import { AlertTriangle, Play, Save } from '@/lib/icons';

type State = 'off' | 'unset' | 'ok' | 'late' | 'failed';

interface Run {
    id: number;
    reason: string;
    status: 'running' | 'ok' | 'failed';
    dumpBytes: number | null;
    filesCopied: number;
    error: string | null;
    startedAt: string;
    finishedAt: string | null;
}

interface Props {
    settings: { folder: string | null; keep_days: number; hour: number };
    status: { state: State; last_success_at: string | null };
    same_disk: boolean;
    running: boolean;
    runs: Run[];
}

const STATE: Record<State, { label: string; tone: 'ok' | 'warn' | 'bad' | 'gray' }> = {
    off: { label: 'خاموش', tone: 'gray' },
    unset: { label: 'پوشه انتخاب نشده', tone: 'bad' },
    ok: { label: 'به‌روز', tone: 'ok' },
    late: { label: 'عقب افتاده', tone: 'warn' },
    failed: { label: 'ناموفق', tone: 'bad' },
};

const REASON: Record<string, string> = { schedule: 'شبانه', manual: 'دستی', update: 'پیش از به‌روزرسانی' };

export default function Backup({ settings, status, same_disk, running, runs }: Props) {
    const form = useForm({ folder: settings.folder ?? '', keep_days: settings.keep_days, hour: settings.hour });
    const state = STATE[status.state];
    return (
        <AppLayout title="پشتیبان‌گیری">
            <PageHeader title="پشتیبان‌گیری" subtitle="هر شب یک نسخه از همهٔ اطلاعات و فایل‌های مطب در پوشه‌ای روی دیسک دوم یا فلش" />
            <div className="grid max-w-3xl gap-4">
                <Card title={<span className="flex items-center gap-2">وضعیت <Badge tone={state.tone}>{state.label}</Badge></span>}
                    actions={<button type="button" className="btn-secondary text-[13px]" disabled={!settings.folder || running} onClick={() => router.post(route('settings.desktop_backup.run'), {}, { preserveScroll: true })}><Play size={16} />{running ? 'در حال پشتیبان‌گیری…' : 'پشتیبان‌گیری الان'}</button>}>
                    <p className="text-[14px] leading-7">آخرین پشتیبان موفق: {status.last_success_at ? faDateTime(status.last_success_at) : 'هنوز نداریم'}</p>
                    {same_disk && (
                        <p className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] leading-6"><AlertTriangle size={16} className="mt-1 shrink-0" />این پوشه روی همان دیسکی است که اطلاعات مطب روی آن است. اگر این دیسک خراب شود پشتیبان هم از دست می‌رود؛ دیسک دوم یا فلش بهتر است.</p>
                    )}
                </Card>
                <Card title="تنظیمات">
                    <div className="grid gap-4">
                        <Field label="پوشهٔ پشتیبان" error={form.errors.folder} hint="نشانی کامل پوشه روی همین رایانه، مثل D:\OrthoClinicBackups یا پوشه‌ای روی فلش. پوشهٔ OrthoClinic داخل آن ساخته می‌شود.">
                            <input className="input ltr" value={form.data.folder} onChange={(e) => form.setData('folder', e.target.value)} placeholder="D:\OrthoClinicBackups" dir="ltr" />
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="چند روز نگه داشته شود" error={form.errors.keep_days} hint="پشتیبان‌های قدیمی‌تر پاک می‌شوند؛ تازه‌ترین همیشه می‌ماند.">
                                <NumberInput value={form.data.keep_days} min={1} max={365} onChange={(e) => form.setData('keep_days', Number(e.target.value))} />
                            </Field>
                            <Field label="ساعت پشتیبان‌گیری شبانه" error={form.errors.hour} hint="اگر رایانه در این ساعت خاموش بود، پس از روشن شدن انجام می‌شود.">
                                <NumberInput value={form.data.hour} min={0} max={23} onChange={(e) => form.setData('hour', Number(e.target.value))} />
                            </Field>
                        </div>
                        <div className="flex justify-end">
                            <button type="button" className="btn-primary" disabled={form.processing || !form.data.folder.trim()} onClick={() => form.put(route('settings.desktop_backup.update'), { preserveScroll: true })}><Save size={16} />ذخیره</button>
                        </div>
                    </div>
                </Card>
                <Card title="آخرین پشتیبان‌ها" padded={false}>
                    {runs.length === 0 ? <EmptyState title="هنوز پشتیبانی گرفته نشده است." /> : (
                        <ul className="divide-y divide-line">
                            {runs.map((r) => (
                                <li key={r.id} className="grid gap-1 px-4 py-3 text-[14px] sm:px-5">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span>{faDateTime(r.startedAt)}</span>
                                        <Badge>{REASON[r.reason] ?? r.reason}</Badge>
                                        {r.status === 'ok' && <Badge tone="ok">موفق</Badge>}
                                        {r.status === 'failed' && <Badge tone="bad">ناموفق</Badge>}
                                        {r.status === 'running' && <Badge tone="brand">در حال انجام</Badge>}
                                    </div>
                                    {r.status === 'ok' && <p className="text-[13px] text-muted">پایگاه داده {faNum(Math.ceil((r.dumpBytes ?? 0) / 1048576))} مگابایت · {faNum(r.filesCopied)} فایل تازه</p>}
                                    {r.error && <p className="ltr break-all text-[12px] text-bad">{r.error}</p>}
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>
            </div>
        </AppLayout>
    );
}
