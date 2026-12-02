/**
 * Settings → «تلفن مطب» (decisions/0139): the clinic's Telefonchy line. The manager pastes the
 * web-service token once (it is checked with Telefonchy and kept sealed on the server, never shown
 * again), picks the service, and gives each person their extension; «تماس» then rings that person's
 * own phone first. The webhook address (decisions/0140) is pasted into Telefonchy's «CDR» event so
 * every finished call, and every missed one, reaches the clinic.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, ChoiceCards, EmptyState, Field, PageHeader, PasswordInput } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { toLatinDigits, toPersianDigits } from '@/lib/format';
import { Copy, Phone, Save } from '@/lib/icons';

interface Props {
    connected: boolean;
    service_id: string | null;
    services: Array<{ id: string; name: string; extens: string[] }>;
    error: string | null;
    staff: Array<{ id: number; name: string; role: string; phone_exten: string | null }>;
    hook_url: string | null;
}

export default function Telephony({ connected, service_id, services, error, staff, hook_url }: Props) {
    const form = useForm({ token: '', service_id: service_id ?? '' });
    const extens = services.find((s) => s.id === service_id)?.extens ?? [];
    return (
        <AppLayout title="تلفن مطب">
            <PageHeader title="تلفن مطب" subtitle="اتصال به تلفنچی: با «تماس» در پرونده یا متقاضی، اول تلفن داخلی خود شما زنگ می‌خورد و بعد شمارهٔ بیمار گرفته می‌شود." />
            <div className="grid gap-4 lg:grid-cols-2">
                <Card title={<span className="flex items-center gap-2"><Phone size={16} />تلفنچی {connected ? <Badge tone="ok">وصل</Badge> : <Badge>وصل نیست</Badge>}</span>}>
                    <div className="grid gap-4">
                        <Field label={connected ? 'رمز اتصال تازه (فقط اگر می‌خواهید عوضش کنید)' : 'رمز اتصال'} error={form.errors.token} hint="از پنل تلفنچی ← وب‌سرویس. روی سرور مطب رمزشده نگه داشته می‌شود و دیگر نشان داده نمی‌شود.">
                            <PasswordInput value={form.data.token} onChange={(v) => form.setData('token', v)} autoComplete="off" />
                        </Field>
                        {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
                        {services.length > 1 && (
                            <Field label="سرویس" error={form.errors.service_id}>
                                <ChoiceCards size="sm" columns={2} value={form.data.service_id} onChange={(v) => form.setData('service_id', v)} options={services.map((s) => ({ value: s.id, label: s.name }))} />
                            </Field>
                        )}
                        {hook_url && <HookUrl url={hook_url} />}
                        <div className="flex justify-end gap-2">
                            {connected && <button type="button" className="btn-ghost text-bad" onClick={() => router.delete(route('settings.telephony.destroy'), { preserveScroll: true })}>برداشتن اتصال</button>}
                            <button type="button" className="btn-primary" disabled={form.processing || (!connected && !form.data.token.trim())} onClick={() => form.put(route('settings.telephony.update'), { preserveScroll: true, onSuccess: () => form.setData('token', '') })}><Save size={16} />ذخیره</button>
                        </div>
                    </div>
                </Card>
                <Card title="داخلی هر نفر" padded={false}>
                    {!connected ? <EmptyState title="اول تلفنچی را وصل کنید." /> : (
                        <ul className="divide-y divide-line">
                            {staff.map((s) => <ExtenRow key={s.id} person={s} extens={extens} />)}
                        </ul>
                    )}
                </Card>
            </div>
        </AppLayout>
    );
}

/** The address for Telefonchy's «CDR» event; anyone holding it can post calls, so it is shown only here. */
function HookUrl({ url }: { url: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <Field label="نشانی رویداد پایان تماس (CDR)" hint="در پنل تلفنچی ← رویدادها ← «پایان تماس» این نشانی را بگذارید تا تماس‌های بی‌پاسخ، متقاضی و کار «تماس برگشتی» بسازند.">
            <div className="flex items-center gap-2">
                <code className="ltr select-all min-w-0 flex-1 truncate rounded-xl bg-canvas px-3 py-2 text-[12px]">{url}</code>
                <button type="button" className="btn-secondary shrink-0" onClick={async () => { await navigator.clipboard.writeText(url).catch(() => undefined); setCopied(true); }}><Copy size={16} />{copied ? 'کپی شد' : 'کپی'}</button>
            </div>
        </Field>
    );
}

/** One person's extension, saved when it changes. */
function ExtenRow({ person, extens }: { person: Props['staff'][number]; extens: string[] }) {
    const [value, setValue] = useState(person.phone_exten ?? '');
    const [error, setError] = useState<string>();
    const save = (v: string) => {
        if (v === (person.phone_exten ?? '')) return;
        router.put(route('settings.telephony.exten', person.id), { exten: v || null }, { preserveScroll: true, onError: (e) => setError(Object.values(e)[0]), onSuccess: () => setError(undefined) });
    };
    return (
        <li className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
            <span className="flex-1 font-medium">{person.name}</span>
            {extens.length ? (
                <select className="input w-32" value={value} onChange={(e) => { setValue(e.target.value); save(e.target.value); }} aria-label={`داخلی ${person.name}`}>
                    <option value="">—</option>
                    {extens.map((x) => <option key={x} value={x}>{toPersianDigits(x)}</option>)}
                </select>
            ) : (
                <input className="input ltr w-32" inputMode="numeric" value={value} onChange={(e) => setValue(toLatinDigits(e.target.value))} onBlur={() => save(value)} aria-label={`داخلی ${person.name}`} />
            )}
            {error && <span className="text-bad">{error}</span>}
        </li>
    );
}
