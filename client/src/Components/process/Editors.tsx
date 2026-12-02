/** The process editor's list editors: a stage's actions (tasks, messages, other processes) and plain string lists. */
import { Field, NumberInput } from '@/Components/ui';
import { Plus, Trash2 } from '@/lib/icons';
import { newAction, type Action, type Vocab } from './types';

export function ActionsEditor({ actions, onChange, vocab, processes }: { actions: Action[]; onChange: (a: Action[]) => void; vocab: Vocab; processes: Array<{ code: string; name: string }> }) {
    const set = (i: number, patch: Partial<Action>) => onChange(actions.map((a, j) => (j === i ? ({ ...a, ...patch } as Action) : a)));
    const roles = Object.entries(vocab.roles);
    return (
        <div className="grid gap-2">
            {actions.map((a, i) => (
                <div key={i} className="grid gap-2 rounded-xl border border-line bg-surface p-2.5 sm:grid-cols-2">
                    <div className="flex items-center justify-between gap-2 sm:col-span-2">
                        <span className="text-[13px] font-medium">{vocab.action_types[a.type]}</span>
                        <button type="button" className="btn-ghost min-h-10 min-w-10 text-bad" aria-label="حذف کار خودکار" onClick={() => onChange(actions.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
                    </div>
                    {'title' in a && <Field label="عنوان"><input className="input" value={a.title} onChange={(e) => set(i, { title: e.target.value })} /></Field>}
                    {'role' in a && (
                        <Field label="برای نقش">
                            <select className="input" value={a.role} onChange={(e) => set(i, { role: e.target.value })}>{roles.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                        </Field>
                    )}
                    {a.type === 'create_task' && <Field label="مهلت (روز)"><NumberInput className="input" value={a.due_days} onChange={(e) => set(i, { due_days: Number(e.target.value || 0) })} /></Field>}
                    {a.type === 'set_recall' && <Field label="چند روز بعد"><NumberInput className="input" value={a.days} onChange={(e) => set(i, { days: Number(e.target.value || 1) })} /></Field>}
                    {a.type === 'request_document' && (
                        <Field label="مدرک">
                            <select className="input" value={a.kind} onChange={(e) => set(i, { kind: e.target.value })}>{Object.entries(vocab.document_kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                        </Field>
                    )}
                    {'note' in a && <Field label="یادداشت" className="sm:col-span-2"><input className="input" value={a.note} onChange={(e) => set(i, { note: e.target.value })} /></Field>}
                    {a.type === 'start_process' && (
                        <Field label="مسیر درمان">
                            <select className="input" value={a.process} onChange={(e) => set(i, { process: e.target.value })}>
                                <option value="">انتخاب کنید</option>
                                {processes.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
                            </select>
                        </Field>
                    )}
                </div>
            ))}
            <select className="input text-[13px]" value="" onChange={(e) => e.target.value && onChange([...actions, newAction(e.target.value)])} aria-label="افزودن کار خودکار">
                <option value="">+ افزودن کار خودکار…</option>
                {Object.entries(vocab.action_types).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
        </div>
    );
}

export function ListEditor({ items, onChange, placeholder }: { items: string[]; onChange: (v: string[]) => void; placeholder: string }) {
    return (
        <div className="grid gap-1.5">
            {items.map((x, i) => (
                <div key={i} className="flex gap-1">
                    <input className="input" value={x} onChange={(e) => onChange(items.map((y, j) => (j === i ? e.target.value : y)))} />
                    <button type="button" className="btn-ghost" aria-label="حذف" onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
                </div>
            ))}
            <button type="button" className="btn-ghost justify-start text-[13px]" onClick={() => onChange([...items, ''])}><Plus size={15} />{placeholder}</button>
        </div>
    );
}
