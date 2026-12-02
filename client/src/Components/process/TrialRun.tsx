import { useEffect, useState } from 'react';
import { Badge, Card, ChoiceCards, Field, Modal, NumberInput, Toggle } from '@/Components/ui';
import { postJson } from '@/lib/http';
import { faNum } from '@/lib/format';
import { AlertTriangle, Check, ArrowRight, Play } from '@/lib/icons';
import type { Graph, Vocab } from './types';

/**
 * «اجرای آزمایشی» (decisions/0169): the clinic makes up a patient (age, documents, medical history)
 * and walks the draft one decision at a time. Each step asks the server, which uses the engine's
 * own evaluator, so the trial shows what a real treatment would see. Nothing is saved.
 */

interface Patient { age: number | null; documents: string[]; medical_yes: string[]; medical_complete: boolean }
interface Stop { key: string; label: string; kind: string; role: string; prerequisites: Array<{ label: string; ok: boolean; mode: string }>; outcomes: Array<{ key: string; label: string; next_label: string }> }
interface State { steps: Array<{ label: string; outcome: string; by_itself: boolean; note?: string }>; at: Stop | null; stopped?: string }

export default function TrialRun({ graph, vocab, onClose }: { graph: Graph; vocab: Vocab; onClose: () => void }) {
    const [patient, setPatient] = useState<Patient>({ age: 14, documents: [], medical_yes: [], medical_complete: true });
    const [choices, setChoices] = useState<string[]>([]);
    const [state, setState] = useState<State | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState(false);
    useEffect(() => {
        let live = true;
        postJson<State>(route('processes.trial'), { graph, patient, choices })
            .then((s) => live && (setState(s), setError(null)))
            .catch((e) => live && setError(e instanceof Error ? e.message : 'خطا'));
        return () => {
            live = false;
        };
    }, [graph, patient, choices]);
    const set = (patch: Partial<Patient>) => {
        setPatient({ ...patient, ...patch });
        setChoices([]);
    };
    return (
        <Modal open onClose={onClose} title="اجرای آزمایشی با بیمار فرضی" wide>
            <div className="grid gap-4">
                <Card title="بیمار فرضی" actions={<button type="button" className="btn-ghost text-[13px]" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? 'بستن' : 'تغییر'}</button>}>
                    <p className="text-[13px] text-muted">
                        {patient.age === null ? 'سن نامعلوم' : `${faNum(patient.age)} ساله`}، {patient.documents.length ? `مدرک‌ها: ${patient.documents.map((d) => vocab.document_kinds[d] ?? d).join('، ')}` : 'بدون مدرک'}، سابقهٔ پزشکی {patient.medical_complete ? 'کامل' : 'ناقص'}
                    </p>
                    {editing && <div className="mt-3 grid gap-3">
                        <Field label="سن (سال)"><NumberInput className="input w-28" value={patient.age ?? ''} onChange={(e) => set({ age: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
                        <Field label="مدرک‌هایی که در پرونده دارد"><ChoiceCards size="sm" multiple columns={3} value={patient.documents} onChange={(v: string[]) => set({ documents: v })} options={Object.entries(vocab.document_kinds).map(([value, label]) => ({ value, label }))} /></Field>
                        <Toggle checked={patient.medical_complete} onChange={(v) => set({ medical_complete: v })} label="سابقهٔ پزشکی کامل است" />
                        {Object.keys(vocab.medical_items).length > 0 && (
                            <Field label="در سابقهٔ پزشکی «بله» گفته"><ChoiceCards size="sm" multiple columns={3} value={patient.medical_yes} onChange={(v: string[]) => set({ medical_yes: v })} options={Object.entries(vocab.medical_items).map(([value, label]) => ({ value, label }))} /></Field>
                        )}
                    </div>}
                </Card>

                {error && <p className="rounded-xl bg-peach p-3 text-[13px] text-peach-ink" role="alert">{error} ابتدا ایرادهای مسیر درمان را برطرف کنید.</p>}
                {state && (
                    <ol className="grid gap-2 text-[13px]">
                        {state.steps.map((s, i) => (
                            <li key={i} className="flex gap-2">
                                <span className="w-6 shrink-0 text-faint">{faNum(i + 1)}</span>
                                <span><span className="font-medium">{s.label}</span><span className="text-muted"> ← {s.outcome}</span>{s.by_itself && <Badge>خودکار</Badge>}{s.note && <span className="block text-[12px] text-faint">{s.note}</span>}</span>
                            </li>
                        ))}
                    </ol>
                )}
                {state?.at && (
                    <div className="grid gap-3 rounded-xl border-2 border-brand-500 p-3">
                        <p className="flex items-center gap-2 font-semibold"><Play size={16} className="text-brand-600" />الان: {state.at.label} <span className="text-[12px] font-normal text-muted">({vocab.roles[state.at.role] ?? state.at.role})</span></p>
                        {state.at.prerequisites.length > 0 && (
                            <ul className="grid gap-1 text-[13px]">
                                {state.at.prerequisites.map((p, i) => (
                                    <li key={i} className={`flex items-center gap-2 ${p.ok ? 'text-ok' : 'text-bad'}`}>
                                        {p.ok ? <Check size={15} /> : <AlertTriangle size={15} />}{p.label}
                                        {!p.ok && <span className="text-[12px] text-muted">{p.mode === 'block' ? '— اینجا متوقف می‌شود مگر کسی با دلیل رد کند' : '— فقط یادآوری کن'}</span>}
                                    </li>
                                ))}
                            </ul>
                        )}
                        {state.at.outcomes.length ? (
                            <div className="grid gap-2 sm:grid-cols-2">
                                {state.at.outcomes.map((o) => (
                                    <button key={o.key} type="button" className="btn-secondary min-h-11 justify-between" onClick={() => setChoices([...choices, o.key])}>
                                        <span>{o.label}</span><span className="text-[12px] text-muted">← {o.next_label}</span>
                                    </button>
                                ))}
                            </div>
                        ) : (
                            <p className="text-[13px] text-warn">برای این بیمار هیچ نتیجه‌ای در دسترس نیست؛ در واقعیت اینجا می‌ماند.</p>
                        )}
                    </div>
                )}
                {state && !state.at && <p className="rounded-xl bg-canvas p-3 text-[13px]">{state.stopped ?? 'مسیر درمان برای این بیمار به پایان رسید.'}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                    {choices.length > 0 && <button type="button" className="btn-secondary" onClick={() => setChoices(choices.slice(0, -1))}><ArrowRight size={16} />یک قدم عقب</button>}
                    {choices.length > 0 && <button type="button" className="btn-ghost" onClick={() => setChoices([])}>از اول</button>}
                    <button type="button" className="btn-primary" onClick={onClose}>بستن</button>
                </div>
            </div>
        </Modal>
    );
}
