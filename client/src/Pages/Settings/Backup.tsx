/**
 * Settings → «پشتیبان‌گیری» (decisions/0342): how the clinic's encrypted backups stand (the last run and the history),
 * «بکاپ بگیر» now, the places backups go (Ortho's storage, an S3-compatible cloud, SFTP, a folder on the server),
 * the hour and how many to keep, the backup key (shown once, to an owner) with its recovery copy, and «دانلود بکاپ»
 * (the readable ZIP of settings.export.download). «بکاپ موردی» (decisions/0346) takes only some lists with their
 * filters, now, as a ZIP, or saved with a schedule; «آزمایش بازگردانی» shows the weekly restore test and runs one now.
 * The server checks every permission; this page only shows.
 */
import { router, useForm } from '@inertiajs/react';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, NumberInput, PageHeader, PasswordInput, StatusDot, Toggle } from '@/Components/ui';
import JalaliDateInput from '@/Components/JalaliDateInput';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDateTime, faNum } from '@/lib/format';
import { JsonError, postJson } from '@/lib/http';
import { Copy, Database, Download, Key, Pencil, Play, Plus, RefreshCw, Save, ShieldCheck, Trash2 } from '@/lib/icons';

type Kind = 'core' | 's3' | 'sftp' | 'folder';
interface Retention { daily: number; weekly: number; monthly: number }
interface Settings {
    enabled: boolean;
    hour: number;
    retention: Retention;
    own: { hour: number | null; daily: number | null; weekly: number | null; monthly: number | null };
    defaults: { hour: number; retention: Retention; central: boolean; serverEnabled: boolean };
    key: { id: string | null; shown: boolean; createdAt: string | null };
    recoveryCopy: boolean;
}
interface Destination {
    id: number;
    kind: Kind;
    label: string;
    enabled: boolean;
    fields: Record<string, string | number | boolean>;
    secrets: string[];
    lastCheck: { at: string; ok: boolean; error: string | null } | null;
}
interface DestinationResult { ref: string; label: string; status: 'ok' | 'failed'; error: string | null; bytes: number; objects_new: number }
interface Run {
    id: number;
    kind: string;
    description: string[];
    trigger: 'manual' | 'schedule' | 'core';
    status: 'running' | 'ok' | 'partial' | 'failed';
    snapshot: string | null;
    startedAt: string;
    finishedAt: string | null;
    bytes: number;
    objectsNew: number;
    objectsTotal: number;
    results: DestinationResult[];
    error: string | null;
}
type SetKey = 'patients' | 'appointments' | 'payments' | 'leads' | 'treatments';
interface FilterDef { key: string; label: string; kind: 'text' | 'enum' | 'bool' | 'date' | 'date_range' | 'staff'; options?: Record<string, string> }
interface FilterOptions { sets: Array<{ key: SetKey; label: string; filters: FilterDef[] }>; clinicians: Array<{ id: number; name: string }>; schedules: Record<Schedule, string> }
type Schedule = 'none' | 'daily' | 'weekly';
interface Choice { sets: Partial<Record<SetKey, Record<string, string>>>; files: boolean }
interface SavedFilter { id: number; name: string; choice: Choice; description: string[]; schedule: Schedule; lastRunAt: string | null }
interface VerifyResult { ref: string; label: string; snapshot: string | null; ok: boolean; filesChecked: number; problems: string[] }
interface RestoreTest { at: string | null; ok: boolean | null; results: VerifyResult[]; hour: number }
interface Props {
    settings: Settings;
    destinations: Destination[];
    runs: Run[];
    coreConnected: boolean;
    isOwner: boolean;
    filters: SavedFilter[];
    filterOptions: FilterOptions;
    restoreTest: RestoreTest;
    /** A folder on the server: the desktop edition only (security review 2026-12-18). */
    folderAllowed: boolean;
}

const KINDS: Record<Kind, string> = { core: 'فضای ارتو', s3: 'فضای ابری (S3)', sftp: 'سرور دیگر (SFTP)', folder: 'پوشه‌ای روی همین سرور' };
const STATUS: Record<Run['status'], { tone: 'ok' | 'warn' | 'bad' | 'brand'; label: string }> = {
    running: { tone: 'brand', label: 'در حال اجرا' },
    ok: { tone: 'ok', label: 'موفق' },
    partial: { tone: 'warn', label: 'به بعضی محل‌ها نرسید' },
    failed: { tone: 'bad', label: 'ناموفق' },
};
const TRIGGER: Record<Run['trigger'], string> = { manual: 'دستی', schedule: 'شبانه', core: 'از ارتو' };

/** A byte count in Persian units. */
function size(bytes: number): string {
    const units = ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت'];
    let v = bytes;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) (v /= 1024), i++;
    return `${faNum(i === 0 ? v : Math.round(v * 10) / 10)} ${units[i]}`;
}

