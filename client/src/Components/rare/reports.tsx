/**
 * The pieces «عملکرد مطب» and the manager's dashboard share (decisions/0113, 0138, 0239): the KPI
 * shapes the server sends, a tile beside the previous window, and the per-doctor and funnel tables.
 * Every figure is the server's; a dash means nothing to count. Never computes a figure of its own.
 */
import { EmptyState } from '@/Components/ui';
import { faNum, money } from '@/lib/format';

/** One window of domain/reports/kpis.ts `KpiSet`. */
export interface KpiSet {
    from: string;
    to: string;
    consultation: { started: number; converted: number; rate: number | null };
    treatment_length: { completed: number; average_months: number | null };
    no_show: { attended: number; missed: number; rate: number | null };
    breakage: { brackets: number; visits: number; per_100_visits: number | null };
    collection: { due: number; paid: number; rate: number | null; received: number };
    doctors: DoctorRow[];
}

export type DoctorRow = { id: number; name: string; visits: number; brackets: number; per_100_visits: number | null; missed: number; no_show_rate: number | null; consultations: number; converted: number };

/** domain/reports/funnel.ts `GroupCounts`: what a group of enquiries came to and cost (decisions/0302). */
export interface FunnelCounts { leads: number; consulted: number; won: number; lost: number; rate: number | null; revenue: number; spend: number; cost_per_lead: number | null; cost_per_patient: number | null }

/** domain/reports/funnel.ts `Funnel`. */
export interface Funnel {
    sources: Array<FunnelCounts & { source: string; label: string }>;
    campaigns?: Array<FunnelCounts & { id: number; name: string; label: string; starts_on: string; ends_on: string | null }>;
    lost_revenue: { offers: number; amount: number };
    /** «طرح ارائه شد» (decisions/0306): the treatment files proposed in the window and how they ended. */
    proposals?: { proposed: number; amount: number; accepted: number; accepted_amount: number; declined: number; open: number; expired: number; rate: number | null };
}

/** A cost in rials, or a dash when nothing was spent or nothing came of it. */
const cost = (v: number | null) => (v === null ? '—' : money(v));

export const pct = (v: number | null) => (v === null ? '—' : `${faNum(v)}٪`);
export const months = (v: number | null) => (v === null ? '—' : `${faNum(v)} ماه`);

/** A tile: the window's value, the previous window's, and whether it went the good way. */
/** A stat tile's pastel family (decisions/0347): each of a row's tiles its own, so the row reads at a glance. */
export type TileTone = 'lav' | 'mint' | 'peach' | 'sun' | 'sky';
const TILE: Record<TileTone, string> = { lav: 'bg-lav text-lav-ink', mint: 'bg-mint text-mint-ink', peach: 'bg-peach text-peach-ink', sun: 'bg-sun text-sun-ink', sky: 'bg-sky text-sky-ink' };

export function KpiTile({ label, value, before, now, then, lowerIsBetter = false, detail, tone = 'sky' }: { label: string; value: string; before: string; now: number | null; then: number | null; lowerIsBetter?: boolean; detail: string; tone?: TileTone }) {
    const better = now === null || then === null || now === then ? null : (now < then) === lowerIsBetter;
    return (
        <div className={`lift rounded-2xl p-4 ${TILE[tone]}`}>
            <p className="text-[12px] font-semibold">{label}</p>
            <p className="font-display mt-1 text-[26px] leading-8 font-bold text-ink">{value}</p>
            <p className="mt-1 text-[12px] text-ink/70">{detail}</p>
            <p className={`mt-1 text-[12px] font-semibold ${better === null ? 'opacity-70' : better ? 'text-ok' : 'text-bad'}`}>{better !== null && (better ? '▲ ' : '▼ ')}دورهٔ قبل: {before}</p>
        </div>
    );
}

/** The five tiles of a window beside the one before it. */
export function KpiTiles({ c, p }: { c: KpiSet; p: KpiSet }) {
    return (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <KpiTile tone="lav" label="تبدیل مشاوره به درمان" value={pct(c.consultation.rate)} before={pct(p.consultation.rate)} now={c.consultation.rate} then={p.consultation.rate} detail={`${faNum(c.consultation.converted)} از ${faNum(c.consultation.started)} مشاوره`} />
            <KpiTile tone="mint" label="میانگین طول درمان" value={months(c.treatment_length.average_months)} before={months(p.treatment_length.average_months)} now={c.treatment_length.average_months} then={p.treatment_length.average_months} lowerIsBetter detail={`${faNum(c.treatment_length.completed)} درمان پایان‌یافته`} />
            <KpiTile tone="peach" label="غیبت در نوبت" value={pct(c.no_show.rate)} before={pct(p.no_show.rate)} now={c.no_show.rate} then={p.no_show.rate} lowerIsBetter detail={`${faNum(c.no_show.missed)} غیبت، ${faNum(c.no_show.attended)} حضور`} />
            <KpiTile tone="sun" label="کنده‌شدن براکت (در هر ۱۰۰ ویزیت)" value={c.breakage.per_100_visits === null ? '—' : faNum(c.breakage.per_100_visits)} before={p.breakage.per_100_visits === null ? '—' : faNum(p.breakage.per_100_visits)} now={c.breakage.per_100_visits} then={p.breakage.per_100_visits} lowerIsBetter detail={`${faNum(c.breakage.brackets)} براکت افتاده در ${faNum(c.breakage.visits)} ویزیت`} />
            <KpiTile tone="sky" label="وصول اقساط سررسیده" value={pct(c.collection.rate)} before={pct(p.collection.rate)} now={c.collection.rate} then={p.collection.rate} detail={`${money(c.collection.paid)} از ${money(c.collection.due)}؛ کل دریافتی ${money(c.collection.received)}`} />
        </div>
    );
}

