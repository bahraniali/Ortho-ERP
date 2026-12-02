/**
 * A document kind, chosen from the clinic's kinds by group (decisions/0064). Used where a file is
 * filed outside the patient page: the unfiled inbox and the review page.
 */
import type { KindGroup } from '@/Components/PatientDocuments';

/** The document-kind picker, grouped as the clinic set its kinds up. */
export default function KindSelect({ groups, value, onChange }: { groups: KindGroup[]; value: string; onChange: (v: string) => void }) {
    return (
        <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="">انتخاب کنید</option>
            {groups.map((g) => (
                <optgroup key={g.key} label={g.label}>
                    {g.kinds.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}
                </optgroup>
            ))}
        </select>
    );
}
