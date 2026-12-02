/**
 * «جستجو» from any page (Ctrl+K, decisions/0128, 0274): one box that finds patients, enquiries
 * («متقاضیان»), the person's own open tasks and payments by tracking code or reference, each in its own
 * group, plus the settings screens whose name matches (decisions/0241). With nothing typed it shows the
 * patients this person opened lately (decisions/0204).
 * Rules: the server answers only the groups this person may search (route `search`); this dialog never
 * hides or adds a group by itself. A hit opens its own page through `route(name, id)`; a «متقاضی» patient's
 * record sends them on to their consultation (decisions/0235). Arrow keys move across every group,
 * Enter opens, Escape closes.
 * Never: open a record here (nothing is audited until the page a hit leads to opens), or cache answers.
 */
import { router } from '@inertiajs/react';
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Modal } from '@/Components/ui';
import { LeadTag } from '@/Components/PatientPicker';
import { faNum, money, toLatinDigits, toPersianDigits } from '@/lib/format';
import { getJson, isAbort } from '@/lib/http';
import { CheckSquare, Receipt, Search, UserPlus, Users } from '@/lib/icons';
import { searchSettings, useSettingsMenu } from '@/lib/settingsMenu';

/** One hit as the server sends it (domain/search/globalSearch.ts). */
interface Hit { id: number; title: string; detail: string | null; file_no?: number | null; amount?: number; route: string; route_id: number }
type GroupKey = 'patients' | 'leads' | 'tasks' | 'payments';
type Answer = Partial<Record<GroupKey, Hit[]>>;
interface Recent { id: number; name: string; mobile: string | null; file_no: number | null }

/** A row the keyboard can reach, whatever group it belongs to. */
interface Row { key: string; href: string; icon: ReactNode; title: ReactNode; detail: ReactNode }
interface Section { label: string; rows: Row[] }

/** The fewest characters the server searches (MIN_TERM there). */
const MIN_TERM = 2;

const GROUPS: Array<{ key: GroupKey; label: string; icon: ReactNode }> = [
    { key: 'patients', label: 'بیماران', icon: <Users size={16} /> },
    { key: 'leads', label: 'متقاضیان', icon: <UserPlus size={16} /> },
    { key: 'tasks', label: 'کارهای من', icon: <CheckSquare size={16} /> },
    { key: 'payments', label: 'پرداخت‌ها', icon: <Receipt size={16} /> },
];

const digits = (s: string | null | undefined) => (s ? <span className="ltr">{toPersianDigits(s)}</span> : null);

function hitRow(group: GroupKey, icon: ReactNode, h: Hit): Row {
    const title = group === 'patients' ? <>{h.title}{h.file_no ? <span className="ms-2 text-[12px] text-faint">پروندهٔ {faNum(h.file_no)}</span> : <span className="ms-2"><LeadTag /></span>}</> : h.title;
    const detail = group === 'payments' ? <>{digits(h.detail)} · {money(h.amount)}</> : group === 'tasks' ? h.detail : digits(h.detail);
    return { key: `${group}:${h.id}`, href: route(h.route, h.route_id), icon, title, detail };
}

/** The server's search for the typed term; each new term cancels the previous one, waiting or in flight. */
function useSearch(term: string): Answer {
    const [answer, setAnswer] = useState<Answer>({});
    useEffect(() => {
        if (term.length < MIN_TERM) return setAnswer({});
        const request = new AbortController();
        const t = setTimeout(() => getJson<Answer>(route('search', { q: term }), { signal: request.signal }).then(setAnswer).catch((e) => isAbort(e) || setAnswer({})), 250);
        return () => {
            clearTimeout(t);
            request.abort();
        };
    }, [term]);
    return answer;
}

