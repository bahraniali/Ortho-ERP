/**
 * «ارسال به کارت‌خوان» (decisions/0116): sends the form's amount to a card reader through the
 * clinic's bridge and waits for its answer. A paid answer is recorded by the server as a payment,
 * so on «پرداخت شد» the page reloads and the dialog closes. The desk can stop waiting; a card that
 * was charged anyway is still recorded.
 */
import { router } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';
import { ChoiceCards, Field } from '@/Components/ui';
import { getJson, JsonError, postJson } from '@/lib/http';

export interface PosDevice { id: number; name: string }
interface State { status: string; label: string; failure: string | null }

/** Two seconds between looks: a reader answers in about twenty. */
const POLL_MS = 2000;

export default function PosSend({ patientId, devices, amount, target, onPaid }: { patientId: number; devices: PosDevice[]; amount: number; target: { appointment_id: number | null; installment_id: number | null }; onPaid: () => void }) {
    const [device, setDevice] = useState(devices[0]?.id ?? 0);
    const [request, setRequest] = useState<number | null>(null);
    const [state, setState] = useState<State | null>(null);
    const [error, setError] = useState<string | null>(null);
    const timer = useRef<number | undefined>(undefined);
    const waiting = !!request && (!state || ['pending', 'sent'].includes(state.status));

    useEffect(() => {
        if (!request || !waiting) return;
        timer.current = window.setTimeout(async () => {
            try {
                const s = await getJson<State>(route('pos.show', request));
                setState(s);
                if (s.status === 'paid') {
                    router.reload();
                    onPaid();
                }
            } catch {
                setState((s) => s ?? { status: 'pending', label: 'در صف کارت‌خوان', failure: null });
            }
        }, POLL_MS);
        return () => window.clearTimeout(timer.current);
    }, [request, state, waiting, onPaid]);

    const send = async () => {
        setError(null);
        setState(null);
        try {
            const r = await postJson<{ id: number }>(route('patients.pos', patientId), { device_id: device, amount, ...target });
            setRequest(r.id);
        } catch (e) {
            setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'ارسال نشد.');
        }
    };
    const cancel = async () => {
        if (request) await postJson(route('pos.cancel', request), {}).catch(() => undefined);
        setRequest(null);
        setState(null);
    };

    if (!devices.length) return null;
    return (
        <div className="grid gap-2 rounded-xl border border-line p-3">
            {devices.length > 1 && <Field label="کارت‌خوان"><ChoiceCards size="sm" columns={2} value={device} onChange={setDevice} options={devices.map((d) => ({ value: d.id, label: d.name }))} /></Field>}
            {!waiting ? (
                <button type="button" className="btn-secondary" disabled={!amount} onClick={send}>ارسال مبلغ به کارت‌خوان</button>
            ) : (
                <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span>{state?.label ?? 'در صف کارت‌خوان'}… کارت را روی دستگاه بکشید.</span>
                    <button type="button" className="btn-ghost text-[13px]" onClick={cancel}>انصراف</button>
                </div>
            )}
            {state && !waiting && state.status !== 'paid' && <p className="text-[13px] text-bad">{state.label}{state.failure ? `: ${state.failure}` : ''}</p>}
            {error && <p className="text-[13px] text-bad">{error}</p>}
            <p className="text-[12px] text-faint">یا پس از پرداخت روی دستگاه، شمارهٔ مرجع را بالا بنویسید و «ثبت دریافت» را بزنید.</p>
        </div>
    );
}