export default function BackupSettings({ settings, destinations, runs, coreConnected, isOwner, filters, filterOptions, restoreTest, folderAllowed }: Props) {
    const running = runs[0]?.status === 'running';
    useEffect(() => {
        if (!running) return;
        // While a run goes on, the history is read again every ten seconds so its end shows without a reload.
        const t = setInterval(() => router.reload({ only: ['runs'] }), 10_000);
        return () => clearInterval(t);
    }, [running]);
    return (
        <AppLayout title="پشتیبان‌گیری">
            <PageHeader title="پشتیبان‌گیری" subtitle="هر شب یک نسخهٔ رمزشده از همهٔ اطلاعات و فایل‌های مطب، در جاهایی که خودتان انتخاب می‌کنید" />
            <div className="grid max-w-3xl gap-5">
                <StatusCard settings={settings} runs={runs} running={running} hasPlace={destinations.some((d) => d.enabled) || (settings.defaults.central && coreConnected)} />
                <RestoreTestCard test={restoreTest} />
                <DestinationsCard destinations={destinations} central={settings.defaults.central} coreConnected={coreConnected} folderAllowed={folderAllowed} />
                <FilteredCard options={filterOptions} saved={filters} isOwner={isOwner} hour={settings.hour} />
                <ScheduleCard settings={settings} />
                <KeyCard settings={settings} isOwner={isOwner} />
                <HistoryCard runs={runs} />
                {isOwner && (
                    <Card title="دانلود بکاپ">
                        <p className="text-[14px] leading-7">همهٔ اطلاعات مطب در یک فایل ZIP خوانا: جدول‌ها به صورت JSON و CSV (برای اکسل)، فایل SQL برای بازگردانی، و فایل‌های بیماران در پوشه‌هایی به شمارهٔ پرونده.</p>
                        <p className="mt-2 rounded-xl bg-sun px-3 py-2 text-[13px]">این فایل <strong>رمز ندارد</strong>؛ فقط روی رایانهٔ امن نگهش دارید. دریافت آن در گزارش رویدادها ثبت می‌شود.</p>
                        <div className="mt-3 flex justify-end">
                            <a href={route('settings.export.download')} className="btn-primary"><Download size={18} />دانلود بکاپ</a>
                        </div>
                    </Card>
                )}
            </div>
        </AppLayout>
    );
}

/** The last run, what happens next, and «بکاپ بگیر». */
function StatusCard({ settings, runs, running, hasPlace }: { settings: Settings; runs: Run[]; running: boolean; hasPlace: boolean }) {
    const last = runs.find((r) => r.status !== 'running');
    const lastOk = runs.find((r) => r.status === 'ok');
    const off = !settings.enabled || !settings.defaults.serverEnabled;
    return (
        <Card title="وضعیت">
            <div className="grid gap-2 text-[14px]">
                {off ? (
                    <StatusDot tone="warn">پشتیبان‌گیری شبانه خاموش است{!settings.defaults.serverEnabled ? ' (تیم ارتو آن را برای این سرور خاموش کرده است)' : ''}.</StatusDot>
                ) : !hasPlace ? (
                    <StatusDot tone="bad">هنوز جایی برای نگهداری پشتیبان نیست؛ یک محل نگهداری اضافه کنید.</StatusDot>
                ) : (
                    <StatusDot tone="ok">هر شب ساعت {faNum(settings.hour)} پشتیبان گرفته می‌شود.</StatusDot>
                )}
                {last ? (
                    <p>
                        آخرین اجرا: {faDateTime(last.finishedAt ?? last.startedAt)} <Badge tone={STATUS[last.status].tone}>{STATUS[last.status].label}</Badge>
                        {last.error && <span className="block text-[13px] text-bad">{last.error}</span>}
                    </p>
                ) : (
                    <p className="text-muted">هنوز پشتیبانی گرفته نشده است.</p>
                )}
                {lastOk && lastOk !== last && <p className="text-[13px] text-muted">آخرین پشتیبان موفق: {faDateTime(lastOk.finishedAt)}</p>}
            </div>
            <div className="mt-4 flex justify-end">
                <button type="button" className="btn-primary" disabled={running} onClick={() => router.post(route('settings.backup.run'), {}, { preserveScroll: true })}>
                    {running ? <RefreshCw size={18} className="animate-spin" /> : <Play size={18} />}
                    {running ? 'در حال پشتیبان‌گیری…' : 'بکاپ بگیر'}
                </button>
            </div>
        </Card>
    );
}

