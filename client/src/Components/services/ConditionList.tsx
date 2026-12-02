/**
 * «شرط‌ها» on a treatment's page (decisions/0297, owner's decision 3 of 2026-11-09): a ticked checklist with two
 * places, «پیش از شروع» and «پیش از جلسهٔ …». The clinic's defaults come first, marked «از تنظیمات مطب», each with a
 * tick the treatment can switch off; then the treatment's own. The server compiles the applied ones into the path
 * the sessions generate (domain/services/conditions.ts); each unmet one blocks booking that session with its words
 * and makes one task for its role, closed when it is met.
 *
 * Rules: the checklist is worked out here as the sessions change, with the server's rule for which
 * defaults fit (`all`, or `multi`: a list with more than one visit); a hand-made path («مسیر سفارشی») keeps its own
 * gates, so this card then lists them read-only. With `at` (decisions/0316) it shows one place only: «پیش از شروع»
 * on the side of the treatment's page, a session's own in that session's card; the value still holds every place. Lives in the `setup` build file (client/src/lib/chunks.ts).
 */
import { useState } from 'react';
import { Badge } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { Plus, Trash2 } from '@/lib/icons';
import type { Session } from '@/Components/services/SessionList';

/** A treatment's own condition (the server's `ownConditionSchema`). */
export interface OwnCondition { kind: string; doc?: string; before: string }
/** What a treatment says about conditions (the server's `treatmentConditionsSchema`). */
export interface TreatmentConditions { off: string[]; add: OwnCondition[] }
/** What the server sends for the page (`treatmentConditions.ts conditionsView`). */
export interface ConditionsProps {
    defaults: Array<{ key: string; kind: string; doc?: string; label: string; scope: 'all' | 'multi' }>;
    kinds: Record<string, string>;
    gates: Array<{ stage: string; label: string; key: string | null }>;
}

const START = 'start';
const keyOf = (c: { kind: string; doc?: string }) => (c.kind === 'document' ? `document:${c.doc}` : c.kind);
const manyVisits = (sessions: Session[]) => sessions.length > 1 || sessions.some((s) => s.repeat !== 1);

