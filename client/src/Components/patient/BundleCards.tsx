/**
 * «دور درمان» cards (decisions/0199): each bundle of the patient file as the owner sketched it (2026-11-01):
 * T, the treatments done or under way (wide), and C, the teeth they touch (narrow), with the bundle's own
 * next step, money and dates. Reception closes a general bundle once every item ended; a manager
 * reopens one; anyone who manages the patient renames it (empty = the default title, the patient's
 * name and the first day). Read-only otherwise: each item opens its treatment.
 */
import { Link, router } from '@inertiajs/react';
import { lazy, Suspense, useState } from 'react';
import { Badge, Card, Field, Modal, StatusDot } from '@/Components/ui';
import { faDate, faDayShort, faNum, money } from '@/lib/format';
import { CalendarPlus, ChevronLeft, ListCheck, Lock, Pencil, Tooth } from '@/lib/icons';

const ChartPicture = lazy(() => import('@/Components/odontogram/ChartPicture'));

export interface Bundle {
    id: number;
    kind: 'periodic' | 'general';
    title: string | null;
    status: 'open' | 'closed';
    opened_on: string;
    closed_on: string | null;
    treatment_ids: number[];
    /** Null without the right to see the patient's money. */
    /** `agreed`: the instalment plans' total, charged only once the contract is signed (decisions/0299). */
    money: { charged: number; paid: number; balance: number; agreed?: number } | null;
    /** domain/treatments/bundles.ts `BundleState`: `no_visit` can be booked now (its stage), `next_step` comes first (decisions/0295). */
    state: { code: 'closed'; day: string } | { code: 'next_visit'; day: string } | { code: 'lab'; due: string | null; late: boolean } | { code: 'no_visit'; stage_instance_id: number } | { code: 'next_step'; label: string | null } | { code: 'plan_draft'; rows: number } | { code: 'idle' };
    /** «طرح درمان» (decisions/0298): its rows, those not started yet and the total after the discount; null for orthodontics. */
    plan?: { rows: number; planned: number; total: number } | null;
}

/** What a card needs of each treatment. */
export interface BundleItem { id: number; service: string; status: string; clinician: string | null; branch_color: string; teeth: number[]; open: string[] }

const ITEM_STATUS: Record<string, { label: string; tone: 'brand' | 'ok' | 'idle' }> = { active: { label: 'در جریان', tone: 'brand' }, completed: { label: 'انجام شد', tone: 'ok' }, stopped: { label: 'متوقف', tone: 'idle' } };

/** The title a bundle shows: the clinic's own, or the patient's name and the first day (owner 2026-11-01). */
export const bundleTitle = (b: Bundle, patientName: string) => b.title || `${patientName} · ${faDate(b.opened_on)}`;

/** A bundle's state as a chip; also the calendar's glance (decisions/0204). */
export function StateChip({ state }: { state: Bundle['state'] }) {
    switch (state.code) {
        case 'next_visit':
            return <StatusDot tone="brand">نوبت بعدی {faDayShort(state.day)}</StatusDot>;
        case 'lab':
            return <StatusDot tone={state.late ? 'warn' : 'brand'}>{state.late ? 'دیرکرد لابراتوار' : 'در انتظار لابراتوار'}{state.due ? ` تا ${faDayShort(state.due)}` : ''}</StatusDot>;
        case 'no_visit':
            return <StatusDot tone="warn">نوبت بعدی تعیین نشده</StatusDot>;
        case 'next_step':
            return <StatusDot tone="idle">{state.label ? `قدم بعد: ${state.label}` : 'در انتظار مرحلهٔ بعد'}</StatusDot>;
        case 'plan_draft':
            return <StatusDot tone="warn">پروندهٔ درمان، {faNum(state.rows)} درمان پیشنهادی</StatusDot>;
        case 'idle':
            return <StatusDot tone="ok">همهٔ قلم‌ها تمام شد</StatusDot>;
        default:
            return <StatusDot tone="idle">بسته شد {faDate(state.day)}</StatusDot>;
    }
}

