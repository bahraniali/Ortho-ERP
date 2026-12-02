/**
 * «اتصال به ارتو» (decisions/0026, 0039): where to make the key (the clinic's own «ارتو» →
 * «اتصال نرم‌افزار», which saves the webhook secret here by itself), the clinic's address and the
 * secret for a key made elsewhere, and with which clinician Ortho.ir's first visits are booked
 * (decisions/0309). Below, the visits Ortho.ir has sent and whether each is in the calendar, or why
 * not. The secret is never shown back: the page only says whether one is saved.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Field, PageHeader, PasswordInput, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDateTime } from '@/lib/format';
import { Copy, Plug, Save } from '@/lib/icons';

interface Connection { webhook_url: string; connected: boolean; clinician_id: number | null }
interface Visit { id: number; name: string; phone: string | null; starts_at: string | null; status: string; lead_id: number | null; appointment_id: number | null; block_id: number | null; conflict: string | null }

/** Ortho.ir's visit statuses, in the clinic's words. */
const STATUS: Record<string, { label: string; tone: 'gray' | 'brand' | 'ok' | 'bad' | 'warn' }> = {
    pending_payment: { label: 'منتظر پرداخت', tone: 'warn' },
    requested: { label: 'درخواست', tone: 'brand' },
    confirmed: { label: 'تأییدشده', tone: 'ok' },
    rescheduled: { label: 'جابه‌جاشده', tone: 'brand' },
    completed: { label: 'انجام‌شده', tone: 'gray' },
    cancelled: { label: 'لغوشده', tone: 'bad' },
    no_show: { label: 'نیامد', tone: 'bad' },
};

export default function OrthoIrSettings({ connection, visits, clinicians }: { connection: Connection; visits: Visit[]; clinicians: { id: number; name: string }[] }) {
    return (
        <AppLayout title="اتصال به ارتو">
            <PageHeader title="اتصال به ارتو" subtitle="نوبت‌های مشاورهٔ اولی که بیماران در ortho.ir می‌گیرند، به متقاضیان و تقویم مطب می‌آیند" />
            <div className="grid max-w-2xl gap-5">
                <AddressCard url={connection.webhook_url} />
                <ConnectCard connection={connection} clinicians={clinicians} />
                <VisitsCard visits={visits} />
            </div>
        </AppLayout>
    );
}

function AddressCard({ url }: { url: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <Card title="۱. یک کلید با نشانی مطب بسازید">
            <p className="text-[14px] leading-7 text-muted">
                در <Link href={route('ortho_ir.keys')} className="font-medium text-brand-700 hover:underline">ارتو ← اتصال نرم‌افزار</Link> یک کلید بسازید. نشانی همین مطب خودش در «نشانی وب‌هوک» گذاشته می‌شود و رمز امضا هم خودکار اینجا ذخیره می‌شود؛ چیزی را لازم نیست کپی کنید.
            </p>
            {!url.startsWith('https://') && <p className="mt-2 text-[13px] text-warn">نشانی این مطب https نیست؛ ارتو فقط به نشانی‌های https می‌فرستد. از پشتیبانی بخواهید مطب را روی https بیاورد.</p>}
            <p className="mt-3 text-[13px] text-muted">اگر کلید را جای دیگری ساخته‌اید، این نشانی را در «آدرس وب‌هوک» آن بگذارید و رمزی را که ارتو یک‌بار نشان داد (با whsec_ شروع می‌شود) در کادر پایین وارد کنید.</p>
            <div className="mt-3 flex items-center gap-2">
                <input className="input ltr flex-1 font-mono text-left text-[12px]" readOnly value={url} onFocus={(e) => e.target.select()} />
                <button type="button" className="btn-ghost min-h-10" onClick={() => navigator.clipboard?.writeText(url).then(() => setCopied(true))}>
                    <Copy size={16} />{copied ? 'کپی شد' : 'کپی'}
                </button>
            </div>
        </Card>
    );
}