/** The places backups go, each with its last check. */
function DestinationsCard({ destinations, central, coreConnected, folderAllowed }: { destinations: Destination[]; central: boolean; coreConnected: boolean; folderAllowed: boolean }) {
    const [editing, setEditing] = useState<Destination | 'new' | null>(null);
    const hasCoreRow = destinations.some((d) => d.kind === 'core');
    return (
        <Card title="محل‌های نگهداری" actions={<button type="button" className="btn-ghost min-h-10" onClick={() => setEditing('new')}><Plus size={16} />افزودن</button>}>
            {central && !hasCoreRow && (
                <p className="mb-3 text-[13px] leading-6 text-muted">
                    {coreConnected ? 'تیم ارتو پشتیبان همهٔ مطب‌ها را در «فضای ارتو» هم نگه می‌دارد (هزینهٔ فضا از کیف پول مطب).' : 'وقتی کیف پول مطب وصل شود، پشتیبان در «فضای ارتو» هم نگه داشته می‌شود.'}
                </p>
            )}
            {destinations.length === 0 ? (
                <EmptyState title="محلی اضافه نشده است.">یک فضای ابری (مثل فضای ابری آروان)، سروری با SFTP یا پوشه‌ای روی همین سرور اضافه کنید.</EmptyState>
            ) : (
                <ul className="divide-y divide-line">
                    {destinations.map((d) => (
                        <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
                            <span className="min-w-0 flex-1">
                                <span className="block font-medium">{d.label} {!d.enabled && <Badge>خاموش</Badge>}</span>
                                <span className="block text-[13px] text-muted">{KINDS[d.kind]}</span>
                                {d.kind === 'sftp' && (
                                    <span className="block text-[13px] text-muted">
                                        {d.fields.hostKeySha256 ? <>کلید سرور: <span className="ltr font-mono text-[12px]">SHA256:{String(d.fields.hostKeySha256)}</span></> : 'کلید سرور در اولین اتصال موفق ثبت می‌شود.'}
                                    </span>
                                )}
                                {d.lastCheck && (
                                    <span className="block text-[13px]">
                                        {d.lastCheck.ok ? <StatusDot tone="ok">آزمایش موفق، {faDateTime(d.lastCheck.at)}</StatusDot> : <StatusDot tone="bad">{d.lastCheck.error ?? 'آزمایش ناموفق'}</StatusDot>}
                                    </span>
                                )}
                            </span>
                            <button type="button" className="btn-ghost min-h-10" onClick={() => router.post(route('settings.backup.destinations.check', d.id), {}, { preserveScroll: true })}><RefreshCw size={16} />آزمایش</button>
                            <button type="button" className="btn-ghost min-h-10" onClick={() => setEditing(d)}><Pencil size={16} />ویرایش</button>
                        </li>
                    ))}
                </ul>
            )}
            {editing && <DestinationForm destination={editing === 'new' ? null : editing} folderAllowed={folderAllowed} onClose={() => setEditing(null)} />}
        </Card>
    );
}

