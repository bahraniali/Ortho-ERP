/**
 * «نسخهٔ ابری» (decisions/0358): what this server is (only the clinic server, the clinic server with a
 * cloud copy, or that cloud copy) and how the copy keeps up. On a clinic server the owner activates the cloud
 * copy here with the mirror's address and its one-time code, and deactivates it (activate-cloud, decisions/0366).
 */
import { router, useForm, usePage } from '@inertiajs/react';
import type { ReactNode } from 'react';
import { Card, Field, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDateTime, faNum } from '@/lib/format';
import { Globe } from '@/lib/icons';
import type { ClinicMode, SharedProps } from '@/types';

/** The clinic mode in the words the owner reads (decisions/0358); here, its only reader, so the first page does not carry it. */
const CLINIC_MODE_LABELS: Record<ClinicMode, string> = {
    standalone: 'فقط سرور مطب',
    primary: 'سرور مطب + نسخهٔ ابری',
    mirror: 'نسخهٔ ابری (آینهٔ مطب)',
    cloud: 'نسخهٔ ابری',
};

type LinkState = 'pairing' | 'snapshot' | 'live' | 'paused' | 'off';

/** server/src/domain/edition/status.ts `SyncStatusView`. */
interface SyncStatus {
    mode: ClinicMode;
    link: { peerUrl: string | null; state: LinkState; pairedAt: string | null } | null;
    changes: { pushedThrough: number; appliedThrough: number; pendingRows: number; lastSuccessAt: string | null; lagSeconds: number | null; failures: number; lastError: string | null } | null;
    files: { pending: number; pendingBytes: number; lastSentAt: string | null } | null;
    commands: { pending: number } | null;
    snapshot: { phase: string; tablesDone: number; tablesTotal: number; rowsSent: number } | null;
}

const MODE_HINTS: Record<ClinicMode, string> = {
    standalone: 'همهٔ داده‌های مطب فقط روی سرور مطب است و کار مطب به اینترنت وابسته نیست.',
    primary: 'داده‌ها روی سرور مطب ثبت می‌شوند و نسخهٔ ابری از روی آن به‌روز می‌ماند.',
    mirror: 'این سرور نسخهٔ ابری یک مطب است: داده‌ها از سرور مطب می‌رسند و هر تغییر از راه سرور مطب ثبت می‌شود.',
    cloud: 'مطب روی نسخهٔ ابری کار می‌کند.',
};

const LINK_STATES: Record<LinkState, { label: string; tone: 'ok' | 'warn' | 'bad' | 'idle' | 'brand' }> = {
    pairing: { label: 'در حال اتصال', tone: 'brand' },
    snapshot: { label: 'در حال بارگذاری اولیه', tone: 'brand' },
    live: { label: 'همگام', tone: 'ok' },
    paused: { label: 'متوقف', tone: 'warn' },
    off: { label: 'خاموش', tone: 'idle' },
};

/** «۳ دقیقه»-style age; under a minute reads as «کمتر از یک دقیقه». */
function age(seconds: number | null): string {
    if (seconds === null) return '—';
    if (seconds < 60) return 'کمتر از یک دقیقه';
    if (seconds < 3600) return `${faNum(Math.floor(seconds / 60))} دقیقه`;
    if (seconds < 86400) return `${faNum(Math.floor(seconds / 3600))} ساعت`;
    return `${faNum(Math.floor(seconds / 86400))} روز`;
}

const megabytes = (bytes: number) => `${faNum(Math.ceil(bytes / 1024 ** 2))} مگابایت`;

export default function CloudSettings({ status, linkError }: { status: SyncStatus; linkError: string | null }) {
    const mirror = status.mode === 'mirror';
    const { deployment } = usePage<SharedProps>().props;
    const desktop = deployment.edition === 'desktop';
    return (
        <AppLayout title="نسخهٔ ابری">
            <PageHeader title="نسخهٔ ابری" subtitle="حالت این سرور و همگام‌سازی سرور مطب با نسخهٔ ابری" />
            <div className="grid max-w-2xl gap-5">
                <Card title="حالت این سرور">
                    <p className="font-medium">{CLINIC_MODE_LABELS[status.mode]}</p>
                    <p className="mt-2 text-[14px] leading-7 text-muted">{MODE_HINTS[status.mode]}</p>
                </Card>
                {status.link ? (
                    <Card title="همگام‌سازی">
                        <dl className="grid gap-3 text-[14px]">
                            <Row label="وضعیت"><StatusDot tone={LINK_STATES[status.link.state].tone}>{LINK_STATES[status.link.state].label}</StatusDot></Row>
                            {status.link.peerUrl && <Row label="نشانی نسخهٔ ابری"><span dir="ltr">{status.link.peerUrl}</span></Row>}
                            <Row label="اتصال از">{faDateTime(status.link.pairedAt)}</Row>
                            {status.changes && <ChangeRows changes={status.changes} mirror={mirror} />}
                            {status.files && <Row label="فایل‌های در صف ارسال">{status.files.pending ? `${faNum(status.files.pending)} فایل، ${megabytes(status.files.pendingBytes)}` : 'هیچ'}</Row>}
                            {status.commands && <Row label="درخواست‌های رسیده از نسخهٔ ابری در انتظار">{faNum(status.commands.pending)}</Row>}
                            {status.snapshot && status.link.state === 'snapshot' && (
                                <Row label="بارگذاری اولیه">{`${faNum(status.snapshot.tablesDone)} از ${faNum(status.snapshot.tablesTotal)} جدول، ${faNum(status.snapshot.rowsSent)} ردیف`}</Row>
                            )}
                            {linkError && (
                                <Row label="آخرین خطا">
                                    <span className="text-[13px] text-muted" dir="auto">{linkError}</span>
                                </Row>
                            )}
                        </dl>
                    </Card>
                ) : (
                    <Card title="همگام‌سازی">
                        <p className="text-[14px] leading-7 text-muted">{mirror ? 'این نسخهٔ ابری هنوز به سرور مطبی وصل نشده است.' : 'نسخهٔ ابری برای این مطب فعال نشده است.'}</p>
                    </Card>
                )}
                {desktop && status.mode === 'standalone' && <ActivateCard />}
                {desktop && status.mode === 'primary' && <DeactivateCard />}
            </div>
        </AppLayout>
    );
}

