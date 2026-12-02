import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { Check, Plus } from '@/lib/icons';
import { Blank, BlankPicker } from './Sentences';

/**
 * «قانون‌های آماده» on «قانون‌های پیگیری خودکار» (decisions/0168): each ready-made rule reads as one sentence
 * whose blanks («[۱] روز»، «[پذیرش]») are tapped to change, then switched on with one button. What
 * is saved is an ordinary rule, edited afterwards like any other.
 */

export type RecipeBlank =
    | { path: string; kind: 'number'; unit: string; min: number; max: number }
    | { path: string; kind: 'role' | 'document' | 'appointment_type' }
    | { path: string; kind: 'document_fact'; also?: string[] }
    | { path: 'trigger'; kind: 'stage' };
export interface Recipe<D = Record<string, unknown>> {
    code: string;
    name: string;
    sentence: Array<string | { blank: number }>;
    blanks: RecipeBlank[];
    definition: D;
}
export interface RecipeWords {
    roles: Record<string, string>;
    document_kinds: Record<string, string>;
    appointment_types: Array<{ code: string; name: string }>;
    processes: Array<{ code: string; name: string; stages: Array<{ key: string; label: string }> }>;
}

const getAt = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);

/** A copy of `o` with `value` at `path`; nothing else changes. */
function setAt<T>(o: T, path: string, value: unknown): T {
    const copy = structuredClone(o) as Record<string, unknown>;
    const keys = path.split('.');
    let x: Record<string, unknown> = copy;
    for (const k of keys.slice(0, -1)) x = x[k] as Record<string, unknown>;
    x[keys[keys.length - 1]] = value;
    return copy as T;
}

/** What a blank shows now, in the clinic's words. */
function blankText(b: RecipeBlank, d: unknown, w: RecipeWords): string {
    const v = getAt(d, b.path);
    switch (b.kind) {
        case 'number':
            return `${faNum(Number(v))}${b.unit === 'روز' || b.unit === 'بار' ? '' : ` ${b.unit}`}`;
        case 'role':
            return w.roles[String(v)] ?? String(v);
        case 'document':
            return w.document_kinds[String(v)] ?? String(v);
        case 'document_fact':
            return `مدرک ${w.document_kinds[String(v).replace(/^document:/, '')] ?? String(v)}`;
        case 'appointment_type': {
            const list = (v as string[]) ?? [];
            return list.length ? list.map((c) => w.appointment_types.find((t) => t.code === c)?.name ?? c).join('، ') : 'همهٔ نوبت‌ها';
        }
        case 'stage': {
            const t = v as { process: string; stage: string };
            const p = w.processes.find((x) => x.code === t.process);
            return `مرحلهٔ «${p?.stages.find((s) => s.key === t.stage)?.label ?? 'انتخاب کنید'}»`;
        }
    }
}

/** The picker of one blank; returns the definition with the new value. */
function BlankSheet<D>({ blank: b, definition: d, words: w, onChange, onClose }: { blank: RecipeBlank; definition: D; words: RecipeWords; onChange: (d: D) => void; onClose: () => void }) {
    const v = getAt(d, b.path);
    const docs = Object.entries(w.document_kinds).map(([value, label]) => ({ value, label }));
    switch (b.kind) {
        case 'number':
            return <BlankPicker title={`چند ${b.unit}؟`} value={Number(v)} number={b} onPick={(n) => onChange(setAt(d, b.path, n))} onClose={onClose} />;
        case 'role':
            return <BlankPicker title="کار چه کسی است؟" value={String(v)} options={Object.entries(w.roles).map(([value, label]) => ({ value, label }))} onPick={(x) => onChange(setAt(d, b.path, x))} onClose={onClose} />;
        case 'document':
            return <BlankPicker title="کدام مدرک؟" value={String(v)} options={docs} onPick={(x) => onChange(setAt(d, b.path, x))} onClose={onClose} />;
        case 'document_fact':
            return <BlankPicker title="کدام مدرک؟" value={String(v).replace(/^document:/, '')} options={docs} onPick={(x) => onChange([b.path, ...(b.also ?? [])].reduce((acc, p) => setAt(acc, p, `document:${x}`), d))} onClose={onClose} />;
        case 'appointment_type': {
            const list = (v as string[]) ?? [];
            return <BlankPicker title="کدام نوبت؟" value={list[0] ?? ''} options={[{ value: '', label: 'همهٔ نوبت‌ها' }, ...w.appointment_types.map((t) => ({ value: t.code, label: t.name }))]} onPick={(x) => onChange(setAt(d, b.path, x ? [x] : []))} onClose={onClose} />;
        }
        case 'stage': {
            const t = v as { process: string; stage: string };
            const options = w.processes.flatMap((p) => p.stages.map((s) => ({ value: `${p.code}|${s.key}`, label: `${s.label} (${p.name})` })));
            return <BlankPicker title="کدام مرحله؟" value={`${t.process}|${t.stage}`} options={options} onPick={(x) => { const [process, stage] = String(x).split('|'); onChange(setAt(d, 'trigger', { ...t, process, stage })); }} onClose={onClose} />;
        }
    }
}

/** One ready-made rule: its sentence with blanks, and «روشن کن». */
function RecipeRow<D>({ recipe, words, used }: { recipe: Recipe<D>; words: RecipeWords; used: boolean }) {
    const [d, setD] = useState<D>(recipe.definition);
    const [open, setOpen] = useState<number | null>(null);
    const add = () => router.post(route('automation.store'), { name: recipe.name, definition: d as never, recipe: recipe.code }, { preserveScroll: true });
    return (
        <li className="grid gap-2 py-3 sm:grid-cols-[1fr_auto] sm:items-center">
            <div>
                <p className="flex items-center gap-2 font-medium">{recipe.name}{used && <Badge tone="ok">روشن است</Badge>}</p>
                <p className="text-[14px] leading-10">
                    {recipe.sentence.map((x, i) => (typeof x === 'string' ? <span key={i}> {x} </span> : <Blank key={i} label={blankText(recipe.blanks[x.blank], d, words)} onClick={() => setOpen(x.blank)}>{blankText(recipe.blanks[x.blank], d, words)}</Blank>))}
                </p>
            </div>
            <button type="button" className={used ? 'btn-secondary' : 'btn-primary'} onClick={add}>{used ? <><Plus size={16} />یکی دیگر</> : <><Check size={16} />روشن کن</>}</button>
            {open !== null && <BlankSheet blank={recipe.blanks[open]} definition={d} words={words} onChange={setD} onClose={() => setOpen(null)} />}
        </li>
    );
}

/** The ready-made rules card; a recipe the clinic already uses is marked and can be added again. */
export default function Recipes<D>({ recipes, words, usedCodes }: { recipes: Array<Recipe<D>>; words: RecipeWords; usedCodes: Set<string> }) {
    return (
        <Card title="قانون‌های آماده" className="mb-4">
            <p className="text-[13px] text-muted">جاهای خالی را لمس کنید و تغییر دهید، بعد «روشن کن» را بزنید. هر قانون بعداً مثل بقیه ویرایش می‌شود.</p>
            <ul className="divide-y divide-line">
                {recipes.map((r) => <RecipeRow key={r.code} recipe={r} words={words} used={usedCodes.has(r.code)} />)}
            </ul>
        </Card>
    );
}