const th = 'px-4 py-2 font-normal';

/** Each doctor's visits, broken brackets, no-shows and consultations turned into treatment. */
export function DoctorsTable({ doctors }: { doctors: DoctorRow[] }) {
    if (!doctors.length) return <EmptyState title="در این مدت ویزیتی ثبت نشده است" />;
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
                <thead className="text-muted"><tr className="border-b border-line text-right">
                    <th className={th}>پزشک</th><th className={th}>ویزیت</th><th className={th}>براکت افتاده در ۱۰۰ ویزیت</th><th className={th}>غیبت</th><th className={th}>مشاوره ← درمان</th>
                </tr></thead>
                <tbody className="divide-y divide-line">
                    {doctors.map((d) => (
                        <tr key={d.id}>
                            <td className="px-4 py-2 font-medium">{d.name}</td>
                            <td className="px-4 py-2">{faNum(d.visits)}</td>
                            <td className="px-4 py-2">{d.per_100_visits === null ? '—' : faNum(d.per_100_visits)}</td>
                            <td className="px-4 py-2">{pct(d.no_show_rate)}</td>
                            <td className="px-4 py-2">{faNum(d.converted)} از {faNum(d.consultations)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/** One row of the funnel: counts, the revenue started, the spend and what a lead and a started patient cost. */
function CountCells({ r }: { r: FunnelCounts }) {
    return (
        <>
            <td className="px-4 py-2">{faNum(r.leads)}</td>
            <td className="px-4 py-2">{faNum(r.consulted)}</td>
            <td className="px-4 py-2">{faNum(r.won)}</td>
            <td className="px-4 py-2">{faNum(r.lost)}</td>
            <td className="px-4 py-2">{pct(r.rate)}</td>
            <td className="px-4 py-2">{money(r.revenue)}</td>
            <td className="px-4 py-2">{r.spend ? money(r.spend) : '—'}</td>
            <td className="px-4 py-2">{cost(r.cost_per_lead)}</td>
            <td className="px-4 py-2">{cost(r.cost_per_patient)}</td>
        </>
    );
}

const COUNT_HEADS = ['متقاضی', 'مشاوره شد', 'بیمار شد', 'منصرف شد', 'تبدیل', 'درآمد شروع‌شده', 'هزینهٔ تبلیغ', 'هر متقاضی', 'هر بیمار'];

/**
 * «از متقاضی تا درمان» (decisions/0138, 0302): enquiries by source and by campaign with what they brought and cost,
 * and what was quoted but never started.
 */
export function FunnelTable({ funnel }: { funnel: Funnel }) {
    return (
        <>
            {!funnel.sources.length ? <EmptyState title="در این مدت متقاضی‌ای ثبت نشده است" /> : (
                <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                        <thead className="text-muted"><tr className="border-b border-line text-right">
                            <th className={th}>از کجا</th>{COUNT_HEADS.map((h) => <th key={h} className={th}>{h}</th>)}
                        </tr></thead>
                        <tbody className="divide-y divide-line">
                            {funnel.sources.map((s) => (
                                <tr key={s.source}>
                                    <td className="px-4 py-2 font-medium">{s.label}</td>
                                    <CountCells r={s} />
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {!!funnel.campaigns?.length && (
                <div className="overflow-x-auto border-t border-line">
                    <table className="w-full text-[13px]">
                        <thead className="text-muted"><tr className="border-b border-line text-right">
                            <th className={th}>کمپین (همهٔ دوره‌اش)</th>{COUNT_HEADS.map((h) => <th key={h} className={th}>{h}</th>)}
                        </tr></thead>
                        <tbody className="divide-y divide-line">
                            {funnel.campaigns.map((c) => (
                                <tr key={c.id}>
                                    <td className="px-4 py-2 font-medium">{c.name} <span className="text-muted">({c.label})</span></td>
                                    <CountCells r={c} />
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            <p className="border-t border-line px-4 py-3 text-[13px] text-muted">هزینهٔ هر منبع، هزینهٔ کمپین‌هایی است که در این دوره شروع شده‌اند؛ درآمد شروع‌شده، قیمت درمان‌هایی است که این متقاضیان شروع کردند.</p>
            {!!funnel.proposals?.proposed && (
                <p className="border-t border-line px-4 py-3 text-[13px] text-muted">
                    طرح ارائه شد: <span className="font-semibold text-ink">{faNum(funnel.proposals.proposed)} پرونده، {money(funnel.proposals.amount)}</span>
                    {' '}· پذیرفته {faNum(funnel.proposals.accepted)} ({pct(funnel.proposals.rate)}، {money(funnel.proposals.accepted_amount)}) · رد {faNum(funnel.proposals.declined)} · بی‌پاسخ {faNum(funnel.proposals.open)} · منقضی {faNum(funnel.proposals.expired)}
                </p>
            )}
            <p className="border-t border-line px-4 py-3 text-[13px] text-muted">
                درآمد از دست رفته: <span className="font-semibold text-ink">{money(funnel.lost_revenue.amount)}</span>
                {' '}از {faNum(funnel.lost_revenue.offers)} پیشنهاد درمان این دوره که منقضی یا پس گرفته شد، یا متقاضی منصرف شد، و درمانی شروع نشد.
            </p>
        </>
    );
}
