/**
 * Settings → «دستگاه‌های مطب» (phase 11.1, decisions/0116): the clinic's bridge programs. Each has
 * a key, shown once when made, and what it may do (card reader, scanner folder). A lost or old key
 * is revoked here; the bridge then stops at once.
 */
import { router, useForm, usePage } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, ChoiceCards, EmptyState, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime } from '@/lib/format';
import { Copy, DeviceDesktop } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Device { id: number; name: string; abilities: string[]; created_at: string; last_seen_at: string | null; revoked_at: string | null }

export default function Devices({ devices, abilities }: { devices: Device[]; abilities: Record<string, string> }) {
    const { flash } = usePage<SharedProps>().props;
    const form = useForm({ name: '', abilities: ['pos'] as string[] });
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        if (!flash.device_key) return;
        await navigator.clipboard.writeText(flash.device_key);
        setCopied(true);
    };
    const revoke = (d: Device) => router.delete(route('settings.devices.destroy', d.id), { preserveScroll: true });
    return (
        <AppLayout title="دستگاه‌های مطب">
            <PageHeader title="دستگاه‌های مطب" subtitle="«پل مطب» برنامهٔ کوچکی روی رایانهٔ پذیرش است که کارت‌خوان را به مطب وصل می‌کند و فایل‌های پوشهٔ اسکنر را به «مدارک بی‌پرونده» می‌فرستد. پل همیشه خودش به مطب وصل می‌شود؛ لازم نیست چیزی در شبکهٔ مطب باز شود." />
            {flash.device_key && (
                <Card title="کد اتصال دستگاه تازه" className="mb-4">
                    <p className="mb-2 text-[13px] text-muted">این کد اتصال را همین حالا در پل مطب وارد کنید. دوباره نشان داده نمی‌شود و در مطب هم نگه داشته نمی‌شود.</p>
                    <div className="flex flex-wrap items-center gap-2">
                        <code className="ltr select-all break-all rounded bg-canvas px-2 py-1 text-[13px]">{flash.device_key}</code>
                        <button type="button" className="btn-ghost text-[13px]" onClick={copy}><Copy size={16} />{copied ? 'کپی شد' : 'کپی'}</button>
                    </div>
                </Card>
            )}
            <Card title="دستگاه تازه" className="mb-4">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="نام" error={form.errors.name}><input className="input" placeholder="رایانهٔ پذیرش" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                    <Field label="چه کاری انجام دهد" error={form.errors.abilities}><ChoiceCards size="sm" columns={2} multiple value={form.data.abilities} onChange={(v: string[]) => form.setData('abilities', v)} options={Object.entries(abilities).map(([value, label]) => ({ value, label }))} /></Field>
                </div>
                <div className="mt-4 flex justify-end"><button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('settings.devices.store'), { preserveScroll: true, onSuccess: () => form.reset() })}>ساخت کد اتصال</button></div>
            </Card>
            <Card title="دستگاه‌ها" padded={false}>
                {!devices.length ? <EmptyState title="هنوز دستگاهی نیست" /> : (
                    <ul className="divide-y divide-line">
                        {devices.map((d) => (
                            <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                                <DeviceDesktop size={18} className="text-muted" />
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium">{d.name} {d.abilities.map((a) => <Badge key={a}>{abilities[a] ?? a}</Badge>)}</p>
                                    <p className="text-muted">{d.revoked_at ? `باطل‌شده ${faDateTime(d.revoked_at)}` : d.last_seen_at ? `آخرین تماس ${faDateTime(d.last_seen_at)}` : 'هنوز وصل نشده'}</p>
                                </div>
                                {!d.revoked_at && <button type="button" className="btn-ghost text-[13px] text-bad" onClick={() => revoke(d)}>ابطال کد اتصال</button>}
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
        </AppLayout>
    );
}
