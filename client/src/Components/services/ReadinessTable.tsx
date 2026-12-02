/**
 * «آمادگی درمان‌ها» (decisions/0241, owner's ask 2026-11-07): one row per treatment, one dot per section of its
 * page, on top of «درمان‌ها». A dot opens the section that fixes it. Rows can be ticked for one bulk action,
 * «پزشکان مجاز برای انتخاب‌شده‌ها», which runs the treatment page's allowed-doctors rule for many treatments at
 * once. The server computes every cell and whether the treatment is ready (domain/services/readiness.ts, the same
 * function the treatment page's «کمبودها» reads, decisions/0301); this table only filters and links.
 * The table scrolls sideways inside its card on a phone, never the page: the grid's one column may shrink
 * below the table's width (`minmax(0,1fr)`), else the 640px table widened the whole page (owner's report
 * 2026-11-09); the treatment's name stays pinned while the dots scroll.
 */
import { Link, router } from '@inertiajs/react';
import { useMemo, useState } from 'react';
import { Badge, Modal, StatusDot } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { getJson } from '@/lib/http';
import { RefreshCw, Stethoscope } from '@/lib/icons';

/** A section of the treatment page, as the server names it. */
export type Section = 'price' | 'visits' | 'doctors' | 'fee' | 'process' | 'contract' | 'insurance' | 'materials' | 'lab' | 'conditions' | 'advice';
/** `na`: the section does not apply to this treatment (e.g. lab for a treatment without lab works). */
export type Cell = 'ok' | 'warn' | 'none' | 'na';
/** One missing thing, with the place on the treatment page that fixes it; `required` ones block «آماده». */
export interface Gap { section: Section | 'publish'; at: string; text: string; required: boolean }
/** One treatment's readiness, as server/src/domain/services/readiness.ts `treatmentReadiness` returns it. */
export interface ReadinessRow { id: number; name: string; category_path: string[]; published: boolean; ready: boolean; cells: Record<Section, Cell>; gaps: Gap[] }

/** The columns in the page's setup order, each with the place its dot opens. */
const COLUMNS: Array<{ key: Section; label: string; hash: string }> = [
    { key: 'price', label: 'قیمت', hash: 'about' },
    { key: 'visits', label: 'جلسه‌ها', hash: 'sessions' },
    { key: 'doctors', label: 'پزشکان', hash: 'team' },
    { key: 'fee', label: 'دستمزد', hash: 'fees' },
    { key: 'process', label: 'مسیر درمان', hash: 'path' },
    { key: 'contract', label: 'قرارداد', hash: 'letters' },
    { key: 'insurance', label: 'بیمه', hash: 'insurance' },
    { key: 'materials', label: 'مواد', hash: 'materials' },
    { key: 'lab', label: 'لابراتوار', hash: 'lab' },
    { key: 'conditions', label: 'شرط‌ها', hash: 'conditions' },
    { key: 'advice', label: 'توصیه‌ها', hash: 'advice' },
];

const CELL_WORDS: Record<Cell, string> = { ok: 'آماده', warn: 'ناقص یا پیش‌نویس تغییر می‌دهد', none: 'تنظیم نشده', na: 'لازم نیست' };
const CELL_TONE: Record<Cell, 'ok' | 'warn' | 'idle'> = { ok: 'ok', warn: 'warn', none: 'idle', na: 'idle' };

/** Ready is the server's word (published, and every required section ok), so this table and «کمبودها» never disagree. */
export const isReady = (r: ReadinessRow) => r.ready;

/** «N درمان آماده، M ناقص», for the disclosure's summary. */
export function readinessSummary(rows: ReadinessRow[]): string {
    const ready = rows.filter(isReady).length;
    return `${faNum(ready)} درمان آماده، ${faNum(rows.length - ready)} ناقص`;
}

