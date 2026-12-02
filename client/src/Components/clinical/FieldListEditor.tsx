/**
 * The fields of a form built like the action catalogue's (decisions/0058): title, kind, options, number bounds and
 * unit, the most teeth, required. Used by a treatment's own actions (decisions/0288) and its lab works' order forms
 * (decisions/0291), which add their own parts under each field through `extra`.
 * Nobody types a code (decisions/0301): a field's key (`field_<n>`) and an option's code (`o<n>`) are made here and
 * never shown; options are written one per row, like the start questions'. Codes already made never change, since
 * recorded values hold them.
 */
import type { ReactNode } from 'react';
import { ChoiceCards, Field, NumberInput, Toggle } from '@/Components/ui';
import { Plus, Trash2 } from '@/lib/icons';
import { faNum } from '@/lib/format';
import type { ActionField, ActionFieldType } from './types';

/**
 * Inputs: the fields, the kinds on offer by name, `error(path)` for `<n>.<prop>` errors, and `extra` drawn
 * under each field. A new field starts as a yes/no choice, the most common one.
 */
export default function FieldListEditor({ fields, fieldTypes, error, onChange, extra }: {
    fields: ActionField[];
    fieldTypes: Record<string, string>;
    error: (path: string) => string | undefined;
    onChange: (fields: ActionField[]) => void;
    extra?: (f: ActionField, set: (patch: Partial<ActionField>) => void) => ReactNode;
}) {
    const setField = (i: number, patch: Partial<ActionField>) => onChange(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));
    const addField = () => {
        let n = fields.length + 1;
        while (fields.some((f) => f.key === `field_${n}`)) n++;
        onChange([...fields, { key: `field_${n}`, label: 'فیلد تازه', type: 'choice', required: false, options: [{ value: 'yes', label: 'بله' }, { value: 'no', label: 'خیر' }] }]);
    };
    return (
        <>
            <ul className="grid gap-3">
                {fields.map((f, i) => (
                    <li key={i} className="grid gap-3 rounded-xl border border-line bg-surface p-3 sm:grid-cols-2">
                        <Field label="عنوان فیلد" error={error(`${i}.label`)}><input className="input" value={f.label} maxLength={80} onChange={(ev) => setField(i, { label: ev.target.value })} /></Field>
                        {error(`${i}.key`) && <p className="self-end text-[13px] text-bad">{error(`${i}.key`)}</p>}
                        <Field label="نوع" className="sm:col-span-2">
                            <ChoiceCards size="sm" columns={4} label="نوع" value={f.type} onChange={(v: ActionFieldType) => setField(i, { type: v, default: undefined })} options={Object.entries(fieldTypes).map(([value, label]) => ({ value: value as ActionFieldType, label }))} />
                        </Field>
                        {(f.type === 'choice' || f.type === 'multi') && (
                            <Field label="گزینه‌ها" error={error(`${i}.options`)} className="sm:col-span-2">
                                <OptionRows options={f.options} onChange={(options) => setField(i, { options })} />
                            </Field>
                        )}
                        {f.type === 'number' && (
                            <div className="grid grid-cols-2 gap-3 sm:col-span-2 sm:grid-cols-4">
                                <Field label="کمینه"><NumberInput className="input" aria-label="کمینه" step={0.01} value={f.min ?? ''} onChange={(ev) => setField(i, { min: ev.target.value === '' ? undefined : Number(ev.target.value) })} /></Field>
                                <Field label="بیشینه"><NumberInput className="input" aria-label="بیشینه" step={0.01} value={f.max ?? ''} onChange={(ev) => setField(i, { max: ev.target.value === '' ? undefined : Number(ev.target.value) })} /></Field>
                                <Field label="گام"><NumberInput className="input" aria-label="گام" step={0.01} value={f.step ?? ''} onChange={(ev) => setField(i, { step: ev.target.value === '' ? undefined : Number(ev.target.value) })} /></Field>
                                <Field label="واحد"><input className="input" aria-label="واحد" value={f.unit ?? ''} maxLength={20} onChange={(ev) => setField(i, { unit: ev.target.value || undefined })} /></Field>
                            </div>
                        )}
                        {f.type === 'teeth' && (
                            <Field label="بیشترین تعداد دندان (خالی: بدون حد)"><NumberInput className="input max-w-32" aria-label="بیشترین تعداد دندان" value={f.max ?? ''} onChange={(ev) => setField(i, { max: ev.target.value === '' ? undefined : Number(ev.target.value) })} /></Field>
                        )}
                        {extra && <div className="sm:col-span-2">{extra(f, (patch) => setField(i, patch))}</div>}
                        <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
                            <Toggle checked={f.required} onChange={(v) => setField(i, { required: v })} label="الزامی" />
                            <button type="button" className="btn-ghost text-bad" aria-label="حذف فیلد" onClick={() => onChange(fields.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                        </div>
                    </li>
                ))}
            </ul>
            <div><button type="button" className="btn-ghost text-[13px]" onClick={addField}><Plus size={16} />فیلد</button></div>
        </>
    );
}

/** A choice field's options, one row each: only the words; a new option's code is the first free `o<n>`. */
function OptionRows({ options, onChange }: { options: ActionField['options']; onChange: (o: ActionField['options']) => void }) {
    const add = () => {
        let n = options.length + 1;
        while (options.some((o) => o.value === `o${n}`)) n++;
        onChange([...options, { value: `o${n}`, label: `گزینهٔ ${faNum(n)}` }]);
    };
    return (
        <div className="grid gap-2">
            <ul className="grid gap-2">
                {options.map((o, n) => (
                    <li key={o.value} className="flex items-center gap-2">
                        <input className="input min-w-0 flex-1" aria-label="عنوان گزینه" maxLength={80} value={o.label} onChange={(ev) => onChange(options.map((x, m) => (m === n ? { ...x, label: ev.target.value } : x)))} />
                        <button type="button" className="btn-ghost min-h-10 px-2 text-bad" aria-label="حذف گزینه" disabled={options.length <= 1} onClick={() => onChange(options.filter((_, m) => m !== n))}><Trash2 size={16} /></button>
                    </li>
                ))}
            </ul>
            <button type="button" className="btn-ghost justify-self-start text-[13px]" onClick={add}><Plus size={16} />گزینه</button>
        </div>
    );
}
