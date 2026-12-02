/**
 * «شناسهٔ تماس‌گیرنده» on the desk (phase 11.7, decisions/0122): while the page is in front, it asks
 * every few seconds for calls the clinic's phone system reported and shows a card per call with whose
 * number it is (patient, a guardian's patient, an enquiry) and a link to open it, or «متقاضی تازه».
 *
 * Telefonchy's ringing event (decisions/0142) masks the number («0912****975»): the card then lists
 * every record it may be, and «متقاضی تازه» opens the form without a number to fill.
 *
 * Rules: only mounted where the clinic has a phone-system device or Telefonchy and the person sees patients
 * (`callerId` prop); a hidden tab does not ask; the last call shown is remembered for this tab, so
 * moving between pages does not ring again.
 * Never: ask while the tab is hidden, or keep the numbers beyond this tab.
 */
import { Link } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import { getJson } from '@/lib/http';
import { Phone, UserPlus, X } from '@/lib/icons';

interface CallMatch { type: 'patient' | 'guardian' | 'lead'; id: number; name: string; detail: string | null }
interface CallCard { id: number; number: string; at: string; matches: CallMatch[] }

const EVERY_MS = 5000;
const SEEN_KEY = 'callerId.seen';
const KIND = { patient: 'بیمار', guardian: 'همراهِ بیمار', lead: 'متقاضی' } as const;

const readSeen = () => {
    try {
        return Number(sessionStorage.getItem(SEEN_KEY) ?? 0) || 0;
    } catch {
        return 0;
    }
};
const writeSeen = (id: number) => {
    try {
        sessionStorage.setItem(SEEN_KEY, String(id));
    } catch {
        // A private window may refuse storage: a call may then show again after a page change.
    }
};

export default function CallerId() {
    const [cards, setCards] = useState<CallCard[]>([]);
    useEffect(() => {
        let stop = false;
        let timer = 0;
        const ask = async () => {
            if (!document.hidden) {
                try {
                    const { calls } = await getJson<{ calls: CallCard[] }>(`${route('calls.recent')}?after=${readSeen()}`);
                    if (!stop && calls.length) {
                        writeSeen(calls[calls.length - 1].id);
                        setCards((c) => [...c, ...calls].slice(-3));
                    }
                } catch {
                    // Offline or signed out: the next round asks again.
                }
            }
            if (!stop) timer = window.setTimeout(ask, EVERY_MS);
        };
        void ask();
        return () => { stop = true; clearTimeout(timer); };
    }, []);
    if (!cards.length) return null;
    const close = (id: number) => setCards((c) => c.filter((x) => x.id !== id));
    return (
        <div className="fixed bottom-20 start-4 z-40 grid w-[min(22rem,calc(100vw-2rem))] gap-2 lg:bottom-6" aria-live="polite">
            {cards.map((c) => (
                <div key={c.id} className="rounded-xl border border-line bg-surface p-3 shadow-float">
                    <div className="flex items-center gap-2">
                        <Phone size={18} className="text-brand-600" />
                        <span className="flex-1 font-semibold ltr text-end">{c.number}</span>
                        <button type="button" className="btn-ghost min-h-9 min-w-9" aria-label="بستن" onClick={() => close(c.id)}><X size={16} /></button>
                    </div>
                    {c.matches.length ? (
                        <ul className="mt-2 grid gap-1 text-[13px]">
                            {c.matches.map((m) => (
                                <li key={`${m.type}${m.id}`}>
                                    <Link href={m.type === 'lead' ? route('leads.show', m.id) : route('patients.show', m.id)} className="font-medium text-brand-700 hover:underline" onClick={() => close(c.id)}>{m.name}</Link>
                                    <span className="text-muted"> · {KIND[m.type]}{m.detail ? ` (${m.detail})` : ''}</span>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="mt-2 flex items-center justify-between gap-2 text-[13px] text-muted">
                            شمارهٔ ناشناس
                            <Link href={c.number.includes('*') ? route('leads.index') : `${route('leads.index')}?mobile=${encodeURIComponent(c.number)}`} className="btn-secondary min-h-9 text-[13px]" onClick={() => close(c.id)}><UserPlus size={15} />متقاضی تازه</Link>
                        </p>
                    )}
                </div>
            ))}
        </div>
    );
}
