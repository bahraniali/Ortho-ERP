/**
 * The patient at a glance in the calendar's appointment panel (decisions/0204): labels, last and next
 * visit, balance, open bundles with their state, open work and the next visits, so reception answers
 * the usual questions without leaving the calendar. Read from `patients.glance` (audited on the server).
 */
import { useEffect, useState } from 'react';
import { Badge } from '@/Components/ui';
import OpenWorkBar, { type OpenWork } from '@/Components/OpenWorkBar';
import { StateChip, bundleTitle, type Bundle } from '@/Components/patient/BundleCards';
import { faDayShort, money, toPersianDigits } from '@/lib/format';
import { getJson } from '@/lib/http';

interface Glance {
    patient: { id: number; name: string; file_no: number | null };
    facts: { last_visit: string | null; next_visit: string | null; balance: number; tags: string[] };
    bundles: Array<{ id: number; title: string | null; opened_on: string; state: Bundle['state']; balance: number }>;
    upcoming: Array<{ id: number; day: string; start: string; type: string; clinician: string | null }>;
    open_work: OpenWork[];
}

export default function PatientGlance({ patientId }: { patientId: number }) {
    const [g, setG] = useState<Glance | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        getJson<Glance>(route('patients.glance', patientId)).then(setG).catch(() => setFailed(true));
    }, [patientId]);
    if (failed) return null;
    if (!g) return <p className="text-[12px] text-faint">در حال خواندن پرونده…</p>;
    const { facts } = g;
    return (
        <div className="grid gap-3 rounded-xl border border-line p-3 text-[13px]">
            {facts.tags.length > 0 && <div className="flex flex-wrap gap-1">{facts.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>}
            <dl className="grid grid-cols-2 gap-2">
                <div><dt className="text-faint">آخرین ویزیت</dt><dd>{facts.last_visit ? faDayShort(facts.last_visit) : '—'}</dd></div>
                <div><dt className="text-faint">مانده حساب</dt><dd className={facts.balance > 0 ? 'text-bad' : ''}>{facts.balance > 0 ? `بدهکار ${money(facts.balance)}` : facts.balance < 0 ? `بستانکار ${money(-facts.balance)}` : 'تسویه'}</dd></div>
            </dl>
            {g.bundles.length > 0 && (
                <ul className="grid gap-1">
                    {g.bundles.map((b) => (
                        <li key={b.id} className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">{bundleTitle({ title: b.title, opened_on: b.opened_on } as Bundle, g.patient.name)}</span>
                            <StateChip state={b.state} />
                        </li>
                    ))}
                </ul>
            )}
            {g.upcoming.length > 0 && (
                <div>
                    <p className="text-faint">نوبت‌های بعدی</p>
                    <ul>{g.upcoming.map((a) => <li key={a.id}>{faDayShort(a.day)} ساعت {toPersianDigits(a.start)} · {a.type}{a.clinician ? ` · ${a.clinician}` : ''}</li>)}</ul>
                </div>
            )}
            {g.open_work.length > 0 && <OpenWorkBar items={g.open_work} />}
        </div>
    );
}