export default function ReadinessTable({ rows: initial, doctors }: { rows: ReadinessRow[]; doctors: Array<{ id: number; name: string; color: string | null }> }) {
    const [rows, setRows] = useState(initial);
    const [onlyGaps, setOnlyGaps] = useState(false);
    const [top, setTop] = useState<string | null>(null);
    const [picked, setPicked] = useState<Set<number>>(new Set());
    const [bulk, setBulk] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const tops = useMemo(() => [...new Set(rows.map((r) => r.category_path[0] ?? 'بدون دسته'))], [rows]);
    const shown = rows.filter((r) => (!onlyGaps || !isReady(r)) && (top === null || (r.category_path[0] ?? 'بدون دسته') === top));
    const groups = useMemo(() => {
        const out = new Map<string, ReadinessRow[]>();
        for (const r of shown) {
            const k = r.category_path[0] ?? 'بدون دسته';
            out.set(k, [...(out.get(k) ?? []), r]);
        }
        return [...out.entries()];
    }, [shown]);
    const allShown = shown.length > 0 && shown.every((r) => picked.has(r.id));

    const refresh = async () => {
        setRefreshing(true);
        try {
            setRows((await getJson<{ rows: ReadinessRow[] }>(route('services.readiness'))).rows);
        } catch {
            /* the page's own rows stay; the next visit reloads them */
        } finally {
            setRefreshing(false);
        }
    };
    const toggle = (id: number) => setPicked((p) => {
        const n = new Set(p);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
    });
    const toggleAll = () => setPicked(allShown ? new Set() : new Set(shown.map((r) => r.id)));
    const chip = (on: boolean) => `shrink-0 rounded-full border px-3 py-1 text-[13px] ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-surface text-ink hover:border-brand-300'}`;

    return (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={chip(onlyGaps)} aria-pressed={onlyGaps} onClick={() => setOnlyGaps((v) => !v)}>فقط ناقص‌ها</button>
                {tops.length > 1 && tops.map((t) => <button key={t} type="button" className={chip(top === t)} aria-pressed={top === t} onClick={() => setTop(top === t ? null : t)}>{t}</button>)}
                <span className="ms-auto flex items-center gap-2">
                    {picked.size > 0 && <button type="button" className="btn-secondary min-h-9 text-[13px]" onClick={() => setBulk(true)}><Stethoscope size={16} />پزشکان مجاز برای انتخاب‌شده‌ها ({faNum(picked.size)})</button>}
                    <button type="button" className="btn-ghost min-h-9 px-2" aria-label="به‌روزرسانی" disabled={refreshing} onClick={refresh}><RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} /></button>
                </span>
            </div>
            {/* `relative`: the dots' screen-reader labels are absolutely placed and must stay inside the scroller. */}
            <div className="relative overflow-x-auto">
                <table className="w-full min-w-[760px] text-[13px]">
                    <thead>
                        <tr className="border-b border-line text-start text-muted">
                            <th className="w-8 py-2"><input type="checkbox" aria-label="انتخاب همه" checked={allShown} onChange={toggleAll} /></th>
                            <th className="sticky start-0 z-10 bg-surface py-2 pe-2 text-start font-medium">درمان</th>
                            {COLUMNS.map((c) => <th key={c.key} className="py-2 text-center font-medium">{c.label}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {groups.map(([group, items]) => (
                            <GroupRows key={group} group={group} items={items} picked={picked} onToggle={toggle} />
                        ))}
                        {!shown.length && <tr><td colSpan={COLUMNS.length + 2} className="py-6 text-center text-muted">{onlyGaps ? 'همهٔ درمان‌ها آماده‌اند.' : 'درمانی نیست.'}</td></tr>}
                    </tbody>
                </table>
            </div>
            <p className="text-[12px] text-faint">سبز: آماده · کهربایی: ناقص، یا پیش‌نویسِ منتشرنشده این بخش را تغییر می‌دهد · خاکستری: تنظیم نشده · «–»: برای این درمان لازم نیست. دستمزد، بیمه، مواد و توصیه‌ها اختیاری‌اند و درمان بدون آن‌ها هم «آماده» است.</p>
            {bulk && <BulkDoctors ids={[...picked]} names={rows.filter((r) => picked.has(r.id)).map((r) => r.name)} doctors={doctors} onClose={() => setBulk(false)} onDone={() => { setBulk(false); setPicked(new Set()); void refresh(); }} />}
        </div>
    );
}

/** One top category's heading row and its treatments. */
function GroupRows({ group, items, picked, onToggle }: { group: string; items: ReadinessRow[]; picked: Set<number>; onToggle: (id: number) => void }) {
    return (
        <>
            <tr className="bg-canvas"><td colSpan={COLUMNS.length + 2} className="px-2 py-1.5 font-semibold text-muted"><span className="sticky start-2">{group}</span></td></tr>
            {items.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0">
                    <td className="py-1.5"><input type="checkbox" aria-label={`انتخاب ${r.name}`} checked={picked.has(r.id)} onChange={() => onToggle(r.id)} /></td>
                    <td className="sticky start-0 z-10 max-w-40 bg-surface py-1.5 pe-2">
                        <Link href={route('services.edit', r.id)} className="font-medium text-ink hover:underline">{r.name}</Link>
                        {r.category_path.length > 1 && <span className="ms-2 text-[12px] text-faint">{r.category_path.slice(1).join(' ← ')}</span>}
                    </td>
                    {COLUMNS.map((c) => (
                        <td key={c.key} className="py-1.5 text-center">
                            <Link href={`${route('services.edit', r.id)}#${c.hash}`} className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-xl hover:bg-canvas" title={`${c.label}: ${CELL_WORDS[r.cells[c.key]]}`}>
                                {r.cells[c.key] === 'na'
                                    ? <span className="text-faint" aria-label={`${c.label}: ${CELL_WORDS.na}`}>–</span>
                                    : <StatusDot tone={CELL_TONE[r.cells[c.key]]}><span className="sr-only">{c.label}: {CELL_WORDS[r.cells[c.key]]}</span></StatusDot>}
                            </Link>
                        </td>
                    ))}
                </tr>
            ))}
        </>
    );
}