/** Add or edit a place: the fields of its kind; saved secrets are never shown, and left blank they stay. */
function DestinationForm({ destination, folderAllowed, onClose }: { destination: Destination | null; folderAllowed: boolean; onClose: () => void }) {
    const f = destination?.fields ?? {};
    const str = (k: string) => (typeof f[k] === 'string' || typeof f[k] === 'number' ? String(f[k]) : '');
    const form = useForm({
        label: destination?.label ?? '',
        enabled: destination?.enabled ?? true,
        kind: (destination?.kind ?? 's3') as Kind,
        endpoint: str('endpoint'),
        region: str('region'),
        bucket: str('bucket'),
        accessKey: str('accessKey'),
        secretKey: '',
        prefix: str('prefix'),
        pathStyle: f.pathStyle === true,
        host: str('host'),
        port: str('port'),
        username: str('username'),
        password: '',
        privateKey: '',
        path: str('path'),
        hostKeySha256: str('hostKeySha256'),
    });
    const d = form.data;
    form.transform((v) => {
        const config: Record<string, unknown> =
            v.kind === 's3'
                ? { kind: 's3', endpoint: v.endpoint, region: v.region, bucket: v.bucket, accessKey: v.accessKey, secretKey: v.secretKey, prefix: v.prefix, pathStyle: v.pathStyle }
                : v.kind === 'sftp'
                  ? { kind: 'sftp', host: v.host, port: v.port, username: v.username, password: v.password, privateKey: v.privateKey, path: v.path, hostKeySha256: v.hostKeySha256 }
                  : v.kind === 'folder'
                    ? { kind: 'folder', path: v.path }
                    : { kind: 'core' };
        return { label: v.label, enabled: v.enabled, config };
    });
    const err = (k: string) => form.errors[`config.${k}` as keyof typeof form.errors] as string | undefined;
    const saved = (k: string) => (destination?.secrets.includes(k) ? 'ذخیره شده است؛ خالی بگذارید تا همان بماند' : undefined);
    const save = () => {
        const options = { preserveScroll: true, onSuccess: onClose };
        if (destination) form.put(route('settings.backup.destinations.update', destination.id), options);
        else form.post(route('settings.backup.destinations.store'), options);
    };
    return (
        <Modal open onClose={onClose} title={destination ? 'ویرایش محل نگهداری' : 'محل نگهداری تازه'}>
            <div className="grid gap-3">
                {!destination && <ChoiceCards options={(Object.keys(KINDS) as Kind[]).filter((k) => k !== 'folder' || folderAllowed).map((k) => ({ value: k, label: KINDS[k] }))} value={d.kind} onChange={(v) => form.setData('kind', v as Kind)} columns={2} size="sm" />}
                <Field label="نام" error={form.errors.label}>
                    <input className="input" value={d.label} onChange={(e) => form.setData('label', e.target.value)} placeholder="مثلاً فضای ابری آروان" />
                </Field>
                {d.kind === 's3' && (
                    <>
                        <Field label="نشانی سرویس (endpoint)" error={err('endpoint')} hint="مثل https://s3.ir-thr-at1.arvanstorage.ir">
                            <input className="input ltr text-left" value={d.endpoint} onChange={(e) => form.setData('endpoint', e.target.value)} />
                        </Field>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="منطقه (region)" error={err('region')}><input className="input ltr text-left" value={d.region} onChange={(e) => form.setData('region', e.target.value)} /></Field>
                            <Field label="سطل (bucket)" error={err('bucket')}><input className="input ltr text-left" value={d.bucket} onChange={(e) => form.setData('bucket', e.target.value)} /></Field>
                            <Field label="کلید دسترسی (access key)" error={err('accessKey')}><input className="input ltr text-left" value={d.accessKey} onChange={(e) => form.setData('accessKey', e.target.value)} /></Field>
                            <Field label="کلید محرمانه (secret key)" error={err('secretKey')} hint={saved('secretKey')}><PasswordInput className="input ltr text-left" value={d.secretKey} onChange={(v) => form.setData('secretKey', v)} /></Field>
                        </div>
                        <Field label="پوشه در سطل (اختیاری)" error={err('prefix')}><input className="input ltr text-left" value={d.prefix} onChange={(e) => form.setData('prefix', e.target.value)} /></Field>
                        <Toggle checked={d.pathStyle} onChange={(v) => form.setData('pathStyle', v)} label="نشانی‌دهی مسیری (path-style)، برای سرویس‌هایی که می‌خواهند" />
                    </>
                )}
                {d.kind === 'sftp' && (
                    <>
                        <div className="grid gap-3 sm:grid-cols-3">
                            <Field label="سرور" error={err('host')} className="sm:col-span-2"><input className="input ltr text-left" value={d.host} onChange={(e) => form.setData('host', e.target.value)} /></Field>
                            <Field label="درگاه" error={err('port')}><NumberInput className="input ltr text-left" value={d.port} onChange={(e) => form.setData('port', e.target.value)} placeholder="22" /></Field>
                        </div>
                        <Field label="نام کاربری" error={err('username')}><input className="input ltr text-left" value={d.username} onChange={(e) => form.setData('username', e.target.value)} /></Field>
                        <Field label="رمز" error={err('password')} hint={saved('password')}><PasswordInput className="input ltr text-left" value={d.password} onChange={(v) => form.setData('password', v)} /></Field>
                        <Field label="یا کلید SSH" error={err('privateKey')} hint={saved('privateKey')}>
                            <textarea className="input ltr min-h-20 font-mono text-left text-[12px]" value={d.privateKey} onChange={(e) => form.setData('privateKey', e.target.value)} />
                        </Field>
                        <Field label="پوشه روی آن سرور" error={err('path')}><input className="input ltr text-left" value={d.path} onChange={(e) => form.setData('path', e.target.value)} placeholder="/backups/clinic" /></Field>
                        <Field label="اثر انگشت کلید سرور (اختیاری)" error={err('hostKeySha256')} hint="همان که ssh-keygen -lf روی آن سرور نشان می‌دهد (SHA256:…). خالی بماند، کلیدی که در اولین اتصال موفق دیده شود ثبت می‌شود و از آن پس فقط همان پذیرفته می‌شود.">
                            <input className="input ltr font-mono text-left text-[12px]" value={d.hostKeySha256} onChange={(e) => form.setData('hostKeySha256', e.target.value)} placeholder="SHA256:…" />
                        </Field>
                    </>
                )}
                {d.kind === 'folder' && (
                    <Field label="پوشه روی همین سرور" error={err('path')} hint="بهتر است دیسک دیگری باشد (مثلاً دیسکی که جدا وصل شده)؛ پوشه‌ای روی همان دیسک، از خراب شدن دیسک محافظت نمی‌کند.">
                        <input className="input ltr text-left" value={d.path} onChange={(e) => form.setData('path', e.target.value)} placeholder="/mnt/backup" />
                    </Field>
                )}
                {d.kind === 'core' && <p className="text-[13px] leading-6 text-muted">پشتیبان در فضای مطب در ارتو نگه داشته می‌شود؛ هزینهٔ فضا از کیف پول مطب برداشته می‌شود. کیف پول باید وصل باشد.</p>}
                {(form.errors as Record<string, string>)['config.kind'] && <p className="text-[13px] text-bad">{(form.errors as Record<string, string>)['config.kind']}</p>}
                {destination && <Toggle checked={d.enabled} onChange={(v) => form.setData('enabled', v)} label="پشتیبان به این محل فرستاده شود" />}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={save}><Save size={18} />ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}

/** The nightly switch, the hour and retention (blank = the Ortho team's default). */
function ScheduleCard({ settings }: { settings: Settings }) {
    const blank = (v: number | null) => (v === null ? '' : String(v));
    const form = useForm({ enabled: settings.enabled, hour: blank(settings.own.hour), keep_daily: blank(settings.own.daily), keep_weekly: blank(settings.own.weekly), keep_monthly: blank(settings.own.monthly) });
    // The recovery copy has its own switch (KeyCard); its saved value goes along unchanged.
    form.transform((v) => ({ ...v, recovery_copy: settings.recoveryCopy }));
    const d = settings.defaults;
    const number = (key: 'hour' | 'keep_daily' | 'keep_weekly' | 'keep_monthly', label: string, fallback: number) => (
        <Field label={label} error={form.errors[key]} hint={`خالی: ${faNum(fallback)} (پیش‌فرض ارتو)`}>
            <NumberInput className="input" value={form.data[key]} onChange={(e) => form.setData(key, e.target.value)} />
        </Field>
    );
    return (
        <Card title="زمان و تعداد نسخه‌ها">
            <Toggle checked={form.data.enabled} onChange={(v) => form.setData('enabled', v)} label="هر شب پشتیبان گرفته شود" />
            <div className="mt-4 grid gap-3 sm:grid-cols-4">
                {number('hour', 'ساعت (۰ تا ۲۳)', d.hour)}
                {number('keep_daily', 'نسخهٔ روزانه', d.retention.daily)}
                {number('keep_weekly', 'نسخهٔ هفتگی', d.retention.weekly)}
                {number('keep_monthly', 'نسخهٔ ماهانه', d.retention.monthly)}
            </div>
            <p className="mt-2 text-[13px] leading-6 text-muted">از هر روز، هفته و ماه، آخرین نسخه نگه داشته می‌شود و بقیه پاک می‌شوند. فایل‌هایی که تغییر نکرده‌اند فقط یک بار فرستاده می‌شوند.</p>
            <div className="mt-4 flex justify-end">
                <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.put(route('settings.backup.update'), { preserveScroll: true })}><Save size={18} />ذخیره</button>
            </div>
        </Card>
    );
}