export default function ConditionList({ props, value, sessions, documents, custom, onChange, at }: {
    props: ConditionsProps;
    value: TreatmentConditions | undefined;
    sessions: Session[];
    documents: Record<string, string>;
    /** The path is hand-made: its gates are shown, the checklist is not applied. */
    custom: boolean;
    onChange: (v: TreatmentConditions) => void;
    /** One place only: `start` or a session's visit; absent, every place. */
    at?: string;
}) {
    const v = value ?? { off: [], add: [] };
    const [kind, setKind] = useState('');
    const [doc, setDoc] = useState('');
    const [chosen, setBefore] = useState(START);
    const before = at ?? chosen;
    const fits = (scope: 'all' | 'multi') => scope === 'all' || manyVisits(sessions);
    const later = sessions.slice(1);
    // A condition before a session the treatment no longer has falls back to the start, as on the server.
    const placeOfCondition = (c: OwnCondition) => (later.some((s) => s.visit === c.before) ? c.before : START);
    const here = (c: OwnCondition) => at === undefined || placeOfCondition(c) === at;
    const inherited = at === undefined || at === START ? props.defaults.filter((d) => fits(d.scope)) : [];
    const placeOf = (b: string) => {
        const i = sessions.findIndex((s) => s.visit === b);
        return i > 0 ? `پیش از جلسهٔ ${faNum(i + 1)}: ${sessions[i].name}` : 'پیش از شروع';
    };
    const labelOf = (c: { kind: string; doc?: string }) => (c.kind === 'document' ? `مدرک: ${documents[c.doc ?? ''] ?? c.doc}` : props.kinds[c.kind] ?? c.kind);
    const switchOff = (key: string, on: boolean) => onChange({ ...v, off: on ? v.off.filter((k) => k !== key) : [...v.off, key] });
    const add = () => {
        if (!kind || (kind === 'document' && !doc)) return;
        onChange({ ...v, add: [...v.add, { kind, ...(kind === 'document' ? { doc } : {}), before }] });
        setKind('');
        setDoc('');
    };

    if (custom) {
        return (
            <div className="grid gap-3 text-[13px]">
                <p className="rounded-xl bg-sun px-4 py-3">مسیر این درمان سفارشی است و شرط‌های خودش را دارد؛ این فهرست روی آن اعمال نمی‌شود. برای تغییر، «نمای مسیر» زیر فهرست مرحله‌ها را باز کنید.</p>
                {props.gates.length ? (
                    <ul className="grid gap-1">
                        {props.gates.map((g, i) => <li key={i} className="flex flex-wrap items-center gap-2"><span>{g.label}</span><span className="text-muted">پیش از «{g.stage}»</span></li>)}
                    </ul>
                ) : <p className="text-muted">مسیر این درمان شرطی ندارد.</p>}
            </div>
        );
    }

    return (
        <div className="grid gap-4 text-[13px]">
            <ul className="grid gap-2" aria-label="شرط‌های این درمان">
                {inherited.map((d) => {
                    const on = !v.off.includes(d.key);
                    return (
                        <li key={d.key}>
                            <label className="flex min-h-9 cursor-pointer items-center gap-2">
                                <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={on} onChange={(e) => switchOff(d.key, e.target.checked)} />
                                <span className={on ? '' : 'text-muted line-through'}>{d.label}</span>
                                <span className="text-muted">پیش از شروع</span>
                                <Badge>از تنظیمات مطب</Badge>
                            </label>
                        </li>
                    );
                })}
                {v.add.map((c, i) => here(c) && (
                    <li key={`${keyOf(c)}@${c.before}:${i}`} className="flex min-h-9 items-center gap-2">
                        <span>{labelOf(c)}</span>
                        <span className="text-muted">{placeOf(c.before)}</span>
                        <button type="button" className="btn-ghost min-h-9" aria-label="حذف شرط" onClick={() => onChange({ ...v, add: v.add.filter((_, j) => j !== i) })}><Trash2 size={16} /></button>
                    </li>
                ))}
                {!inherited.length && !v.add.some(here) && <li className="text-muted">{at === undefined || at === START ? 'این درمان شرطی ندارد.' : 'پیش از این جلسه شرطی نیست.'}</li>}
            </ul>
            <div className="grid gap-2 sm:grid-cols-2">
                <select className="input" aria-label="شرط تازه" value={kind} onChange={(e) => setKind(e.target.value)}>
                    <option value="">شرط تازه…</option>
                    {Object.entries(props.kinds).map(([k, label]) => <option key={k} value={k}>{k === 'document' ? 'مدرک لازم' : label}</option>)}
                </select>
                {kind === 'document' && (
                    <select className="input" aria-label="نوع مدرک" value={doc} onChange={(e) => setDoc(e.target.value)}>
                        <option value="">نوع مدرک…</option>
                        {Object.entries(documents).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select>
                )}
                {at === undefined && later.length > 0 && (
                    <select className="input" aria-label="کجا" value={before} onChange={(e) => setBefore(e.target.value)}>
                        <option value={START}>پیش از شروع</option>
                        {later.map((s) => <option key={s.visit} value={s.visit}>{placeOf(s.visit)}</option>)}
                    </select>
                )}
                <button type="button" className="btn-secondary" disabled={!kind || (kind === 'document' && !doc)} onClick={add}><Plus size={16} />افزودن شرط</button>
            </div>
            {at === undefined && <p className="text-muted">هر شرط برقرارنشده نوبت همان جلسه را با دلیلش نگه می‌دارد و برای نقشش یک کار می‌سازد که با برقرار شدن شرط خودش بسته می‌شود. شرط‌های همهٔ درمان‌ها در «تنظیمات › شرط‌های پیش‌فرض درمان» است.</p>}
        </div>
    );
}
