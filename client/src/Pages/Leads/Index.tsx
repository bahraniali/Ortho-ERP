/**
 * «متقاضیان» (decisions/0023): people who asked about treatment and are not patients yet. The CRM board
 * by default (decisions/0234), or the list of open enquiries, those whose follow-up day has come first;
 * the view, filters by status, label and search are in the URL so a filtered page can be bookmarked.
 * «متقاضی تازه» asks only for the four things reception hears on the phone; the rest is one tap away.
 * Since decisions/0320 it is one of the lists of «پیگیری‌ها» in «فضای کار» (Components/WorkspaceTabs).
 */
import { Link, router, usePage } from '@inertiajs/react';
import { lazy, Suspense, useState } from 'react';
import ExportButton from '@/Components/ExportButton';
import { Modal, PageHeader } from '@/Components/ui';
import WorkspaceTabs from '@/Components/WorkspaceTabs';
import AppLayout from '@/Layouts/AppLayout';
import { ClipboardList, LayoutDashboard, Plus, Search } from '@/lib/icons';
import type { BoardCard } from '@/Components/rare/LeadBoard';
import type { Outcome, Reason } from '@/Components/rare/LeadOutcomeModal';
import type { SharedProps } from '@/types';

// The form opens only to add a lead, so it loads with the rarely used file (decisions/0106).
const LeadForm = lazy(() => import('@/Components/rare/LeadForm'));
// The board comes with the background file too (decisions/0234): it is fetched once the first page shows,
// so by the time reception opens «متقاضیان» it is there; the first page stays within its budget.
const LeadBoard = lazy(() => import('@/Components/rare/LeadBoard'));
// The list is the second view since the board (decisions/0234, 0236), so it comes with that file as well.
const LeadList = lazy(() => import('@/Components/rare/LeadList'));

export type LeadStatus = 'new' | 'contacted' | 'booked' | 'consulted' | 'won' | 'deferred' | 'lost';
export type Lead = {
    id: number;
    name: string;
    mobile: string | null;
    source: string;
    campaign_id: number | null;
    interest: string | null;
    status: LeadStatus;
    next_follow_up_on: string | null;
    assigned_to: number | null;
    assigned_name: string | null;
    patient_id: number | null;
    /** A consultation for someone already a patient of the clinic (decisions/0234). */
    former_patient: boolean;
    tags: string[];
    /** The treatments asked about (decisions/0233). */
    services: Array<{ id: number; name: string }>;
    due: boolean;
};
export type Props = {
    leads: Lead[];
    /** The board's cards by column, when the board is shown. */
    board: Record<LeadStatus, BoardCard[]> | null;
    columns: LeadStatus[];
    recent_days: number;
    reasons: Record<Outcome, Reason[]>;
    summary: { counts: Record<LeadStatus, number>; due: number; tags: string[] };
    staff: Array<{ id: number; name: string }>;
    filters: { view: 'board' | 'list'; status: string; tag: string; q: string; due: boolean };
    sources: Record<string, string>;
    offered_sources: string[];
    campaigns: Array<{ id: number; name: string; source: string }>;
    statuses: Record<LeadStatus, string>;
    treatments: Array<{ id: number; name: string }>;
};

export const STATUS_TONES: Record<LeadStatus, 'brand' | 'gray' | 'ok' | 'warn' | 'bad'> = { new: 'brand', contacted: 'warn', booked: 'ok', consulted: 'warn', won: 'ok', deferred: 'warn', lost: 'gray' };

export default function LeadsIndex({ leads, board, columns, recent_days, reasons, summary, staff, filters, sources, offered_sources, campaigns, statuses, treatments }: Props) {
    const { auth } = usePage<SharedProps>().props;
    const canManage = auth!.permissions.includes('patients.manage');
    // «متقاضی تازه» from a caller's card (decisions/0122) opens the form with the number filled in.
    const [called] = useState(() => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('mobile')));
    const [adding, setAdding] = useState(!!called);
    const [q, setQ] = useState(filters.q);
    const go = (next: Partial<Props['filters']>) => {
        const f = { ...filters, ...next };
        router.get(route('leads.index'), { ...(f.view === 'list' && { view: 'list' }), ...(f.status && { status: f.status }), ...(f.tag && { tag: f.tag }), ...(f.q && { q: f.q }), ...(f.due && { due: 1 }) }, { preserveState: true, preserveScroll: true, replace: true });
    };
    return (
        <AppLayout title="متقاضیان">
            <WorkspaceTabs />
            <PageHeader
                title="متقاضیان"
                subtitle="هر مشاوره از اولین تماس تا شروع درمان، درمان در آینده یا انصراف؛ کارت را به مرحلهٔ بعد بکشید."
                actions={<>
                    <div className="inline-flex rounded-xl border border-line p-0.5" role="group" aria-label="نما">
                        <button type="button" className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[13px] ${filters.view === 'board' ? 'bg-brand-600 text-white' : 'text-muted'}`} aria-pressed={filters.view === 'board'} onClick={() => go({ view: 'board', status: '', due: false })}><LayoutDashboard size={16} />بورد</button>
                        <button type="button" className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[13px] ${filters.view === 'list' ? 'bg-brand-600 text-white' : 'text-muted'}`} aria-pressed={filters.view === 'list'} onClick={() => go({ view: 'list' })}><ClipboardList size={16} />فهرست</button>
                    </div>
                    {/* «نظرسنجی و معرفی» (decisions/0112): how visits went and the friends patients brought. */}
                    <Link href={route('surveys')} className="btn-ghost">نظرسنجی و معرفی</Link>
                    {canManage && <button type="button" className="btn-primary" onClick={() => setAdding(true)}><Plus size={18} />متقاضی تازه</button>}
                </>}
            />
            <div className="mb-4 flex flex-wrap items-center gap-2">
                <form className="relative min-w-56 flex-1" onSubmit={(e) => { e.preventDefault(); go({ q }); }}>
                    <span className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-muted"><Search size={16} /></span>
                    <input className="input ps-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجوی نام یا موبایل" aria-label="جستجو" />
                </form>
                {summary.tags.length > 0 && (
                    <select className="input w-auto" value={filters.tag} onChange={(e) => go({ tag: e.target.value })} aria-label="برچسب">
                        <option value="">همهٔ برچسب‌ها</option>
                        {summary.tags.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                )}
            </div>
            {board ? (
                <Suspense fallback={<p className="py-8 text-center text-muted">در حال آماده‌سازی بورد…</p>}>
                    <LeadBoard board={board} columns={columns} statuses={statuses} sources={sources} reasons={reasons} recentDays={recent_days} canMove={canManage} />
                </Suspense>
            ) : (
                <Suspense fallback={null}>
                    <LeadList leads={leads} summary={summary} filters={filters} statuses={statuses} sources={sources} go={go} />
                    {/* Only the list view: the board also shows recent outcomes, which the list's export does not hold (decisions/0341). */}
                    <ExportButton dataset="leads" filters={{ status: filters.status, tag: filters.tag, q: filters.q, due: filters.due }} />
                </Suspense>
            )}
            <Modal open={adding} onClose={() => setAdding(false)} title="متقاضی تازه" wide>
                <Suspense fallback={null}>
                    <LeadForm initial={called ? { mobile: called, source: 'phone' } : {}} sources={sources} offered={offered_sources} campaigns={campaigns} treatments={treatments} staff={staff} knownTags={summary.tags} action={{ method: 'post', url: route('leads.store') }} withNote quick onDone={() => setAdding(false)} onCancel={() => setAdding(false)} />
                </Suspense>
            </Modal>
        </AppLayout>
    );
}