/** The backup key, shown once to an owner, and the recovery copy switch. */
function KeyCard({ settings, isOwner }: { settings: Settings; isOwner: boolean }) {
    const [key, setKey] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const reveal = async () => {
        if (!(await ask('کلید فقط همین یک بار نشان داده می‌شود. آن را چاپ کنید یا در جای امنی بنویسید. نشان داده شود؟', { ok: 'نمایش کلید' }))) return;
        try {
            setKey((await postJson<{ key: string }>(route('settings.backup.key'), {})).key);
            setProblem(null);
        } catch (e) {
            setProblem(e instanceof JsonError ? e.message : 'نمایش کلید ممکن نشد.');
        }
    };
    // Saves the switch with the settings as saved (not the schedule card's unsaved edits).
    const toggleRecovery = (v: boolean) =>
        router.put(route('settings.backup.update'), { enabled: settings.enabled, hour: settings.own.hour, keep_daily: settings.own.daily, keep_weekly: settings.own.weekly, keep_monthly: settings.own.monthly, recovery_copy: v }, { preserveScroll: true });
    return (
        <Card title="کلید پشتیبان">
            <p className="text-[14px] leading-7">هر پشتیبان با کلید مخصوص این مطب رمز می‌شود. بدون این کلید هیچ‌کس، حتی کسی که به محل نگهداری دسترسی دارد، نمی‌تواند آن را باز کند.</p>
            {settings.key.id && <p className="mt-1 text-[13px] text-muted">شناسهٔ کلید: <span className="ltr font-mono">{settings.key.id}</span></p>}
            {key ? (
                <div className="mt-3 rounded-xl border border-line bg-canvas p-3">
                    <p className="mb-2 text-[13px] text-muted">این کلید دیگر نشان داده نمی‌شود. آن را چاپ کنید یا جایی امن (نه روی همین رایانه) نگه دارید.</p>
                    <p className="ltr select-all break-all text-left font-mono text-[15px]">{key}</p>
                    <button type="button" className="btn-ghost mt-2 min-h-10" onClick={() => navigator.clipboard?.writeText(key)}><Copy size={16} />کپی</button>
                </div>
            ) : settings.key.shown ? (
                <p className="mt-3"><StatusDot tone="ok">کلید یک بار به مدیر مطب نشان داده شده است.</StatusDot></p>
            ) : isOwner ? (
                <div className="mt-3"><button type="button" className="btn-ghost" onClick={reveal}><Key size={18} />نمایش کلید (یک بار)</button></div>
            ) : (
                <p className="mt-3 text-[13px] text-muted">کلید را فقط مدیر مطب می‌تواند ببیند.</p>
            )}
            {problem && <p className="mt-2 text-[13px] text-bad">{problem}</p>}
            <div className="mt-4 border-t border-line pt-4">
                <Toggle checked={settings.recoveryCopy} onChange={toggleRecovery} label="نسخهٔ بازیابی نزد تیم ارتو" />
                <p className="mt-1 text-[13px] leading-6 text-muted">اگر روشن باشد، اگر کلید گم شود تیم ارتو می‌تواند پشتیبان را برای شما باز کند. اگر خاموش باشد، فقط با کلید خودتان باز می‌شود.</p>
            </div>
        </Card>
    );
}

