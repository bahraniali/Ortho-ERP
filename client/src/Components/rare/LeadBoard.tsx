/**
 * The CRM board of consultations (decisions/0234, owner's ask 2026-11-03): a column per step of the path
 * («تازه»، «تماس گرفته شد»، «نوبت گرفت»، «مشاوره شد») and per outcome («شروع درمان»، «درمان در آینده»،
 * «انصراف»). On a wide screen the columns sit side by side and a card is dragged to another step; on a
 * phone one column shows at a time, picked from the chips above, and each card has «انتقال به…», a stage selector
 * (decisions/0302, the review of 2026-11-09). Since 2026-11-15 a card is dragged by its grip (⋮⋮) with a finger as
 * well as a mouse (lib/pointerDrag.ts, owner: «درگ اند دراپ‌ها در موبایل کار نمی‌کنه»): on a phone onto a chip above.
 *
 * Rules: a card dragged to «درمان در آینده» or «انصراف» opens the reason form (the server refuses either
 * without one); a card dragged to «نوبت گرفت» opens its booking form on the lead page, since a lead is
 * «نوبت گرفت» only once its visit is on the calendar, and nothing is dropped on «مشاوره شد» (the visit done
 * moves it) or «شروع درمان» (a treatment start) (owner 2026-11-10, decisions/0303). The server re-checks
 * every move. Loaded lazily with the background file (Components/rare, lib/chunks.ts).
 */
import { Link, router } from '@inertiajs/react';
import { useState } from 'react';
import { Badge } from '@/Components/ui';
import { faDateTime, faDay, faNum } from '@/lib/format';
import { Calendar, GripVertical, Phone } from '@/lib/icons';
import { usePointerDrag } from '@/lib/pointerDrag';
import { STATUS_TONES, type Lead, type LeadStatus } from '@/Pages/Leads/Index';

import LeadOutcomeModal, { type Outcome, type Reason } from '@/Components/rare/LeadOutcomeModal';

/** One card: a lead and the time of its upcoming consultation visit. */
export type BoardCard = Lead & { consult_at: string | null };

const OPEN: LeadStatus[] = ['new', 'contacted', 'booked', 'consulted'];

