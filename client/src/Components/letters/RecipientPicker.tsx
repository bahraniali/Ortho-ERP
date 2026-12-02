import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/Components/ui';
import { getJson, isAbort, postJson } from '@/lib/http';

/**
 * The letter's «به:» field (decisions/0283): typing opens the clinic's «پزشکان همکار» and, from two letters on,
 * the verified doctors of Ortho.ir's directory (marked «ارتو»). Picking a colleague fills name, specialty and
 * mobile; picking an Ortho.ir doctor saves them on the list first (their mobile is not public, so it is typed once).
 * Typing a new name still works: the doctor joins the list when the letter is sent.
 */

export interface Colleague { id: number; name: string; specialty: string | null; city: string | null; mobile: string | null; ortho_id: string | null }
interface OrthoDoctor { ortho_id: string; name: string; city: string | null; medical_code: string | null; colleague_id: number | null }
interface Found { colleagues: Colleague[]; ortho: OrthoDoctor[]; ortho_state: string | null }

export default function RecipientPicker({ value, onChange, onPick }: { value: string; onChange: (name: string) => void; onPick: (c: { name: string; specialty: string | null; mobile: string | null }) => void }) {
    const [open, setOpen] = useState(false);
    const [found, setFound] = useState<Found>({ colleagues: [], ortho: [], ortho_state: null });
    const [saving, setSaving] = useState(false);
    const box = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => {
            getJson<Found>(route('colleagues.find', { q: value }), { signal: ctrl.signal }).then(setFound, (e) => !isAbort(e) && setFound({ colleagues: [], ortho: [], ortho_state: null }));
        }, 250);
        return () => {
            window.clearTimeout(timer);
            ctrl.abort();
        };
    }, [value, open]);

    useEffect(() => {
        const away = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
        document.addEventListener('mousedown', away);
        return () => document.removeEventListener('mousedown', away);
    }, []);

    const pickColleague = (c: Colleague) => {
        onPick({ name: c.name, specialty: c.specialty, mobile: c.mobile });
        setOpen(false);
    };
    const pickOrtho = async (d: OrthoDoctor) => {
        setSaving(true);
        try {
            await postJson<{ id: number }>(route('colleagues.store'), { name: d.name, city: d.city, ortho_id: d.ortho_id });
            onPick({ name: d.name, specialty: null, mobile: null });
            setOpen(false);
        } finally {
            setSaving(false);
        }
    };
    const ortho = found.ortho.filter((d) => !d.colleague_id);
    const empty = !found.colleagues.length && !ortho.length;

    return (
        <div ref={box} className="relative">
            <input className="input" value={value} placeholder="نام پزشک را بنویسید یا از فهرست انتخاب کنید" onFocus={() => setOpen(true)} onChange={(e) => { onChange(e.target.value); setOpen(true); }} role="combobox" aria-expanded={open} aria-autocomplete="list" />
            {open && (
                <div className="pop-in absolute inset-x-0 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded-xl border border-line bg-surface shadow-float" role="listbox">
                    {found.colleagues.map((c) => (
                        <button key={c.id} type="button" role="option" aria-selected={false} className="flex w-full items-center gap-2 px-3 py-2 text-right hover:bg-canvas" onClick={() => pickColleague(c)}>
                            <span className="min-w-0 flex-1">
                                <span className="block truncate font-medium">{c.name}</span>
                                <span className="block truncate text-[12px] text-faint">{[c.specialty, c.city].filter(Boolean).join('، ') || 'پزشکان همکار'}</span>
                            </span>
                            {c.ortho_id && <Badge tone="brand">ارتو</Badge>}
                        </button>
                    ))}
                    {ortho.length > 0 && <p className="border-t border-line px-3 pt-2 pb-1 text-[12px] text-faint">پزشکان ارتو</p>}
                    {ortho.map((d) => (
                        <button key={d.ortho_id} type="button" role="option" aria-selected={false} disabled={saving} className="flex w-full items-center gap-2 px-3 py-2 text-right hover:bg-canvas" onClick={() => pickOrtho(d)}>
                            <span className="min-w-0 flex-1">
                                <span className="block truncate font-medium">{d.name}</span>
                                <span className="block truncate text-[12px] text-faint">{[d.city, d.medical_code && `نظام پزشکی ${d.medical_code}`].filter(Boolean).join('، ')}</span>
                            </span>
                            <Badge tone="brand">ارتو</Badge>
                        </button>
                    ))}
                    {empty && <p className="px-3 py-3 text-[13px] text-muted">{value.trim() ? 'پزشکی با این نام در فهرست نیست؛ نامه که ارسال شود، به فهرست اضافه می‌شود.' : 'هنوز پزشکی در فهرست نیست.'}</p>}
                </div>
            )}
        </div>
    );
}
