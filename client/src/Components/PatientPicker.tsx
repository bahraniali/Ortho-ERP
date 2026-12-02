/**
 * The patient picker: type two characters or more and pick one of the clinic's patients. It only
 * reads (`patients.search` is scoped to the session's clinic on the server); it never opens a record,
 * so nothing here is audited: the page the pick leads to is.
 */
import { useEffect, useMemo, useState } from 'react';
import { MedicalAlerts } from '@/Components/MedicalHistory';
import { getJson, isAbort } from '@/lib/http';
import { Search } from '@/lib/icons';
import { toLatinDigits } from '@/lib/format';
import type { MedicalAlert } from '@/types';

/**
 * A patient found by name, mobile or national code (`patients.search`, ten at most, with medical
 * alerts), for the booking form, the unfiled-documents inbox, the waitlist and «امروز» (the header's
 * search is GlobalSearch, decisions/0274). A consultee without a treatment yet is marked «متقاضی» (decisions/0235, 0295).
 * onClear runs when the text is edited away from the picked patient, so a stale id is never booked. */
export function PatientPicker({ value, onPick, onClear, autoFocus = false }: { value: string; onPick: (p: { id: number; name: string; alerts?: MedicalAlert[] }) => void; onClear?: () => void; autoFocus?: boolean }) {
    const [q, setQ] = useState(value);
    const [items, setItems] = useState<Array<{ id: number; name: string; mobile: string | null; file_no: number | null; alerts: MedicalAlert[] }>>([]);
    const [openList, setOpenList] = useState(false);
    useEffect(() => setQ(value), [value]);
    const term = useMemo(() => toLatinDigits(q.trim()), [q]);
    useEffect(() => {
        if (term.length < 2 || term === value) return setItems([]);
        // Each new term cancels the previous search, waiting or in flight: otherwise a slower answer for
        // an older term could land last and replace the list for what is typed now.
        const request = new AbortController();
        const t = setTimeout(() => getJson<typeof items>(route('patients.search', { q: term }), { signal: request.signal }).then((r) => { setItems(r); setOpenList(true); }).catch((e) => isAbort(e) || setItems([])), 250);
        return () => {
            clearTimeout(t);
            request.abort();
        };
    }, [term]);
    return (
        <div className="relative">
            <div className="relative">
                <Search size={16} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-faint" />
                <input className="input pr-9" placeholder="نام، موبایل یا کد ملی" value={q} onChange={(e) => { setQ(e.target.value); if (value && e.target.value !== value) onClear?.(); }} onFocus={() => items.length && setOpenList(true)} aria-autocomplete="list" autoFocus={autoFocus} />
            </div>
            {openList && items.length > 0 && (
                <ul className="pop-in absolute inset-x-0 top-full z-10 mt-1 max-h-60 overflow-y-auto rounded-xl border border-line bg-surface shadow-float" role="listbox">
                    {items.map((p) => (
                        <li key={p.id}>
                            <button type="button" role="option" aria-selected={false} className="flex min-h-11 w-full items-center justify-between px-3 py-2 text-right hover:bg-canvas" onClick={() => { onPick(p); setOpenList(false); }}>
                                <span className="flex flex-wrap items-center gap-2">{p.name}{!p.file_no && <LeadTag />}<MedicalAlerts alerts={p.alerts} compact /></span><span className="ltr text-[12px] text-faint">{p.mobile}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/** «متقاضی»: someone who only came to ask and has no file number yet; their record opens on the consultation's page (decisions/0235). */
export function LeadTag() {
    return <span className="rounded-full bg-sun px-2 py-0.5 text-[11px] text-sun-ink">متقاضی</span>;
}
