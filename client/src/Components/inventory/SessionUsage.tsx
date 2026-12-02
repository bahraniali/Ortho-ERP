/**
 * «مصرف از انبار» on a clinical session (phase 7.4, decisions/0096): what the session takes from stock
 * at the doctor's signature (from its actions, its visit's kit and hand entries) and the form for
 * «مصرف امروز». Once signed, a change here corrects the stock at once. At the unit a pack's barcode
 * adds it in one step (decisions/0121): a keyboard-style scanner types into the code field, or the
 * camera reads it where the browser can. A material with several brands shows a picker: the brand comes
 * from the defaults and the chair may switch it (decisions/0216).
 */
import { router, useForm } from '@inertiajs/react';
import { lazy, Suspense, useCallback, useState, type KeyboardEvent } from 'react';
import { Badge, Card, Field, NumberInput } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { Barcode, Camera, Plus, Trash2 } from '@/lib/icons';

// The camera reader is loaded on its first use, so a session page without it carries no code for it.
const BarcodeCamera = lazy(() => import('@/Components/rare/BarcodeCamera'));
/** True when this browser can read a barcode from the camera (BarcodeDetector). */
const cameraReads = () => typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

export interface SessionUsageProps {
    plan: Array<{ item_id: number; name: string; usage_unit: string; qty: number; source: 'action' | 'price' | 'kit' | 'manual'; brand?: { kind: string; picked: boolean; missing_default: string | null; options: Array<{ id: number; name: string }> } | null }>;
    extras: Array<{ id: number; name: string; qty: number; usage_unit: string; note: string | null }>;
    items: Array<{ id: number; name: string; usage_unit: string }>;
    sources: Record<string, string>;
}

const TONES = { action: 'brand', price: 'ok', kit: 'gray', manual: 'warn' } as const;

export default function SessionUsage({ sessionId, usage, signed }: { sessionId: number; usage: SessionUsageProps; signed: boolean }) {
    const form = useForm({ item_id: '' as number | '', qty: 1 as number | string, note: '' });
    const unit = usage.items.find((i) => i.id === form.data.item_id)?.usage_unit;
    const add = () => form.post(route('sessions.usage.store', sessionId), { preserveScroll: true, onSuccess: () => form.reset() });
    const [code, setCode] = useState('');
    const [camera, setCamera] = useState(false);
    const [scanError, setScanError] = useState<string | null>(null);
    // A pack's barcode names the item and its pack size; the server fills both (decisions/0121).
    const addScanned = useCallback((barcode: string) => {
        setCamera(false);
        router.post(route('sessions.usage.store', sessionId), { barcode }, {
            preserveScroll: true,
            onSuccess: () => setScanError(null),
            onError: (e) => setScanError(e.barcode ?? e.item_id ?? 'ثبت نشد.'),
        });
    }, [sessionId]);
    const onCodeKey = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key !== 'Enter' || !code.trim()) return;
        e.preventDefault();
        addScanned(code.trim());
        setCode('');
    };
    return (
        <Card title="مصرف از انبار">
            <p className="mb-3 text-[13px] text-muted">{signed ? 'این اقلام با امضای پزشک از انبار کم شد.' : 'این اقلام با امضای پزشک از انبار کم می‌شود.'}</p>
            {!usage.plan.length ? <p className="text-[13px] text-muted">هیچ قانون مصرفی به این جلسه نمی‌خورد.</p> : (
                <ul className="mb-4 grid gap-1.5 text-[13px]">
                    {usage.plan.map((l, i) => (
                        <li key={i} className="flex flex-wrap items-center justify-between gap-2">
                            <span className="flex flex-wrap items-center gap-2">
                                {/* Another brand of the same «نوع ماده» in one tap (decisions/0216). */}
                                {l.brand && usage.items.length > 0 ? (
                                    <select className="input min-h-9 w-auto py-1" aria-label={`برند ${l.brand.kind}`} value={l.item_id} onChange={(e) => router.post(route('sessions.brands.pick', sessionId), { item_id: Number(e.target.value) }, { preserveScroll: true })}>
                                        {l.brand.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                                    </select>
                                ) : l.name}
                                <Badge tone={TONES[l.source]}>{usage.sources[l.source]}</Badge>
                                {l.brand?.missing_default && <Badge tone="warn">{l.brand.missing_default} موجود نیست</Badge>}
                            </span>
                            <span className="font-medium">{faNum(l.qty)} {l.usage_unit}</span>
                        </li>
                    ))}
                </ul>
            )}
            {usage.extras.length > 0 && (
                <ul className="mb-4 grid gap-1 border-t border-line pt-3 text-[13px]">
                    {usage.extras.map((e) => (
                        <li key={e.id} className="flex items-center justify-between gap-2">
                            <span>{e.name} · {faNum(e.qty)} {e.usage_unit}{e.note ? ` · ${e.note}` : ''}</span>
                            {usage.items.length > 0 && <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label={`برداشتن ${e.name}`} onClick={() => router.delete(route('sessions.usage.destroy', e.id), { preserveScroll: true })}><Trash2 size={16} /></button>}
                        </li>
                    ))}
                </ul>
            )}
            {usage.items.length > 0 && (
                <div className="mb-3 grid gap-2">
                    <Field label="بارکد بسته" error={scanError ?? undefined} hint="با بارکدخوان بزنید یا بنویسید و Enter؛ یک بسته اضافه می‌شود.">
                        <div className="flex gap-2">
                            <span className="relative flex-1">
                                <Barcode size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-faint" />
                                <input className="input ltr ps-9" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={onCodeKey} aria-label="بارکد بسته" />
                            </span>
                            {cameraReads() && <button type="button" className="btn-secondary min-h-11" aria-pressed={camera} onClick={() => setCamera(!camera)}><Camera size={16} />دوربین</button>}
                        </div>
                    </Field>
                    {camera && <Suspense fallback={null}><BarcodeCamera onCode={addScanned} onClose={() => setCamera(false)} /></Suspense>}
                </div>
            )}
            {usage.items.length > 0 && (
                <div className="grid gap-3 sm:grid-cols-[2fr_1fr_2fr_auto] sm:items-end">
                    <Field label="مصرف امروز" error={form.errors.item_id}>
                        <select className="input" value={form.data.item_id} onChange={(e) => form.setData('item_id', e.target.value ? Number(e.target.value) : '')}>
                            <option value="">—</option>
                            {usage.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                        </select>
                    </Field>
                    <Field label={unit ? `مقدار (${unit})` : 'مقدار'} error={form.errors.qty}><NumberInput className="input" value={form.data.qty} onChange={(e) => form.setData('qty', e.target.value)} /></Field>
                    <Field label="توضیح (اختیاری)" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                    <button type="button" className="btn-secondary min-h-11" disabled={!form.data.item_id || form.processing} onClick={add}><Plus size={16} />افزودن</button>
                </div>
            )}
        </Card>
    );
}

