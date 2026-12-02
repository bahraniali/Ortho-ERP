/**
 * «تیم درمان» on a treatment (decisions/0202): who fills each role its service names (e.g. «جراح» and
 * «پروتز» of an implant), and, for whoever manages treatments, a sheet to change them. The first role
 * leads and is the treatment's doctor; each role's visits are booked with its person. The server checks
 * every choice (domain/treatments/team.ts).
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Field, Modal } from '@/Components/ui';
import { Pencil } from '@/lib/icons';

/** One role and its person, as the patient page receives it. */
export interface TeamMember { role: string; label: string; split: number; staff_id: number | null; name: string | null }

/** The roles as a definition list, with a change button for `canEdit`. */
export default function CareTeam({ treatmentId, team, clinicians, canEdit }: { treatmentId: number; team: TeamMember[]; clinicians: Array<{ id: number; name: string }>; canEdit: boolean }) {
    const [editing, setEditing] = useState(false);
    return (
        <div className="col-span-2">
            <dt className="flex items-center gap-2 text-faint">
                تیم درمان
                {canEdit && <button type="button" className="btn-ghost min-h-8 px-2 text-[12px]" onClick={() => setEditing(true)}><Pencil size={14} />تغییر</button>}
            </dt>
            <dd className="mt-1 flex flex-wrap gap-x-4 gap-y-1 font-medium">
                {team.map((m) => <span key={m.role}><span className="font-normal text-faint">{m.label}: </span>{m.name ?? 'تعیین نشده'}</span>)}
            </dd>
            {editing && <TeamSheet treatmentId={treatmentId} team={team} clinicians={clinicians} onClose={() => setEditing(false)} />}
        </div>
    );
}

function TeamSheet({ treatmentId, team, clinicians, onClose }: { treatmentId: number; team: TeamMember[]; clinicians: Array<{ id: number; name: string }>; onClose: () => void }) {
    const form = useForm({ team: Object.fromEntries(team.map((m) => [m.role, m.staff_id])) as Record<string, number | null> });
    const errors = form.errors as Record<string, string>;
    return (
        <Modal open onClose={onClose} title="تیم درمان">
            <div className="grid gap-4">
                {team.map((m, k) => (
                    <Field key={m.role} label={`${m.label} (${m.split.toLocaleString('fa-IR')}٪ کارکرد)`} hint={k === 0 ? 'پزشک اصلی این درمان' : undefined} error={errors[`team.${m.role}`]}>
                        <select className="input" value={form.data.team[m.role] ?? ''} onChange={(e) => form.setData('team', { ...form.data.team, [m.role]: e.target.value ? Number(e.target.value) : null })}>
                            <option value="">تعیین نشده</option>
                            {clinicians.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                    </Field>
                ))}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.put(route('treatments.team', treatmentId), { preserveScroll: true, onSuccess: onClose })}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
