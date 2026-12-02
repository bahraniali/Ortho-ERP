/**
 * «نسخهٔ دارو» on the record's documents tab (decisions/0334), for the clinic's doctors: pick drugs from the clinic's
 * list (or type one), change a dose or amount, add a note, and «صدور و چاپ» files the prescription on the letterhead in
 * «مدارک» and opens it to print. The patient's medical alerts stay in view while writing.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Card, Field, Modal } from '@/Components/ui';
import { getJson, JsonError, postJson } from '@/lib/http';
import { AlertTriangle, Loader2, Plus, Prescription, Printer, Trash2 } from '@/lib/icons';

interface Drug { id: number; name: string; dose: string | null; amount: string | null }
interface Options { drugs: Drug[]; alerts: Array<{ label: string; detail: string | null; severity: string }>; can_prescribe: boolean }
interface Line { name: string; dose: string; amount: string }

const blank = (): Line => ({ name: '', dose: '', amount: '' });

export default function PrescriptionCard({ patientId }: { patientId: number }) {
    const [options, setOptions] = useState<Options | null>(null);
    const [error, setError] = useState<string | null>(null);
    const open = () => getJson<Options>(route('patients.prescriptions.options', patientId)).then(setOptions, () => setError('فهرست داروها خوانده نشد.'));
    return (
        <Card title={<span className="flex items-center gap-2"><Prescription size={16} />نسخهٔ دارو</span>} actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => void open()}><Plus size={16} />نسخهٔ تازه</button>}>
            <p className="text-[13px] text-muted">نسخه از داروهای مطب نوشته می‌شود، روی سربرگ مطب با مهر شما چاپ می‌شود و در «مدارک» بیمار و اپلیکیشن او می‌ماند.</p>
            {error && <p role="alert" className="text-[13px] text-bad">{error}</p>}
            {options && <Writer patientId={patientId} options={options} onClose={() => setOptions(null)} />}
        </Card>
    );
}

function Writer({ patientId, options, onClose }: { patientId: number; options: Options; onClose: () => void }) {
    const [lines, setLines] = useState<Line[]>([blank()]);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const set = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
    // Choosing a drug of the list fills its usual dose and amount; the doctor can still change them.
    const pick = (i: number, name: string) => {
        const d = options.drugs.find((x) => x.name === name);
        set(i, d ? { name, dose: d.dose ?? '', amount: d.amount ?? '' } : { name });
    };
    const issue = async () => {
        setBusy(true);
        setErrors({});
        try {
            const { document_id } = await postJson<{ document_id: number }>(route('patients.prescriptions.store', patientId), { lines: lines.filter((l) => l.name.trim()), note });
            router.reload({ only: ['documents'] });
            window.open(route('documents.show', document_id), '_blank', 'noopener');
            onClose();
        } catch (e) {
            setErrors(e instanceof JsonError ? { ...e.errors, ...(Object.keys(e.errors).length ? {} : { _: e.message }) } : { _: 'نسخه صادر نشد.' });
        } finally {
            setBusy(false);
        }
    };
    return (
        <Modal open onClose={onClose} title="نسخهٔ تازه" wide>
            {!options.can_prescribe ? <p className="text-[14px]">فقط پزشک مطب نسخه می‌نویسد؛ نسخه به نام و با مهر خود او چاپ می‌شود.</p> : (
                <div className="grid gap-3">
                    {options.alerts.length > 0 && (
                        <div role="note" className="grid gap-1 rounded-xl border border-sun-ink/25 bg-sun px-3 py-2 text-[13px]">
                            <p className="flex items-center gap-2 font-semibold text-warn"><AlertTriangle size={16} />هشدارهای پزشکی بیمار</p>
                            {options.alerts.map((a) => <p key={a.label}>{a.label}{a.detail ? `: ${a.detail}` : ''}</p>)}
                        </div>
                    )}
                    <datalist id="clinic-drugs">{options.drugs.map((d) => <option key={d.id} value={d.name} />)}</datalist>
                    {lines.map((l, i) => (
                        <div key={i} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1.4fr_1.4fr_0.8fr_auto] sm:items-end">
                            <Field label={`داروی ${(i + 1).toLocaleString('fa-IR')}`} error={errors[`lines.${i}.name`]}><input className="input" list="clinic-drugs" value={l.name} onChange={(e) => pick(i, e.target.value)} /></Field>
                            <Field label="دوز و دستور مصرف" error={errors[`lines.${i}.dose`]}><input className="input" value={l.dose} onChange={(e) => set(i, { dose: e.target.value })} /></Field>
                            <Field label="مقدار" error={errors[`lines.${i}.amount`]}><input className="input" value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} /></Field>
                            <button type="button" className="btn-ghost px-2 text-bad" aria-label="برداشتن دارو" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                        </div>
                    ))}
                    {errors.lines && <p role="alert" className="text-[13px] text-bad">{errors.lines}</p>}
                    <button type="button" className="btn-secondary justify-self-start" disabled={lines.length >= 15} onClick={() => setLines([...lines, blank()])}><Plus size={18} />داروی دیگر</button>
                    <Field label="توضیح برای بیمار (اختیاری)" error={errors.note}><textarea className="input min-h-16" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
                    {!options.drugs.length && <p className="text-[12px] text-faint">مطب هنوز فهرست دارو ندارد؛ نام دارو را بنویسید یا از تنظیمات › داروهای نسخه فهرست بسازید.</p>}
                    {errors._ && <p role="alert" className="text-[13px] text-bad">{errors._}</p>}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={busy || !lines.some((l) => l.name.trim())} onClick={() => void issue()}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Printer size={16} />}صدور و چاپ</button>
                    </div>
                </div>
            )}
        </Modal>
    );
}