/** «پزشکان مجاز برای انتخاب‌شده‌ها»: one doctor, given or taken for every ticked treatment in one go. */
function BulkDoctors({ ids, names, doctors, onClose, onDone }: { ids: number[]; names: string[]; doctors: Array<{ id: number; name: string; color: string | null }>; onClose: () => void; onDone: () => void }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const apply = (staffId: number, allowed: boolean) => {
        setBusy(true);
        setError('');
        router.put(route('services.doctors.bulk'), { service_ids: ids, staff_id: staffId, allowed }, {
            preserveScroll: true,
            preserveState: true,
            onError: (e) => setError(Object.values(e)[0] ?? 'خطا در ذخیره'),
            onSuccess: onDone,
            onFinish: () => setBusy(false),
        });
    };
    return (
        <Modal open onClose={onClose} title="پزشکان مجاز برای انتخاب‌شده‌ها">
            <p className="mb-3 text-[13px] text-muted">برای {faNum(ids.length)} درمان: {names.join('، ')}. درمانی که نوبت خودش را ندارد تغییری نمی‌کند.</p>
            {error && <p className="mb-3 rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink" role="alert">{error}</p>}
            {!doctors.length && <p className="text-[13px] text-muted">پزشکی تعریف نشده است.</p>}
            <ul className="divide-y divide-line">
                {doctors.map((d) => (
                    <li key={d.id} className="flex min-h-12 items-center gap-3 py-1">
                        <span className="size-2.5 shrink-0 rounded-full" style={{ background: d.color ?? 'var(--color-brand-500)' }} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{d.name}</span>
                        <button type="button" className="btn-secondary min-h-9 text-[13px]" disabled={busy} onClick={() => apply(d.id, true)}>مجاز</button>
                        <button type="button" className="btn-ghost min-h-9 text-[13px] text-bad" disabled={busy} onClick={() => apply(d.id, false)}>برداشتن</button>
                    </li>
                ))}
            </ul>
            <div className="mt-4 flex justify-end"><Badge>هر تغییر بلافاصله ثبت می‌شود</Badge></div>
        </Modal>
    );
}