function ConnectCard({ connection, clinicians }: { connection: Connection; clinicians: { id: number; name: string }[] }) {
    const form = useForm({ webhook_secret: '', clinician_id: connection.clinician_id ? String(connection.clinician_id) : '' });
    form.transform((d) => ({ webhook_secret: d.webhook_secret || null, clinician_id: d.clinician_id ? Number(d.clinician_id) : null }));
    const save = () => form.put(route('settings.ortho_ir.update'), { preserveScroll: true, onSuccess: () => form.setData('webhook_secret', '') });
    const disconnect = async () => {
        if (await ask('اتصال به ارتو قطع شود؟ نشانی فعلی از کار می‌افتد و برای وصل دوباره باید نشانی تازه را در ارتو بگذارید.', { ok: 'قطع اتصال', danger: true }))
            router.delete(route('settings.ortho_ir.destroy'), { preserveScroll: true });
    };
    return (
        <Card title="۲. پزشک و رمز اتصال">
            <p className="mb-3">{connection.connected ? <StatusDot tone="ok">وصل است</StatusDot> : <StatusDot tone="bad">هنوز وصل نیست</StatusDot>}</p>
            <div className="grid gap-4">
                <Field label="رمز اتصال" error={form.errors.webhook_secret} hint={connection.connected ? 'خالی بگذارید تا رمز ذخیره‌شده بماند.' : undefined}>
                    <PasswordInput placeholder="whsec_…" autoComplete="off" value={form.data.webhook_secret} onChange={(v) => form.setData('webhook_secret', v.trim())} />
                </Field>
                <Field label="وقت کدام پزشک گرفته شود؟" error={form.errors.clinician_id} hint="هر ویزیت ارتو نوبت مشاوره‌ای در تقویم این پزشک می‌شود؛ اگر آن ساعت پر باشد، برای پذیرش کار ساخته می‌شود. بدون انتخاب، پذیرش هر ویزیت را خودش نوبت می‌دهد.">
                    <select className="input" value={form.data.clinician_id} onChange={(e) => form.setData('clinician_id', e.target.value)}>
                        <option value="">— پذیرش نوبت بدهد —</option>
                        {clinicians.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                </Field>
            </div>
            <div className="mt-4 flex flex-wrap justify-between gap-2">
                {connection.connected ? <button type="button" className="btn-ghost text-bad" onClick={disconnect}><Plug size={18} />قطع اتصال</button> : <span />}
                <button type="button" className="btn-primary" disabled={form.processing || (!connection.connected && !form.data.webhook_secret)} onClick={save}>
                    <Save size={18} />ذخیره
                </button>
            </div>
        </Card>
    );
}

function VisitsCard({ visits }: { visits: Visit[] }) {
    return (
        <Card title="ویزیت‌های ارتو" padded={visits.length === 0}>
            {visits.length === 0 ? (
                <EmptyState title="هنوز ویزیتی از ارتو نیامده است">پس از اتصال، هر نوبتی که بیماران در ortho.ir بگیرند اینجا و در «متقاضیان» دیده می‌شود.</EmptyState>
            ) : (
                <ul className="divide-y divide-line">
                    {visits.map((v) => {
                        const s = STATUS[v.status] ?? { label: v.status, tone: 'gray' as const };
                        return (
                            <li key={v.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                                <div className="min-w-0 flex-1">
                                    <div className="font-medium">{v.lead_id ? <Link href={route('leads.show', v.lead_id)} className="hover:underline">{v.name}</Link> : v.name}</div>
                                    <div className="text-[12px] text-muted">{v.starts_at ? faDateTime(v.starts_at) : 'بدون ساعت'}{v.phone && <span className="ltr ms-2 inline-block">{v.phone}</span>}</div>
                                    <CalendarState v={v} />
                                </div>
                                <Badge tone={s.tone}>{s.label}</Badge>
                            </li>
                        );
                    })}
                </ul>
            )}
        </Card>
    );
}

/** Whether the visit is in the clinic's calendar (decisions/0309): booked, still held by a block from before, or why not. */
function CalendarState({ v }: { v: Visit }) {
    if (v.appointment_id) return <div className="text-[12px] text-ok">در تقویم مطب ثبت شد</div>;
    if (v.block_id) return <div className="text-[12px] text-muted">وقت پزشک بسته است (پیش از نوبت‌دهی خودکار)</div>;
    if (v.conflict) return <div className="text-[12px] text-warn">در تقویم ثبت نشد: {v.conflict}</div>;
    return null;
}
