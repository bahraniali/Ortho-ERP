/**
 * «ارتو» → «اتصال نرم‌افزار» (decisions/0039): the practice's own PMS keys on Ortho.ir, made and
 * revoked from here since Ortho.ir's practice panel moved to the clinic. A key made for this
 * clinic's own address keeps its webhook secret in «اتصال به ارتو» by itself, so Ortho.ir's
 * bookings reach «متقاضیان» without copying anything. A key for another program (another address,
 * or none) shows the key and secret here once; the clinic never shows them again.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Field, StatusDot } from '@/Components/ui';
import OrthoIrShell, { type OrthoIrFrame, refusal } from '@/Components/OrthoIrShell';
import { ask } from '@/lib/confirm';
import { faDateTime } from '@/lib/format';
import { Copy, Key, Trash2 } from '@/lib/icons';

interface OrthoIrKey { id: string; name: string; prefix: string; webhookUrl: string | null; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }
/** The key just made, shown once: `saved` says its webhook secret went into «اتصال به ارتو». */
interface Issued { name: string; secret: string; webhook_secret: string | null; saved: boolean }

interface Props { ortho: OrthoIrFrame; keys?: OrthoIrKey[]; own_hook_url?: string | null; issued?: Issued | null }

export default function OrthoIrKeys({ ortho, keys, own_hook_url = null, issued = null }: Props) {
    return (
        <OrthoIrShell ortho={ortho} title="اتصال نرم‌افزار">
            {keys && (
                <div className="grid max-w-2xl gap-5">
                    {issued && <IssuedCard issued={issued} />}
                    <NewKeyCard ownHookUrl={own_hook_url} />
                    <KeysCard keys={keys} />
                </div>
            )}
        </OrthoIrShell>
    );
}

function NewKeyCard({ ownHookUrl }: { ownHookUrl: string | null }) {
    const form = useForm({ name: 'ارتو کلینیک', webhookUrl: ownHookUrl ?? '' });
    // Ortho.ir sends webhooks to https only; a clinic served over http cannot take them (go-live note in decisions/0039).
    const ownIsHttp = !!ownHookUrl && !ownHookUrl.startsWith('https://');
    return (
        <Card title="ساخت کد اتصال تازه">
            <p className="mb-3 text-[14px] leading-7 text-muted">
                با این کد اتصال، نرم‌افزار مطب نوبت‌های مشاورهٔ اولی را که بیماران در ortho.ir می‌گیرند می‌خواند و ارتو هر تغییر نوبت را به «نشانی وب‌هوک» می‌فرستد.
                {ownHookUrl && ' نشانی همین مطب از پیش گذاشته شده است تا نوبت‌ها به «متقاضیان» بیایند.'}
            </p>
            <div className="grid gap-4">
                <Field label="نام کد اتصال" error={form.errors.name} hint="برای اینکه بعداً بشناسیدش، مثلاً نام نرم‌افزار.">
                    <input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} />
                </Field>
                <Field label="نشانی وب‌هوک" error={form.errors.webhookUrl} hint={ownIsHttp ? 'نشانی این مطب https نیست و ارتو به آن نمی‌فرستد؛ از پشتیبانی بخواهید مطب را روی https بیاورد.' : 'خالی بگذارید اگر نرم‌افزار فقط نوبت‌ها را می‌خواند.'}>
                    <input className="input ltr text-left font-mono text-[13px]" inputMode="url" placeholder="https://…" value={form.data.webhookUrl} onChange={(e) => form.setData('webhookUrl', e.target.value.trim())} />
                </Field>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
                {refusal(form.errors) && <p className="text-bad">{refusal(form.errors)}</p>}
                <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('ortho_ir.keys.store'), { preserveScroll: true })}>
                    <Key size={18} />ساخت کد اتصال
                </button>
            </div>
        </Card>
    );
}

function IssuedCard({ issued }: { issued: Issued }) {
    return (
        <Card title={`کد اتصال «${issued.name}» ساخته شد`}>
            <p className="mb-3 text-[14px] leading-7 text-warn">این کد اتصال و رمز فقط همین یک‌بار نشان داده می‌شوند. اگر لازمشان دارید همین حالا کپی کنید؛ گم شدند، کد اتصال تازه بسازید.</p>
            <div className="grid gap-4">
                <SecretField label="کد اتصال" value={issued.secret} />
                {issued.webhook_secret &&
                    (issued.saved ? (
                        <p>
                            <StatusDot tone="ok">رمز اتصال در «اتصال به ارتو» ذخیره شد</StatusDot>
                            <span className="ms-2 text-[13px] text-muted">از این پس نوبت‌های ارتو به متقاضیان می‌آیند. <Link href={route('settings.ortho_ir')} className="text-brand-700 hover:underline">پزشک نوبت‌ها را آنجا انتخاب کنید.</Link></span>
                        </p>
                    ) : (
                        <SecretField label="رمز امضا" value={issued.webhook_secret} hint="نرم‌افزاری که وب‌هوک را می‌گیرد با این رمز امضای ارتو را بررسی می‌کند." />
                    ))}
            </div>
        </Card>
    );
}

function SecretField({ label, value, hint }: { label: string; value: string; hint?: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <Field label={label} hint={hint}>
            <div className="flex items-center gap-2">
                <input className="input ltr flex-1 text-left font-mono text-[12px]" readOnly value={value} aria-label={label} onFocus={(e) => e.target.select()} />
                <button type="button" className="btn-ghost min-h-10" onClick={() => navigator.clipboard?.writeText(value).then(() => setCopied(true))}>
                    <Copy size={16} />{copied ? 'کپی شد' : 'کپی'}
                </button>
            </div>
        </Field>
    );
}

function KeysCard({ keys }: { keys: OrthoIrKey[] }) {
    const revoke = async (k: OrthoIrKey) => {
        if (await ask(`کد اتصال «${k.name}» باطل شود؟ نرم‌افزاری که با آن کار می‌کند دیگر به ارتو دسترسی ندارد و وب‌هوک آن هم فرستاده نمی‌شود.`, { ok: 'باطل کردن', danger: true }))
            router.post(route('ortho_ir.keys.revoke', k.id), {}, { preserveScroll: true });
    };
    return (
        <Card title="کدهای اتصال" padded={keys.length === 0}>
            {keys.length === 0 ? (
                <EmptyState title="هنوز کد اتصالی نساخته‌اید" />
            ) : (
                <ul className="divide-y divide-line">
                    {keys.map((k) => (
                        <li key={k.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2 font-medium">
                                    {k.name}
                                    <span className="ltr font-mono text-[12px] text-muted">{k.prefix}…</span>
                                    {k.revokedAt ? <Badge tone="bad">باطل‌شده</Badge> : <Badge tone="ok">فعال</Badge>}
                                </div>
                                {k.webhookUrl && <div className="ltr truncate text-left font-mono text-[12px] text-muted">{k.webhookUrl}</div>}
                                <div className="text-[12px] text-faint">
                                    ساخته‌شده {faDateTime(k.createdAt)}
                                    {k.lastUsedAt ? ` · آخرین استفاده ${faDateTime(k.lastUsedAt)}` : ' · هنوز استفاده نشده'}
                                    {k.revokedAt && ` · باطل‌شده ${faDateTime(k.revokedAt)}`}
                                </div>
                            </div>
                            {!k.revokedAt && (
                                <button type="button" className="btn-ghost text-bad" aria-label={`باطل کردن ${k.name}`} onClick={() => revoke(k)}>
                                    <Trash2 size={18} />
                                </button>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}
