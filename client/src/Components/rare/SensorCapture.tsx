/**
 * «عکس از سنسور» on the record's documents tab (decisions/0338): pick the unit's computer (a bridge with «همگام‌سازی
 * پوشه») and the radiograph kind, then take the pictures with the sensor's own software; each image it saves comes
 * straight into this record. The card shows them arrive and closes the capture when done (it also closes itself after
 * 15 quiet minutes). Loaded on its button with the background file (lib/chunks.ts).
 */
import { router } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import { Card, Field, Modal } from '@/Components/ui';
import { getJson, JsonError, postJson } from '@/lib/http';
import { faNum } from '@/lib/format';
import { Check, Loader2, Scan } from '@/lib/icons';

interface Options { devices: Array<{ id: number; name: string; last_seen_at: string | null }>; kinds: Array<{ code: string; label: string }> }
interface Status { id: number; open: boolean; images: Array<{ id: number; name: string | null; document_id: number | null; error: string | null }> }

export default function SensorCaptureCard({ patientId }: { patientId: number }) {
    const [open, setOpen] = useState(false);
    return (
        <Card title={<span className="flex items-center gap-2"><Scan size={16} />عکس از سنسور</span>} actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => setOpen(true)}><Scan size={16} />شروع</button>}>
            <p className="text-[13px] text-muted">رادیوگرافی پری‌اپیکال یا بایت‌وینگ با سنسور یونیت: عکس‌هایی که نرم‌افزار سنسور ذخیره می‌کند، مستقیم در مدارک همین بیمار ثبت می‌شود.</p>
            {open && <Capture patientId={patientId} onClose={() => setOpen(false)} />}
        </Card>
    );
}

function Capture({ patientId, onClose }: { patientId: number; onClose: () => void }) {
    const [options, setOptions] = useState<Options | null>(null);
    const [device, setDevice] = useState<number | ''>('');
    const [kind, setKind] = useState('');
    const [status, setStatus] = useState<Status | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        getJson<Options>(route('patients.capture', patientId)).then((o) => {
            setOptions(o);
            setDevice(o.devices[0]?.id ?? '');
            setKind(o.kinds[0]?.code ?? '');
        }).catch(() => setError('فهرست رایانه‌ها خوانده نشد.'));
    }, [patientId]);
    // While the capture is open, the images arrive every few seconds from the bridge.
    useEffect(() => {
        if (!status?.open) return;
        const t = setInterval(() => getJson<Status>(route('captures.show', status.id)).then((s) => {
            if (s.images.length !== status.images.length) router.reload({ only: ['documents'] });
            setStatus(s);
        }).catch(() => undefined), 2500);
        return () => clearInterval(t);
    }, [status]);
    const start = async () => {
        setError(null);
        try {
            const { id } = await postJson<{ id: number }>(route('patients.capture.start', patientId), { device_id: device, kind });
            setStatus({ id, open: true, images: [] });
        } catch (e) {
            setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'شروع نشد.');
        }
    };
    const finish = async () => {
        if (status?.open) await postJson(route('captures.close', status.id), {}).catch(() => undefined);
        onClose();
    };
    const filed = status?.images.filter((i) => i.document_id).length ?? 0;
    return (
        <Modal open onClose={finish} title="عکس از سنسور">
            {!options ? <p className="flex items-center gap-2 text-[13px] text-muted">{error ?? <><Loader2 size={16} className="animate-spin" />…</>}</p> : !options.devices.length ? (
                <p className="text-[13px] leading-7">هنوز رایانه‌ای با «همگام‌سازی پوشه» نیست. «پل مطب» را روی رایانهٔ یونیت نصب کنید و در «تنظیمات ← دستگاه‌های مطب» کار «همگام‌سازی پوشه» را برایش بزنید؛ پوشهٔ پل همان پوشه‌ای است که نرم‌افزار سنسور عکس‌ها را در آن ذخیره می‌کند.</p>
            ) : !status ? (
                <div className="grid gap-4">
                    <Field label="رایانهٔ سنسور">
                        <select className="input" value={device} onChange={(e) => setDevice(Number(e.target.value))}>
                            {options.devices.map((d) => <option key={d.id} value={d.id}>{d.name}{d.last_seen_at ? '' : ' (هنوز وصل نشده)'}</option>)}
                        </select>
                    </Field>
                    <Field label="نوع عکس">
                        <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>{options.kinds.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</select>
                    </Field>
                    {error && <p className="text-[13px] text-bad">{error}</p>}
                    <div className="flex gap-2"><button type="button" className="btn-primary" onClick={start}>آماده برای عکس</button><button type="button" className="btn-ghost" onClick={onClose}>انصراف</button></div>
                </div>
            ) : (
                <div className="grid gap-4 text-[13px]">
                    <p className="leading-7">{status.open ? 'حالا با نرم‌افزار سنسور عکس بگیرید و ذخیره کنید؛ هر عکس چند ثانیه بعد اینجا و در مدارک بیمار می‌آید.' : 'این عکس‌برداری بسته شد؛ عکس‌های بعدی به «مدارک بی‌پرونده» می‌روند.'}</p>
                    <p className="font-medium">{faNum(filed)} عکس ثبت شد</p>
                    {status.images.some((i) => i.error) && (
                        <ul className="grid gap-1 text-bad">{status.images.filter((i) => i.error).map((i) => <li key={i.id}>{i.name}: {i.error} (در «مدارک بی‌پرونده» مانده است)</li>)}</ul>
                    )}
                    {status.open && <p className="flex items-center gap-2 text-muted"><Loader2 size={14} className="animate-spin" />منتظر عکس بعدی… (پس از ۱۵ دقیقه بی‌عکس خودش بسته می‌شود)</p>}
                    <div><button type="button" className="btn-primary" onClick={finish}><Check size={16} />تمام شد</button></div>
                </div>
            )}
        </Modal>
    );
}
