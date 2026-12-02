/**
 * «ارائهٔ طرح» on the file page (decisions/0306; review 2026-11-10, sales.md «سند قیمت‌دار پیش از شروع، با تاریخ
 * اعتبار»): the file's current proposal — when it was given, the day its prices hold until, how the patient answered —
 * its page (kept in the documents, printable or saved as PDF) and its link, and the button that proposes the file
 * again (priced today, with the clinic's ready payment options). Only the server prices or freezes anything.
 * In the `setup` build file with the file page (client/src/lib/chunks.ts).
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, Modal } from '@/Components/ui';
import { faDate, faNum, money } from '@/lib/format';
import { Copy, Printer, Send } from '@/lib/icons';

/** treatments/proposalPrices.ts `CurrentProposal` as the page gets it (rows counted, with its link). */
export interface Proposal {
    id: number;
    status: string;
    valid_until: string;
    expired: boolean;
    proposed_at: string;
    amount: number;
    insurance: number;
    discount: number;
    payable: number;
    rows: number;
    options: Array<{ count: number; label: string; total: number; down_payment: number; each: number }>;
    document_id: number | null;
    link: string;
}

const STATUS: Record<string, { label: string; tone: 'brand' | 'ok' | 'gray' | 'bad' | 'warn' }> = {
    open: { label: 'منتظر پاسخ بیمار', tone: 'warn' },
    accepted: { label: 'پذیرفته', tone: 'ok' },
    declined: { label: 'رد شد', tone: 'bad' },
};

/**
 * The proposal card. `canPropose`: the person may write the file and it has open rows saved; `dirty`: unsaved edits,
 * which must be saved first so the page prices what the patient sees.
 */
export default function ProposalCard({ planId, proposal, canPropose, dirty }: { planId: number; proposal: Proposal | null; canPropose: boolean; dirty: boolean }) {
    const [asking, setAsking] = useState(false);
    if (!proposal && !canPropose) return null;
    const state = proposal ? (proposal.expired && proposal.status === 'open' ? { label: 'اعتبار گذشته', tone: 'gray' as const } : STATUS[proposal.status] ?? STATUS.open) : null;
    return (
        <Card title="ارائهٔ طرح" actions={state && <Badge tone={state.tone}>{state.label}</Badge>}>
            <div className="grid gap-3 text-[13px]">
                {proposal ? (
                    <>
                        <p>{faNum(proposal.rows)} درمان، قابل پرداخت {money(proposal.payable)} · ارائه {faDate(proposal.proposed_at.slice(0, 10))}</p>
                        <p className={proposal.expired ? 'text-bad' : 'text-muted'}>قیمت‌ها {proposal.expired ? 'تا' : 'ثابت تا'} {faDate(proposal.valid_until)}{proposal.expired && '؛ اعتبار گذشته است. اگر قیمتی عوض شده، پیش از شروع دوباره ارائه کنید.'}</p>
                        {proposal.options.length > 0 && <p className="text-muted">{proposal.options.map((o) => `${o.label}: ${o.count > 1 ? `هر قسط ${money(o.each)}` : money(o.total)}`).join(' · ')}</p>}
                        <div className="flex flex-wrap gap-2">
                            {proposal.document_id && <a className="btn-secondary" href={route('documents.show', proposal.document_id)} target="_blank" rel="noreferrer"><Printer size={16} />برگه (چاپ یا PDF)</a>}
                            <button type="button" className="btn-ghost" onClick={() => navigator.clipboard?.writeText(proposal.link)}><Copy size={16} />کپی لینک</button>
                        </div>
                    </>
                ) : (
                    <p className="text-muted">برگهٔ قیمت‌دار پیش از شروع: ردیف‌ها با تعداد × قیمت واحد، سهم بیمه و بیمار، گزینه‌های پرداخت و تاریخ اعتبار. در مدارک بیمار و اپ او می‌ماند.</p>
                )}
                {canPropose && (
                    <button type="button" className="btn-secondary justify-self-start" disabled={dirty} onClick={() => setAsking(true)}>
                        <Send size={16} />{proposal ? 'ارائهٔ دوباره با قیمت امروز' : 'ارائهٔ طرح به بیمار'}
                    </button>
                )}
                {dirty && canPropose && <p className="text-[12px] text-muted">اول پرونده را ذخیره کنید.</p>}
            </div>
            {asking && <ProposeSheet planId={planId} again={!!proposal} onClose={() => setAsking(false)} />}
        </Card>
    );
}

/** «ارائهٔ طرح»: keep the page, and send its link by SMS or not. One tap each; the server answers in the flash. */
function ProposeSheet({ planId, again, onClose }: { planId: number; again: boolean; onClose: () => void }) {
    const [busy, setBusy] = useState(false);
    const propose = (send: boolean) => router.post(route('plans.propose', planId), { send }, { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false), onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title="ارائهٔ طرح به بیمار">
            <div className="grid gap-4 text-[13px]">
                <p>ردیف‌های پیشنهادی و پذیرفته با قیمت امروز روی برگه می‌آیند و قیمتشان تا تاریخ اعتبار ثابت می‌ماند. پذیرش ۳ و ۷ روز بعد کار پیگیری می‌گیرد تا بیمار پاسخ دهد.</p>
                {again && <p className="text-warn">برگهٔ قبلی کنار گذاشته می‌شود و لینکش دیگر باز نمی‌شود.</p>}
                <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => propose(false)}><Printer size={16} />فقط برگه</button>
                    <button type="button" className="btn-primary" disabled={busy} onClick={() => propose(true)}><Send size={16} />برگه و پیامک لینک</button>
                </div>
            </div>
        </Modal>
    );
}