export default function LeadBoard({ board, columns, statuses, sources, reasons, recentDays, canMove }: {
    board: Record<LeadStatus, BoardCard[]>;
    columns: LeadStatus[];
    statuses: Record<LeadStatus, string>;
    sources: Record<string, string>;
    reasons: Record<Outcome, Reason[]>;
    recentDays: number;
    canMove: boolean;
}) {
    const [phoneColumn, setPhoneColumn] = useState<LeadStatus>('new');
    const [closing, setClosing] = useState<{ id: number; outcome: Outcome } | null>(null);
    // A column is named by its status word, the same as on the lead page and in the filters (decisions/0321): before
    // it the board had its own shorter names, and a person had to learn two words for one step.
    const head = (c: LeadStatus) => statuses[c];
    const accepts = (c: LeadStatus) => canMove && c !== 'won' && c !== 'consulted';

    /** Move a card to another column: an outcome asks its reason first, «نوبت گرفت» opens the booking; «مشاوره شد» and «شروع درمان» are never targets. */
    const move = (id: number, c: LeadStatus) => {
        const from = columns.find((col) => board[col].some((card) => card.id === id));
        if (!id || !from || from === c || from === 'won' || !accepts(c)) return;
        if (c === 'booked') router.visit(`${route('leads.show', id)}?book=1`);
        else if (c === 'deferred' || c === 'lost') setClosing({ id, outcome: c });
        else router.post(route('leads.status', id), { status: c }, { preserveScroll: true, preserveState: true });
    };
    const { handle, dragging, over } = usePointerDrag<number>((id, key) => move(id, key as LeadStatus));
    const target = (c: LeadStatus) => dragging !== null && over === c && accepts(c);

    const column = (c: LeadStatus) => (
        <section
            key={c}
            aria-label={head(c)}
            data-drop={c}
            className={`flex min-h-40 flex-col rounded-xl border bg-canvas ${target(c) ? 'border-brand-500 bg-brand-50' : 'border-line'}`}
        >
            <header className="flex items-baseline justify-between gap-2 px-3 py-2">
                <h2 className="text-[14px] font-medium">{head(c)} <Badge tone={STATUS_TONES[c]}>{faNum(board[c].length)}</Badge></h2>
                {(c === 'won' || c === 'lost') && <span className="text-[12px] text-muted">{faNum(recentDays)} روز اخیر</span>}
            </header>
            <ul className="grid content-start gap-2 px-2 pb-2">
                {board[c].map((card) => (
                    <li key={card.id} data-drag-item className={`flex items-stretch gap-1 rounded-xl ${dragging === card.id ? 'shadow-float' : ''}`}>
                        {canMove && c !== 'won' && <span className="flex w-8 shrink-0 cursor-grab select-none items-center justify-center rounded-xl text-faint active:cursor-grabbing" title="برای جابه‌جایی بکشید" aria-hidden {...handle(card.id)}><GripVertical size={18} /></span>}
                        <div className="min-w-0 flex-1">
                        <BoardCardView card={card} sources={sources} />
                        {canMove && c !== 'won' && (
                            <select className="input mt-1 lg:hidden" aria-label={`انتقال ${card.name}`} value="" onChange={(e) => move(card.id, e.target.value as LeadStatus)}>
                                <option value="">انتقال به…</option>
                                {columns.filter((x) => x !== c && accepts(x)).map((x) => <option key={x} value={x}>{head(x)}</option>)}
                            </select>
                        )}
                        </div>
                    </li>
                ))}
                {!board[c].length && <li className="px-2 py-4 text-center text-[12px] text-faint">{c === 'won' ? 'با شروع درمان به اینجا می‌آید.' : 'خالی'}</li>}
            </ul>
        </section>
    );

    return (
        <>
            {/* Phone: one column at a time. */}
            <div className="lg:hidden">
                <div className="mb-3 flex gap-2 overflow-x-auto pb-1" role="tablist">
                    {columns.map((c) => (
                        <button key={c} type="button" role="tab" aria-selected={phoneColumn === c} onClick={() => setPhoneColumn(c)} data-drop={c}
                            className={`min-h-10 shrink-0 rounded-full border px-3 py-1.5 text-[13px] ${phoneColumn === c ? 'border-brand-600 bg-brand-600 text-white' : target(c) ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface'}`}>
                            {head(c)} <span className={phoneColumn === c ? 'opacity-80' : 'text-muted'}>{faNum(board[c].length)}</span>
                        </button>
                    ))}
                </div>
                {column(phoneColumn)}
            </div>
            {/* Wide screens: the open steps, then the outcomes. */}
            <div className="hidden gap-3 lg:grid lg:grid-cols-4">{OPEN.map(column)}</div>
            <div className="mt-3 hidden gap-3 lg:grid lg:grid-cols-3">{columns.filter((c) => !OPEN.includes(c)).map(column)}</div>
            {closing && <LeadOutcomeModal leadId={closing.id} outcome={closing.outcome} title={statuses[closing.outcome]} reasons={reasons[closing.outcome]} onClose={() => setClosing(null)} />}
        </>
    );
}

/** One consultation on the board: who, about what, and what comes next (the visit, or the follow-up day). */
function BoardCardView({ card, sources }: { card: BoardCard; sources: Record<string, string> }) {
    const about = card.services.length ? card.services.map((s) => s.name).join('، ') : card.interest;
    return (
        <Link
            href={route('leads.show', card.id)}
            className={`block rounded-xl border bg-surface px-3 py-2 text-[13px] hover:border-brand-300 ${card.due ? 'border-peach-ink/20' : 'border-line'}`}
        >
            <p className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium">{card.name}</span>
                {card.former_patient && <Badge tone="brand">بیمار قبلی</Badge>}
            </p>
            {about && <p className="truncate text-muted">{about}</p>}
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-muted">
                <span>{sources[card.source] ?? card.source}</span>
                {card.consult_at && <span className="inline-flex items-center gap-1 text-ok"><Calendar size={13} />{faDateTime(card.consult_at)}</span>}
                {!card.consult_at && card.next_follow_up_on && (
                    <span className={card.due ? 'font-medium text-bad' : ''}>{card.status === 'deferred' ? 'برگشت' : 'پیگیری'} {faDay(card.next_follow_up_on)}</span>
                )}
                {card.mobile && <span className="inline-flex items-center gap-1" dir="ltr"><Phone size={12} />{card.mobile}</span>}
                {card.assigned_name && <span>با {card.assigned_name}</span>}
            </p>
        </Link>
    );
}