/** The dialog; `onClose` runs on Escape, on the backdrop and after a pick. `recentOn`: the person sees patients. */
export default function GlobalSearch({ onClose, recentOn }: { onClose: () => void; recentOn: boolean }) {
    const [query, setQuery] = useState('');
    const [recent, setRecent] = useState<Recent[]>([]);
    const [active, setActive] = useState(0);
    const term = useMemo(() => toLatinDigits(query.trim()), [query]);
    const answer = useSearch(term);
    const settingsMenu = useSettingsMenu();
    useEffect(() => {
        if (recentOn) getJson<Recent[]>(route('patients.recent')).then(setRecent).catch(() => setRecent([]));
    }, [recentOn]);

    const sections: Section[] = useMemo(() => {
        if (term.length < MIN_TERM) {
            return [{ label: 'بیماران اخیر', rows: recent.map((p) => hitRow('patients', <Users size={16} />, { id: p.id, title: p.name, detail: p.mobile, file_no: p.file_no, route: 'patients.show', route_id: p.id })) }];
        }
        const found = GROUPS.map((g) => ({ label: g.label, rows: (answer[g.key] ?? []).map((h) => hitRow(g.key, g.icon, h)) }));
        // Never more than five settings: the dialog stays a search of the clinic's records.
        const settings = searchSettings(settingsMenu, term, 5).map((i) => ({ key: `settings:${i.route}`, href: route(i.route), icon: i.icon, title: i.label, detail: i.hint }));
        return [...found, { label: 'تنظیمات', rows: settings }];
    }, [term, answer, recent, settingsMenu]);
    const visible = sections.filter((s) => s.rows.length > 0);
    const rows = visible.flatMap((s) => s.rows);
    // Where each section's rows start in `rows`, so the arrow keys run on across groups.
    const starts = visible.map((_, si) => visible.slice(0, si).reduce((n, s) => n + s.rows.length, 0));
    useEffect(() => setActive(0), [term, answer]);

    const go = (href: string) => {
        onClose();
        router.visit(href);
    };
    const onKey = (e: KeyboardEvent) => {
        if (!rows.length) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % rows.length); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + rows.length) % rows.length); }
        else if (e.key === 'Enter') { e.preventDefault(); go(rows[Math.min(active, rows.length - 1)].href); }
    };
    const searched = term.length >= MIN_TERM;
    return (
        <Modal open onClose={onClose} title="جستجو">
            <div className="relative">
                <Search size={16} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-faint" />
                <input className="input pr-9" placeholder="بیمار، متقاضی، کار یا کد پیگیری" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} autoFocus role="combobox" aria-expanded={rows.length > 0} aria-controls="global-search-results" aria-activedescendant={rows.length ? `global-search-${active}` : undefined} />
            </div>
            <div id="global-search-results" role="listbox" className="mt-2 max-h-[60vh] overflow-y-auto">
                {visible.map((s, si) => (
                    <div key={s.label} className="mt-3">
                        <p className="mb-1 text-[12px] text-faint">{s.label}</p>
                        <ul className="divide-y divide-line rounded-xl border border-line">
                            {s.rows.map((r, ri) => {
                                const i = starts[si] + ri;
                                return (
                                    <li key={r.key} id={`global-search-${i}`} role="option" aria-selected={i === active}>
                                        <button type="button" className={`flex min-h-11 w-full items-center gap-2 px-3 py-2 text-right hover:bg-canvas ${i === active ? 'bg-canvas' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => go(r.href)}>
                                            <span className="text-brand-700 [&>svg]:size-4">{r.icon}</span>
                                            <span className="flex-1">{r.title}</span>
                                            <span className="text-[12px] text-faint">{r.detail}</span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}
                {searched && rows.length === 0 && <p className="mt-4 text-center text-[13px] text-faint">چیزی پیدا نشد.</p>}
            </div>
            <p className="mt-3 hidden text-[12px] text-faint lg:block">روی رایانه با Ctrl+K هم باز می‌شود؛ با کلیدهای جهت بین نتیجه‌ها بروید و با Enter باز کنید.</p>
        </Modal>
    );
}