/** The mirror's address and the one-time code the cloud operator gave; the server pairs, then copies everything. */
function ActivateCard() {
    const form = useForm({ url: '', code: '' });
    const submit = () => form.post(route('settings.cloud.activate'), { preserveScroll: true, onSuccess: () => form.reset() });
    return (
        <Card title="فعال‌سازی نسخهٔ ابری">
            <p className="mb-4 text-[14px] leading-7 text-muted">
                با نسخهٔ ابری، پزشک و بیماران از بیرون مطب هم به داده‌ها دسترسی دارند و نسخهٔ ابری پشتیبان دوم داده‌ها می‌شود. داده‌ها همچنان فقط روی سرور مطب ثبت می‌شوند. نشانی و کد یک‌بارمصرف را پشتیبانی ارتو می‌دهد. بعد از اتصال، همهٔ داده‌ها و فایل‌ها یک بار فرستاده می‌شوند (بسته به حجم، از چند دقیقه تا چند ساعت) و از آن پس هر تغییر چند ثانیه بعد می‌رسد.
            </p>
            <div className="grid gap-4">
                <Field label="نشانی نسخهٔ ابری" error={form.errors.url}>
                    <input className="input ltr text-left" dir="ltr" placeholder="https://clinic.example.ir" autoComplete="off" value={form.data.url} onChange={(e) => form.setData('url', e.target.value)} />
                </Field>
                <Field label="کد اتصال" error={form.errors.code} hint="۱۲ نویسه، مثل ABCD-EFGH-JKMN؛ یک روز اعتبار دارد.">
                    <input className="input ltr text-left font-mono" dir="ltr" placeholder="XXXX-XXXX-XXXX" autoComplete="off" value={form.data.code} onChange={(e) => form.setData('code', e.target.value.toUpperCase())} />
                </Field>
                <div>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.url || !form.data.code} onClick={submit}>
                        <Globe size={18} />{form.processing ? 'در حال اتصال…' : 'فعال‌سازی نسخهٔ ابری'}
                    </button>
                </div>
            </div>
        </Card>
    );
}

/** Stops the cloud copy; every row and file stays on the clinic server. */
function DeactivateCard() {
    const { errors } = usePage<SharedProps & { errors: Record<string, string> }>().props;
    const deactivate = async () => {
        if (await ask('نسخهٔ ابری غیرفعال شود؟ از این پس تغییرها به نسخهٔ ابری نمی‌رسد و بیماران از بیرون مطب به آن دسترسی ندارند. داده‌های سرور مطب دست نمی‌خورد. برای وصل دوباره، کد اتصال تازه لازم است.', { ok: 'غیرفعال‌سازی', danger: true }))
            router.post(route('settings.cloud.deactivate'), {}, { preserveScroll: true });
    };
    return (
        <Card title="غیرفعال‌سازی نسخهٔ ابری">
            <p className="mb-3 text-[14px] leading-7 text-muted">با غیرفعال‌سازی، سرور مطب دوباره تنها نسخهٔ داده‌هاست و همهٔ داده‌ها و فایل‌ها روی آن می‌ماند.</p>
            {errors?.cloud && <p className="mb-3 text-[13px] text-bad">{errors.cloud}</p>}
            <button type="button" className="btn-ghost text-bad" onClick={deactivate}>غیرفعال‌سازی</button>
        </Card>
    );
}

function ChangeRows({ changes, mirror }: { changes: NonNullable<SyncStatus['changes']>; mirror: boolean }) {
    return (
        <>
            {mirror ? (
                <Row label="آخرین تغییر رسیده">{changes.lagSeconds === null ? '—' : `${age(changes.lagSeconds)} پیش`}</Row>
            ) : (
                <>
                    <Row label="تغییرهای در صف ارسال">{changes.pendingRows ? `${faNum(changes.pendingRows)} (قدیمی‌ترین: ${age(changes.lagSeconds)} پیش)` : 'هیچ'}</Row>
                    <Row label="آخرین ارسال موفق">{faDateTime(changes.lastSuccessAt)}</Row>
                </>
            )}
            {changes.failures > 0 && (
                <Row label="خطا">
                    <StatusDot tone="bad">{`${faNum(changes.failures)} تلاش ناموفق پشت‌سرهم`}</StatusDot>
                    {changes.lastError && <span className="mt-1 block text-[13px] text-muted" dir="auto">{changes.lastError}</span>}
                </Row>
            )}
        </>
    );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <dt className="text-muted">{label}</dt>
            <dd className="min-w-0 text-end">{children}</dd>
        </div>
    );
}
