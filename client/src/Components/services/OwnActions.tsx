/**
 * «کارهای درمانی این درمان» on a treatment's «کارهای جلسه» tab (decisions/0288, owner's decision 2026-11-09): the
 * treatment owns its session actions and their fields; there is no clinic-wide catalogue page any more. An
 * action is added new, copied from the ready actions or from another treatment (a copy keeps its code, so
 * clinic-wide rules keyed by it keep meaning), renamed, given fields, or removed. Which session opens which
 * action is the sessions' own (decisions/0296, SessionList.tsx `ActionSessionTable`): every action in every
 * session unless an exception closes it.
 * Saved with the treatment's draft and published with it; recorded actions keep the version they were written
 * with. This file never makes a code a person types: a new action carries a temporary `new_…` code that the
 * server swaps for a free one on save (domain/services/ownActions.ts).
 */
import { useState } from 'react';
import FieldListEditor from '@/Components/clinical/FieldListEditor';
import type { ActionDef } from '@/Components/clinical/types';
import { Badge, ChoiceCards, Field } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { ChevronDown, Plus, Trash2 } from '@/lib/icons';

/** Where an action may be copied from (the server's `actionSources`). */
export interface ActionSources {
    ready: ActionDef[];
    treatments: Array<{ id: number; name: string; actions: ActionDef[] }>;
}

/** The free-text action every treatment keeps (catalogue.ts NOTE). */
export const NOTE = 'note';

/**
 * Inputs: the treatment's own actions, where to copy from, the field kinds, `error(path)` for `own_actions.*`
 * errors; `onChange` hands back the whole list.
 */
export default function OwnActions({ actions, sources, fieldTypes, error, onChange }: {
    actions: ActionDef[];
    sources: ActionSources;
    fieldTypes: Record<string, string>;
    error: (path: string) => string | undefined;
    onChange: (actions: ActionDef[]) => void;
}) {
    const [open, setOpen] = useState<number | null>(null);
    const [adding, setAdding] = useState<'ready' | number | null>(null);
    const have = new Set(actions.map((a) => a.code));
    const setAction = (i: number, patch: Partial<ActionDef>) => onChange(actions.map((a, j) => (j === i ? { ...a, ...patch } : a)));
    const addNew = () => {
        let n = 1;
        while (have.has(`new_${n}`)) n++;
        onChange([...actions, { code: `new_${n}`, label: 'کار درمانی تازه', enabled: true, fields: [] }]);
        setOpen(actions.length);
    };
    const copy = (a: ActionDef) => onChange([...actions, { ...structuredClone(a), enabled: true }]);
    const from = adding === 'ready' ? sources.ready : sources.treatments.find((t) => t.id === adding)?.actions ?? [];
    const offered = from.filter((a) => !have.has(a.code));
    return (
        <div className="grid gap-3">
            <p className="text-[13px] text-muted">کارهایی که پزشک در جلسه‌های این درمان ثبت می‌کند، با فیلدهای هر کدام. پیش‌فرض همهٔ کارها در همهٔ جلسه‌ها آماده است. «یادداشت» همیشه هست.</p>
            {error('own_actions') && <p className="text-[13px] text-bad">{error('own_actions')}</p>}
            <ul className="divide-y divide-line rounded-xl border border-line">
                {actions.map((a, i) => (
                    <li key={`${a.code}-${i}`}>
                        <button type="button" className="flex min-h-12 w-full items-center gap-3 px-4 text-right" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                            <span className="min-w-0 flex-1 font-medium">{a.label}</span>
                            <span className="text-[12px] text-muted">{faNum(a.fields.length)} فیلد</span>
                            {a.code === NOTE && <Badge>همیشه</Badge>}
                            <ChevronDown size={16} className={`text-faint transition-transform ${open === i ? 'rotate-180' : ''}`} />
                        </button>
                        {open === i && (
                            <div className="grid gap-4 border-t border-line bg-canvas px-4 py-4">
                                <Field label="نام کار درمانی" error={error(`own_actions.${i}.label`)}><input className="input" value={a.label} maxLength={80} onChange={(ev) => setAction(i, { label: ev.target.value })} /></Field>
                                {error(`own_actions.${i}.fields`) && <p className="text-[13px] text-bad">{error(`own_actions.${i}.fields`)}</p>}
                                <FieldListEditor fields={a.fields} fieldTypes={fieldTypes} error={(k) => error(`own_actions.${i}.fields.${k}`)} onChange={(fields) => setAction(i, { fields })} />
                                {a.code !== NOTE && (
                                    <button type="button" className="btn-ghost justify-self-start text-bad" onClick={() => { onChange(actions.filter((_, j) => j !== i)); setOpen(null); }}>
                                        <Trash2 size={16} />حذف از این درمان
                                    </button>
                                )}
                            </div>
                        )}
                    </li>
                ))}
            </ul>
            <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary min-h-11" onClick={addNew}><Plus size={16} />کار درمانی تازه</button>
                <button type="button" className={`min-h-11 ${adding === 'ready' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setAdding(adding === 'ready' ? null : 'ready')}><Plus size={16} />از کارهای آماده</button>
                {sources.treatments.length > 0 && (
                    <select className="input min-h-11 w-auto" aria-label="از درمان دیگر" value={typeof adding === 'number' ? adding : ''} onChange={(ev) => setAdding(ev.target.value ? Number(ev.target.value) : null)}>
                        <option value="">از درمان دیگر…</option>
                        {sources.treatments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                )}
            </div>
            {adding !== null && (
                offered.length
                    ? <ChoiceCards size="sm" columns={3} label="افزودن کار درمانی" value={null} onChange={(code: string) => { const a = offered.find((x) => x.code === code); if (a) copy(a); }} options={offered.map((a) => ({ value: a.code, label: a.label }))} />
                    : <p className="text-[13px] text-muted">همهٔ کارهای این فهرست در این درمان هست.</p>
            )}
        </div>
    );
}
