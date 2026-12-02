/**
 * «نامهٔ تازه» from the patient page (decisions/0086, 0201). Two ways in: «درخواست کار», the work picked
 * tooth first, which makes one referral per specialty with the text built from the work; and «نامهٔ
 * دیگر», a template that asks for no work (an opinion, a clearance, a report). Teeth the chart marks
 * for extraction, carious or fractured start in the request, so the letter follows the record.
 * Its own file, loaded when opened: the patient page does not carry the arch or the forms.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import { ChoiceCards, Field, Modal } from '@/Components/ui';
import { Check } from '@/lib/icons';
import type { TreatmentOption } from '@/Components/services/treatmentLinks';
import WorkPicker, { lettersOf, type LetterWork, type RequestItem } from './WorkPicker';

/** The work the patient's tooth chart already asks for: «کشیدن» for teeth to extract, «ترمیم» for carious or fractured ones. */
export function workFromChart(teeth: Record<string, string>): RequestItem[] {
    const of = (states: string[]) => Object.entries(teeth).filter(([, s]) => states.includes(s)).map(([t]) => Number(t)).sort((a, b) => a - b);
    const extract = of(['to_extract']);
    const restore = of(['caries', 'fractured']);
    return [...(extract.length ? [{ code: 'extraction', details: { teeth: extract } }] : []), ...(restore.length ? [{ code: 'restoration', details: { teeth: restore } }] : [])];
}

/** Inputs: the patient, the templates for other letters, the work on offer, the active treatments (with the
 * letters each one's page suggests, offered first) and the chart's teeth. */
export default function NewLetter({ onClose, patientId, templates, work, treatments, chartTeeth }: {
    onClose: () => void;
    patientId: number;
    templates: Array<{ code: string; name: string }>;
    work: LetterWork | null;
    treatments: TreatmentOption[];
    chartTeeth: Record<string, string>;
}) {
    const [mode, setMode] = useState<'work' | 'other'>(work ? 'work' : 'other');
    const firstTreatment = treatments.length === 1 ? treatments[0].id : (null as number | null);
    const asked = useForm({ items: workFromChart(chartTeeth), treatment_id: firstTreatment });
    const other = useForm({ template: '', treatment_id: firstTreatment });
    const form = mode === 'work' ? asked : other;
    const letters = work ? lettersOf(asked.data.items, work) : [];
    const setTreatment = (id: number | null) => (mode === 'work' ? asked.setData('treatment_id', id) : other.setData('treatment_id', id));
    // The chosen treatment's own letters come first, marked, so its usual letter is one tap (decisions/0211).
    const suggested = treatments.find((t) => t.id === other.data.treatment_id)?.letters ?? [];
    const ordered = [...templates.filter((t) => suggested.includes(t.code)), ...templates.filter((t) => !suggested.includes(t.code))];
    const submit = () => (mode === 'work' ? asked.post(route('letters.store', patientId)) : other.post(route('letters.store', patientId)));
    return (
        <Modal open onClose={onClose} title="نامهٔ تازه" wide>
            <div className="grid gap-4">
                {work && templates.length > 0 && (
                    <ChoiceCards size="sm" columns={2} value={mode} onChange={setMode} options={[{ value: 'work', label: 'درخواست کار از همکار' }, { value: 'other', label: 'نامهٔ دیگر' }]} />
                )}
                {mode === 'work' && work ? (
                    <WorkPicker work={work} value={asked.data.items} onChange={(items) => asked.setData('items', items)} errors={asked.errors as Record<string, string>} />
                ) : (
                    <>
                        <ChoiceCards value={other.data.template} onChange={(v) => other.setData('template', v)} options={ordered.map((t) => ({ value: t.code, label: t.name, hint: suggested.includes(t.code) ? 'نامهٔ این درمان' : undefined }))} columns={2} />
                        {other.errors.template && <p className="text-[13px] text-bad">{other.errors.template}</p>}
                    </>
                )}
                {treatments.length > 1 && (
                    <Field label="درمان" error={form.errors.treatment_id}>
                        <select className="input" value={form.data.treatment_id ?? ''} onChange={(e) => setTreatment(e.target.value ? Number(e.target.value) : null)}>
                            <option value="">بدون درمان مشخص</option>
                            {treatments.map((t) => <option key={t.id} value={t.id}>{t.service}</option>)}
                        </select>
                    </Field>
                )}
                <div className="flex justify-end">
                    <button type="button" className="btn-primary" disabled={form.processing || (mode === 'work' ? !asked.data.items.length : !other.data.template)} onClick={submit}>
                        <Check size={16} />{mode === 'work' && letters.length > 1 ? `نوشتن ${letters.length.toLocaleString('fa-IR')} پیش‌نویس` : 'نوشتن پیش‌نویس'}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
