/**
 * «تیم درمان» of a service (decisions/0202): the roles a treatment of it needs when more than one doctor
 * does it (an implant's surgeon and prosthodontist). Each role has a name, its share of the treatment's
 * money in the doctors' earnings, the specialty it is usually filled from, and the process stages its
 * person does. No roles = one doctor, as before. The server checks that shares add up to 100.
 */
import { ChoiceCards, Field, NumberInput } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { Plus, Trash2 } from '@/lib/icons';

/** A role as the definition stores it. */
export interface TeamRole { code: string; label: string; split: number; specialty?: string; stages: string[] }

/** Inputs: the roles, a change handler, the process's stages, the specialties and the draft's error lookup. */
export default function TeamEditor({ value, onChange, stages, specialties, error }: {
    value: TeamRole[];
    onChange: (v: TeamRole[]) => void;
    stages: Array<{ key: string; label: string }>;
    specialties: Record<string, string>;
    error: (key: string) => string | undefined;
}) {
    const set = (i: number, patch: Partial<TeamRole>) => onChange(value.map((r, k) => (k === i ? { ...r, ...patch } : r)));
    const add = () => {
        const used = new Set(value.map((r) => r.code));
        let n = value.length + 1;
        while (used.has(`role${n}`)) n++;
        const rest = 100 - value.reduce((s, r) => s + r.split, 0);
        onChange([...value, { code: `role${n}`, label: value.length ? '' : 'پزشک اصلی', split: Math.max(0, rest), stages: [] }]);
    };
    const total = value.reduce((s, r) => s + r.split, 0);
    const takenElsewhere = (i: number) => new Set(value.flatMap((r, k) => (k === i ? [] : r.stages)));
    return (
        <div className="grid gap-4">
            <p className="text-[13px] text-muted">برای درمانی که چند پزشک انجام می‌دهند. نقش اول پزشک اصلی درمان است؛ نوبت هر مرحله با فرد همان نقش گرفته می‌شود و کارکرد به نسبت سهم‌ها تقسیم می‌شود.</p>
            {value.map((r, i) => (
                <div key={r.code} className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-3">
                    <Field label="نام نقش" error={error(`team.${i}.label`)}><input className="input" value={r.label} placeholder="مثلاً جراح" onChange={(e) => set(i, { label: e.target.value })} /></Field>
                    <Field label="سهم این نقش (٪)" hint="تقسیم دستمزد این درمان بین نقش‌ها؛ خود دستمزد در «دستمزد پزشکان»." error={error(`team.${i}.split`)}><NumberInput className="input" value={r.split} onChange={(e) => set(i, { split: Math.round(Number(e.target.value) || 0) })} /></Field>
                    <Field label="تخصص معمول">
                        <select className="input" value={r.specialty ?? ''} onChange={(e) => set(i, { specialty: e.target.value || undefined })}>
                            <option value="">—</option>
                            {Object.entries(specialties).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                        </select>
                    </Field>
                    {stages.length > 0 && (
                        <div className="sm:col-span-3">
                            <Field label="مرحله‌هایی که این نقش انجام می‌دهد" hint="مرحله‌های بی‌نقش با پزشک اصلی است." error={error(`team.${i}.stages`)}>
                                <ChoiceCards size="sm" columns={3} multiple value={r.stages} onChange={(v) => set(i, { stages: v })} options={stages.map((st) => ({ value: st.key, label: st.label, disabled: takenElsewhere(i).has(st.key) }))} />
                            </Field>
                        </div>
                    )}
                    <div className="flex justify-end sm:col-span-3">
                        <button type="button" className="btn-ghost text-bad" aria-label={`حذف نقش ${r.label}`} onClick={() => onChange(value.filter((_, k) => k !== i))}><Trash2 size={16} />حذف نقش</button>
                    </div>
                </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" className="btn-secondary" disabled={value.length >= 6} onClick={add}><Plus size={16} />افزودن نقش</button>
                {value.length > 0 && <span className={`text-[13px] ${total === 100 ? 'text-muted' : 'text-bad'}`}>جمع سهم‌ها: {faNum(total)}٪</span>}
            </div>
            {error('team') && <p className="text-[13px] text-bad">{error('team')}</p>}
        </div>
    );
}
