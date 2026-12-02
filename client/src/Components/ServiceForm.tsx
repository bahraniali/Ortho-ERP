/** A service's treatment form, drawn field by field from the service's definition, with each field's default. */
import JalaliDateInput from '@/Components/JalaliDateInput';
import { ChoiceCards, Field, NumberInput } from '@/Components/ui';

export interface ServiceField { key: string; label: string; type: string; required: boolean; hint: string; options: Array<{ value: string; label: string }>; default?: string | number | string[] }

/** The values a new treatment's form starts with: each field's default (decisions/0226). */
export const formDefaults = (fields: ServiceField[]): Record<string, unknown> => Object.fromEntries(fields.filter((f) => f.default !== undefined).map((f) => [f.key, f.default]));

const JAW = [{ value: 'upper', label: 'فک بالا' }, { value: 'lower', label: 'فک پایین' }, { value: 'both', label: 'هر دو فک' }];

/**
 * The treatment form a service defines, rendered field by field. At «شروع درمان» (decisions/0299) each option may carry
 * what it changes (`effects`, by field then option: «۴۵ میلیون، پلاک هاولی») and a field still holding its default
 * says so (`defaulted`), so a level is never picked silently.
 */
export default function ServiceForm({ fields, value, onChange, errors, effects = {}, defaulted = [] }: { fields: ServiceField[]; value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void; errors: Record<string, string>; effects?: Record<string, Record<string, string>>; defaulted?: string[] }) {
    const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
    const withEffects = (f: ServiceField, options: Array<{ value: string; label: string }>) => options.map((o) => ({ ...o, hint: effects[f.key]?.[o.value] }));
    return (
        <div className="grid gap-4 sm:grid-cols-2">
            {fields.map((f) => {
                const v = value[f.key];
                const label = <>{f.label}{f.required && <span className="text-bad"> *</span>}{defaulted.includes(f.key) && <span className="ms-2 rounded-full bg-sun px-2 text-[11px] font-normal text-sun-ink">پیش‌فرض</span>}</>;
                const wide = ['textarea', 'multiselect', 'select', 'jaw'].includes(f.type);
                let input;
                switch (f.type) {
                    case 'textarea':
                        input = <textarea className="input min-h-20" value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)} />;
                        break;
                    case 'number':
                        input = <NumberInput className="input" value={(v as string) ?? ''} onChange={(e) => set(f.key, e.target.value)} />;
                        break;
                    case 'select':
                        input = <ChoiceCards size="sm" allowEmpty={!f.required} value={(v as string) ?? null} onChange={(x) => set(f.key, x)} options={withEffects(f, f.options)} />;
                        break;
                    case 'multiselect':
                        input = <ChoiceCards size="sm" multiple value={(v as string[]) ?? []} onChange={(x) => set(f.key, x)} options={f.options} />;
                        break;
                    case 'jaw':
                        input = <ChoiceCards size="sm" value={(v as string) ?? null} onChange={(x) => set(f.key, x)} options={withEffects(f, JAW)} />;
                        break;
                    case 'yesno':
                        input = <ChoiceCards size="sm" columns={2} allowEmpty value={(v as string) ?? null} onChange={(x) => set(f.key, x)} options={withEffects(f, [{ value: 'yes', label: 'بله' }, { value: 'no', label: 'خیر' }])} />;
                        break;
                    case 'date':
                        input = <JalaliDateInput optional value={String(v ?? '')} onChange={(x) => set(f.key, x)} maxYear={1420} />;
                        break;
                    default:
                        input = <input className="input" value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)} />;
                }
                return <Field key={f.key} label={label} hint={f.hint || undefined} error={errors[`form.${f.key}`]} className={wide ? 'sm:col-span-2' : ''}>{input}</Field>;
            })}
        </div>
    );
}