/**
 * The cards, open bundles first. Inputs: the bundles, their items by id, the patient's name, what the
 * viewer may do, where an item opens and, for those who book, `onBook` with the stage a «نوبت بدهید» books.
 */
export default function BundleCards({ bundles, items, patientId, patientName, canManage, canReopen, onOpen, onBook }: {
    bundles: Bundle[];
    patientId: number;
    items: BundleItem[];
    patientName: string;
    canManage: boolean;
    canReopen: boolean;
    onOpen: (treatmentId: number) => void;
    onBook?: (stageInstanceId: number) => void;
}) {
    const [renaming, setRenaming] = useState<Bundle | null>(null);
    const [closing, setClosing] = useState<Bundle | null>(null);
    return (
        <>
            {bundles.map((b) => {
                const mine = items.filter((i) => b.treatment_ids.includes(i.id));
                const teeth = [...new Set(mine.flatMap((i) => i.teeth))];
                const ended = mine.every((i) => i.status !== 'active');
                const bookStageId = b.state.code === 'no_visit' ? b.state.stage_instance_id : null;
                return (
                    <Card key={b.id} padded={false} className={b.status === 'closed' ? 'opacity-80' : ''}
                        title={
                            <span className="flex flex-wrap items-center gap-2">
                                {bundleTitle(b, patientName)}
                                <Badge tone={b.kind === 'periodic' ? 'brand' : 'gray'}>{b.kind === 'periodic' ? 'ارتودنسی' : 'دورهٔ درمان'}</Badge>
                            </span>
                        }
                        actions={
                            <span className="flex flex-wrap items-center gap-2">
                                <StateChip state={b.state} />
                                {bookStageId !== null && onBook && <button type="button" className="btn-primary min-h-9 text-[12px]" onClick={() => onBook(bookStageId)}><CalendarPlus size={14} />نوبت بدهید</button>}
                            </span>
                        }>
                        <div className={`grid gap-0 ${teeth.length ? 'sm:grid-cols-[1fr_18rem]' : ''}`}>
                            <ul className="divide-y divide-line" aria-label="درمان‌های این دوره">
                                {mine.map((i) => (
                                    <li key={i.id}>
                                        <button type="button" className="group flex min-h-14 w-full items-center gap-3 px-5 py-2.5 text-start text-[13px] transition-colors hover:bg-subtle/60" onClick={() => onOpen(i.id)}>
                                            {/* The branch's own colour as a soft tile (decisions/0347), the tooth mark in it. */}
                                            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `color-mix(in srgb, ${i.branch_color} 16%, transparent)`, color: i.branch_color }} aria-hidden><Tooth size={18} /></span>
                                            <span className="min-w-0 flex-1">
                                                <span className="font-medium">{i.service}</span>
                                                {i.clinician && <span className="text-faint"> · {i.clinician}</span>}
                                                {i.open.length > 0 && <span className="block text-muted">مرحلهٔ باز: {i.open.join('، ')}</span>}
                                            </span>
                                            <StatusDot tone={ITEM_STATUS[i.status]?.tone ?? 'idle'}>{ITEM_STATUS[i.status]?.label ?? i.status}</StatusDot>
                                            <ChevronLeft size={16} className="shrink-0 text-faint transition-transform duration-200 group-hover:-translate-x-0.5" />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                            {teeth.length > 0 && (
                                <div className="border-t border-line p-2 sm:border-r sm:border-t-0">
                                    <Suspense fallback={<div className="skeleton h-24" />}><ChartPicture selected={teeth} label="دندان‌های این دوره" /></Suspense>
                                </div>
                            )}
                        </div>
                        {b.money && b.money.charged > 0 && <PaidBar paid={b.money.paid} charged={b.money.charged} />}
                        <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-5 py-2 text-[12px] text-muted">
                            <span>از {faDate(b.opened_on)}{b.closed_on && ` تا ${faDate(b.closed_on)}`}</span>
                            {b.money && (
                                <span>
                                    هزینه {b.money.charged === 0 && (b.money.agreed ?? 0) > 0 ? <>{money(b.money.agreed)} <span className="text-faint">(با امضای قرارداد ثبت می‌شود)</span></> : money(b.money.charged)} · پرداخت {money(b.money.paid)} · مانده <span className={b.money.balance > 0 ? 'font-medium text-warn' : ''}>{money(b.money.balance)}</span>
                                </span>
                            )}
                            {b.plan && b.plan.planned > 0 && <span>طرح: {faNum(b.plan.planned)} ردیف مانده از {faNum(b.plan.rows)} · {money(b.plan.total)}</span>}
                            <span className="ms-auto flex gap-1">
                                {b.plan && b.plan.rows > 0 && <Link href={`${route('plans.show', patientId)}?plan=${b.id}`} className="btn-ghost min-h-9 text-[12px]"><ListCheck size={14} />پروندهٔ درمان</Link>}
                                {canManage && <button type="button" className="btn-ghost min-h-9 px-2 text-[12px]" onClick={() => setRenaming(b)} aria-label="تغییر عنوان"><Pencil size={14} /></button>}
                                {canManage && b.kind === 'general' && b.status === 'open' && ended && mine.length > 0 && <button type="button" className="btn-secondary min-h-9 text-[12px]" onClick={() => setClosing(b)}>بستن دوره</button>}
                                {canReopen && b.status === 'closed' && <button type="button" className="btn-ghost min-h-9 text-[12px]" onClick={() => router.post(route('bundles.reopen', b.id), {}, { preserveScroll: true })}><Lock size={14} />باز کردن دوباره</button>}
                            </span>
                        </footer>
                    </Card>
                );
            })}
            {renaming && <RenameModal bundle={renaming} patientName={patientName} onClose={() => setRenaming(null)} />}
            {closing && <CloseModal bundle={closing} patientName={patientName} onClose={() => setClosing(null)} />}
        </>
    );
}

/** How much of the bundle's charge is paid, as a bar that fills when it appears (the figures are the server's). */
function PaidBar({ paid, charged }: { paid: number; charged: number }) {
    const part = Math.min(1, Math.max(0, paid / charged));
    return (
        <div className="border-t border-line px-5 py-2.5" aria-hidden>
            <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
                <div className="grow-x h-full origin-right rounded-full bg-ok" style={{ transform: `scaleX(${part})` }} />
            </div>
        </div>
    );
}

function RenameModal({ bundle, patientName, onClose }: { bundle: Bundle; patientName: string; onClose: () => void }) {
    const [title, setTitle] = useState(bundle.title ?? '');
    return (
        <Modal open onClose={onClose} title="عنوان دوره">
            <div className="grid gap-4">
                <Field label="عنوان" hint={`خالی بگذارید تا «${bundleTitle({ ...bundle, title: null }, patientName)}» بماند.`}>
                    <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} autoFocus />
                </Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" onClick={() => router.put(route('bundles.rename', bundle.id), { title }, { preserveScroll: true, onSuccess: onClose })}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}

function CloseModal({ bundle, patientName, onClose }: { bundle: Bundle; patientName: string; onClose: () => void }) {
    const [note, setNote] = useState('');
    const owes = (bundle.money?.balance ?? 0) > 0;
    return (
        <Modal open onClose={onClose} title={`بستن «${bundleTitle(bundle, patientName)}»`}>
            <div className="grid gap-4">
                <p className="text-[13px] text-muted">درمان تازه بعد از بستن، دورهٔ تازه‌ای باز می‌کند.{owes && ' بیمار هنوز بدهی دارد؛ بستن دوره بدهی را پاک نمی‌کند.'}</p>
                <Field label="یادداشت (اختیاری)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" onClick={() => router.post(route('bundles.close', bundle.id), { note }, { preserveScroll: true, onSuccess: onClose })}>بستن دوره</button>
                </div>
            </div>
        </Modal>
    );
}