/** The last runs, newest first. */
function HistoryCard({ runs }: { runs: Run[] }) {
    return (
        <Card title="تاریخچه" padded={false}>
            {runs.length === 0 ? (
                <p className="p-5 text-center text-muted">هنوز پشتیبانی گرفته نشده است.</p>
            ) : (
                <ul className="divide-y divide-line">
                    {runs.map((r) => (
                        <li key={r.id} className="px-4 py-3 text-[14px] sm:px-5">
                            <div className="flex flex-wrap items-center gap-2">
                                <Database size={16} className="text-faint" />
                                <span>{faDateTime(r.startedAt)}</span>
                                <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                                <span className="text-[13px] text-muted">{TRIGGER[r.trigger]}</span>
                                {r.kind === 'filtered' && <Badge tone="warn">موردی (بخشی از اطلاعات)</Badge>}
                                {r.status !== 'running' && <span className="ms-auto text-[13px] text-muted">{size(r.bytes)} · {faNum(r.objectsNew)} فایل تازه از {faNum(r.objectsTotal)}</span>}
                            </div>
                            {r.description.length > 0 && <p className="mt-1 text-[13px] text-muted">{r.description.join(' · ')}</p>}
                            {r.results.length > 0 && (
                                <ul className="mt-1 grid gap-0.5 text-[13px]">
                                    {r.results.map((x) => <li key={x.ref}>{x.status === 'ok' ? <StatusDot tone="ok">{x.label}</StatusDot> : <StatusDot tone="bad">{x.label}: {x.error}</StatusDot>}</li>)}
                                </ul>
                            )}
                            {r.error && r.results.length === 0 && <p className="mt-1 text-[13px] text-bad">{r.error}</p>}
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}

/** The weekly restore test: its last result per place, and «آزمایش بازگردانی» now. */
function RestoreTestCard({ test }: { test: RestoreTest }) {
    return (
        <Card title="آخرین آزمایش بازگردانی">
            <div className="grid gap-2 text-[14px]">
                {test.at === null ? (
                    <p className="text-muted">هنوز آزمایش نشده است.</p>
                ) : (
                    <p>
                        {faDateTime(test.at)} {test.ok ? <Badge tone="ok">موفق</Badge> : <Badge tone="bad">ناموفق</Badge>}
                    </p>
                )}
                {test.results.length > 0 && (
                    <ul className="grid gap-1 text-[13px]">
                        {test.results.map((r) => (
                            <li key={r.ref}>
                                {r.ok ? (
                                    <StatusDot tone="ok">{r.label}: آخرین پشتیبان کامل باز شد و {faNum(r.filesChecked)} فایل آن با نشانهٔ خودش خواند.</StatusDot>
                                ) : (
                                    <StatusDot tone="bad">{r.label}: {r.problems[0] ?? 'ناموفق'}</StatusDot>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
                <p className="text-[13px] leading-6 text-muted">هر هفته ساعت {faNum(test.hour)} آخرین پشتیبان کامل از هر محل خوانده و باز می‌شود تا مطمئن شوید در روز مبادا بازگردانی ممکن است. اگر ناموفق باشد به مدیر مطب خبر داده می‌شود.</p>
            </div>
            <div className="mt-4 flex justify-end">
                <button type="button" className="btn-ghost" onClick={() => router.post(route('settings.backup.test'), {}, { preserveScroll: true })}><ShieldCheck size={18} />آزمایش بازگردانی</button>
            </div>
        </Card>
    );
}

const EMPTY_CHOICE: Choice = { sets: {}, files: true };

/** «بکاپ موردی»: which lists, with which filters, now, as a ZIP, or saved with a schedule; and the saved ones. */
function FilteredCard({ options, saved, isOwner, hour }: { options: FilterOptions; saved: SavedFilter[]; isOwner: boolean; hour: number }) {
    const [choice, setChoice] = useState<Choice>(EMPTY_CHOICE);
    const [editing, setEditing] = useState<SavedFilter | null>(null);
    const [saving, setSaving] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const chosen = Object.keys(choice.sets).length > 0;
    const download = useMemo(() => `${route('settings.export.download')}?choice=${encodeURIComponent(JSON.stringify(choice))}`, [choice]);
    const toggleSet = (key: SetKey, on: boolean) => {
        const sets = { ...choice.sets };
        if (on) sets[key] = {};
        else delete sets[key];
        setChoice({ ...choice, sets });
    };
    const setFilter = (key: SetKey, name: string, value: string) => setChoice({ ...choice, sets: { ...choice.sets, [key]: { ...choice.sets[key], [name]: value } } });
    const runNow = (payload: { choice?: Choice; filter?: number }) =>
        router.post(route('settings.backup.filtered'), payload as never, { preserveScroll: true, onError: (e) => setProblem(Object.values(e)[0] ?? null), onSuccess: () => setProblem(null) });
    return (
        <Card title="بکاپ موردی">
            <p className="text-[14px] leading-7">فقط بخشی از اطلاعات را جدا پشتیبان بگیرید، مثلاً بیماران یک برچسب یا نوبت‌های یک ماه. هر مورد با چیزهایی که به آن وابسته است (مثلاً نوبت با بیمار و نوع نوبتش) گرفته می‌شود.</p>
            <p className="mt-2 rounded-xl bg-sun px-3 py-2 text-[13px]">بکاپ موردی <strong>جای پشتیبان کامل را نمی‌گیرد</strong>: بازگرداندن کل مطب فقط از پشتیبان کامل ممکن است. بکاپ‌های موردی ۳۰ روز نگه داشته می‌شوند.</p>
            <div className="mt-4 grid gap-3">
                {options.sets.map((set) => {
                    const on = !!choice.sets[set.key];
                    return (
                        <div key={set.key} className="rounded-xl border border-line p-3">
                            <Toggle checked={on} onChange={(v) => toggleSet(set.key, v)} label={set.label} />
                            {on && set.filters.length > 0 && (
                                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                                    {set.filters.map((f) => (
                                        <FilterInput key={f.key} def={f} values={choice.sets[set.key] ?? {}} clinicians={options.clinicians} onChange={(name, value) => setFilter(set.key, name, value)} />
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })}
                <Toggle checked={choice.files} onChange={(v) => setChoice({ ...choice, files: v })} label="عکس‌ها و مدارک هم گرفته شود" />
            </div>
            {problem && <p className="mt-2 text-[13px] text-bad">{problem}</p>}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
                {editing && <button type="button" className="btn-ghost" onClick={() => { setEditing(null); setChoice(EMPTY_CHOICE); }}>انصراف از ویرایش</button>}
                <button type="button" className="btn-ghost" disabled={!chosen} onClick={() => setSaving(true)}><Save size={18} />{editing ? `ذخیرهٔ «${editing.name}»` : 'ذخیرهٔ فیلتر'}</button>
                {isOwner && (chosen ? <a href={download} className="btn-ghost"><Download size={18} />دانلود ZIP</a> : <button type="button" className="btn-ghost" disabled><Download size={18} />دانلود ZIP</button>)}
                <button type="button" className="btn-primary" disabled={!chosen} onClick={() => runNow({ choice })}><Play size={18} />همین حالا بکاپ بگیر</button>
            </div>
            {saving && <SaveFilterModal choice={choice} editing={editing} schedules={options.schedules} hour={hour} onClose={() => setSaving(false)} onSaved={() => { setSaving(false); setEditing(null); setChoice(EMPTY_CHOICE); }} />}
            {saved.length > 0 && (
                <div className="mt-5 border-t border-line pt-4">
                    <h3 className="mb-2 font-medium">فیلترهای ذخیره‌شده</h3>
                    <ul className="divide-y divide-line">
                        {saved.map((f) => (
                            <li key={f.id} className="flex flex-wrap items-center gap-2 py-3 text-[14px]">
                                <span className="min-w-0 flex-1">
                                    <span className="block font-medium">{f.name} <Badge>{options.schedules[f.schedule]}</Badge></span>
                                    <span className="block text-[13px] text-muted">{f.description.join(' · ')}</span>
                                    {f.lastRunAt && <span className="block text-[13px] text-muted">آخرین اجرای خودکار: {faDateTime(f.lastRunAt)}</span>}
                                </span>
                                <button type="button" className="btn-ghost min-h-10" onClick={() => runNow({ filter: f.id })}><Play size={16} />اجرا</button>
                                {isOwner && <a className="btn-ghost min-h-10" href={`${route('settings.export.download')}?filter=${f.id}`}><Download size={16} />ZIP</a>}
                                <button type="button" className="btn-ghost min-h-10" onClick={() => { setEditing(f); setChoice(f.choice); }}><Pencil size={16} />ویرایش</button>
                                <button
                                    type="button"
                                    className="btn-ghost min-h-10"
                                    onClick={async () => {
                                        if (await ask(`فیلتر «${f.name}» حذف شود؟ بکاپ‌هایی که با آن گرفته شده‌اند می‌مانند.`, { ok: 'حذف' })) router.delete(route('settings.backup.filters.destroy', f.id), { preserveScroll: true });
                                    }}
                                >
                                    <Trash2 size={16} />حذف
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </Card>
    );
}

/** One filter of a list, drawn by its kind (the list's own filter, from its dataset). */
function FilterInput({ def, values, clinicians, onChange }: { def: FilterDef; values: Record<string, string>; clinicians: FilterOptions['clinicians']; onChange: (name: string, value: string) => void }) {
    if (def.kind === 'date_range') {
        return (
            <>
                <Field label={`${def.label}: از`}><JalaliDateInput optional value={values[`${def.key}_from`] ?? ''} onChange={(v) => onChange(`${def.key}_from`, v)} /></Field>
                <Field label={`${def.label}: تا`}><JalaliDateInput optional value={values[`${def.key}_to`] ?? ''} onChange={(v) => onChange(`${def.key}_to`, v)} /></Field>
            </>
        );
    }
    const value = values[def.key] ?? '';
    if (def.kind === 'bool') return <Toggle checked={value === '1'} onChange={(v) => onChange(def.key, v ? '1' : '')} label={def.label} />;
    if (def.kind === 'date') return <Field label={def.label}><JalaliDateInput optional value={value} onChange={(v) => onChange(def.key, v)} /></Field>;
    if (def.kind === 'enum' || def.kind === 'staff') {
        const entries = def.kind === 'staff' ? clinicians.map((c) => [String(c.id), c.name] as const) : Object.entries(def.options ?? {});
        return (
            <Field label={def.label}>
                <select className="input" value={value} onChange={(e) => onChange(def.key, e.target.value)}>
                    <option value="">همه</option>
                    {entries.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
            </Field>
        );
    }
    return <Field label={def.label}><input className="input" value={value} onChange={(e) => onChange(def.key, e.target.value)} /></Field>;
}

/** Saves the current choice as a new filter or over the one being edited, with a name and a schedule. */
function SaveFilterModal({ choice, editing, schedules, hour, onClose, onSaved }: { choice: Choice; editing: SavedFilter | null; schedules: Record<Schedule, string>; hour: number; onClose: () => void; onSaved: () => void }) {
    const form = useForm({ name: editing?.name ?? '', schedule: (editing?.schedule ?? 'none') as Schedule });
    form.transform((v) => ({ ...v, choice }));
    const save = () => {
        const opts = { preserveScroll: true, onSuccess: onSaved };
        if (editing) form.put(route('settings.backup.filters.update', editing.id), opts);
        else form.post(route('settings.backup.filters.store'), opts);
    };
    const errors = form.errors as Record<string, string>;
    return (
        <Modal open onClose={onClose} title={editing ? 'ذخیرهٔ فیلتر' : 'فیلتر تازه'}>
            <div className="grid gap-3">
                <Field label="نام" error={errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} placeholder="مثلاً بیماران ویژه" /></Field>
                <ChoiceCards options={(Object.keys(schedules) as Schedule[]).map((k) => ({ value: k, label: schedules[k] }))} value={form.data.schedule} onChange={(v) => form.setData('schedule', v as Schedule)} size="sm" />
                {form.data.schedule !== 'none' && <p className="text-[13px] text-muted">بعد از پشتیبان کامل شبانه، حدود ساعت {faNum(hour)}، گرفته می‌شود.</p>}
                {errors.sets && <p className="text-[13px] text-bad">{errors.sets}</p>}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={save}><Save size={18} />ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
