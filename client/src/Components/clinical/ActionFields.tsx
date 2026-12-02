/**
 * One catalogue action's fields as big taps rather than drop-downs (decisions/0058): choices as cards,
 * teeth on the arch, numbers with their unit; options that do not fit the patient are left out.
 */
import { usePage } from '@inertiajs/react';
import DictateButton from '@/Components/DictateButton';
import { ChoiceCards, Field, NumberInput } from '@/Components/ui';
import SurfacePicker from './SurfacePicker';
import ToothPicker from './ToothPicker';
import type { ActionDef, ActionField, DetailValue } from './types';

/** The fields of one catalogue action, for a visit's record. */
export default function ActionFields({ action, values, errors, jaws, hidden = {}, onChange }: {
    action: ActionDef;
    values: Record<string, DetailValue>;
    errors: Record<string, string>;
    jaws: Record<string, string>;
    /** Option values that do not fit this patient, by field (decisions/0060); a value already chosen stays visible. */
    hidden?: Record<string, string[]>;
    onChange: (key: string, v: DetailValue) => void;
}) {
    return (
        <div className="grid gap-4">
            {action.fields.map((f) => (
                <Field key={f.key} label={`${f.label}${f.required ? '' : ' (اختیاری)'}`} error={errors[`details.${f.key}`]}>
                    <FieldInput field={hide(f, hidden[f.key], values[f.key])} value={values[f.key]} teeth={teethOf(action, values)} jaws={jaws} onChange={(v) => onChange(f.key, v)} />
                </Field>
            ))}
        </div>
    );
}

/** The teeth the action names so far, for its surfaces field (decisions/0129). */
function teethOf(action: ActionDef, values: Record<string, DetailValue>): number[] {
    const f = action.fields.find((x) => x.type === 'teeth');
    return f ? ((values[f.key] as number[] | undefined) ?? []) : [];
}

function hide(f: ActionField, out: string[] | undefined, value: DetailValue): ActionField {
    if (!out?.length) return f;
    const chosen = Array.isArray(value) ? value.map(String) : [String(value)];
    return { ...f, options: f.options.filter((o) => !out.includes(o.value) || chosen.includes(o.value)) };
}

function FieldInput({ field: f, value, teeth, jaws, onChange }: { field: ActionField; value: DetailValue; teeth: number[]; jaws: Record<string, string>; onChange: (v: DetailValue) => void }) {
    switch (f.type) {
        case 'choice':
            return <ChoiceCards columns={f.options.length > 4 ? 4 : 3} size="sm" label={f.label} allowEmpty={!f.required} value={(value as string) ?? null} onChange={(v) => onChange(v ?? undefined)} options={f.options} />;
        case 'multi':
            return <ChoiceCards multiple columns={4} size="sm" label={f.label} value={(value as string[]) ?? []} onChange={onChange} options={f.options} />;
        case 'jaw':
            return <ChoiceCards columns={3} size="sm" label={f.label} value={(value as string) ?? null} onChange={onChange} options={Object.entries(jaws).map(([v, l]) => ({ value: v, label: l }))} />;
        case 'teeth':
            return <ToothPicker label={f.label} value={(value as number[]) ?? []} max={f.max} onChange={onChange} />;
        case 'surfaces':
            return <SurfacePicker label={f.label} teeth={teeth} value={(value as string[]) ?? []} onChange={onChange} />;
        case 'number':
            return (
                <div className="flex items-center gap-2">
                    {/* Kept as typed («0.») and turned into a number by the server. */}
                    <NumberInput className="input max-w-40" aria-label={f.label} value={value as string | undefined} min={f.min} max={f.max} step={f.step} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />
                    {f.unit && <span className="text-[13px] text-muted">{f.unit}</span>}
                </div>
            );
        case 'textarea':
            return <NoteInput label={f.label} value={(value as string) ?? ''} onChange={onChange} />;
        default:
            return <input className="input" aria-label={f.label} value={(value as string) ?? ''} maxLength={200} onChange={(e) => onChange(e.target.value)} />;
    }
}

/** A note, with the microphone when the session page says the clinic dictates (decisions/0121). */
function NoteInput({ label, value, onChange }: { label: string; value: string; onChange: (v: DetailValue) => void }) {
    const dictation = !!usePage<{ dictation?: boolean }>().props.dictation;
    return (
        <div className="grid gap-1">
            <textarea className="input min-h-20" aria-label={label} value={value} maxLength={2000} onChange={(e) => onChange(e.target.value)} />
            {dictation && <div><DictateButton value={value} onChange={(t) => onChange(t.slice(0, 2000))} /></div>}
        </div>
    );
}
