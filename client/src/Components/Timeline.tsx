/**
 * The patient's timeline (phase 3.5, decisions/0068): the events domain/patients/timeline.ts reads from
 * the same records as the page's sections (since decisions/0191 also tasks, messages, the lead and
 * offers, since decisions/0273 ledger rows with their invoice number), newest first, grouped by day. On a treatment's tab it shows
 * only that treatment's events. Display only.
 */
import { Link } from '@inertiajs/react';
import { useState, type ComponentType } from 'react';
import { Card } from '@/Components/ui';
import { faDate, faNum, toPersianDigits } from '@/lib/format';
import { AlertTriangle, CalendarClock, CheckCircle2, CreditCard, FileText, Flask, ListCheck, Mail, Message, Phone, Play, Receipt, Stethoscope, Tags, UserRound, Wallet } from '@/lib/icons';

/** One event, as the server sends it. */
export interface TimelineEvent {
    key: string;
    kind: 'treatment' | 'stage' | 'visit' | 'session' | 'appointment' | 'document' | 'payment' | 'lab' | 'letter' | 'call' | 'task' | 'message' | 'lead' | 'offer' | 'ledger';
    at: string;
    title: string;
    detail: string | null;
    by: string | null;
    treatment_id: number | null;
    warn: boolean;
    link: { route: string; id: number } | null;
}

const ICONS: Record<TimelineEvent['kind'], ComponentType<{ size?: number }>> = {
    treatment: Play,
    stage: CheckCircle2,
    visit: UserRound,
    session: Stethoscope,
    appointment: CalendarClock,
    document: FileText,
    payment: CreditCard,
    lab: Flask,
    letter: Mail,
    call: Phone,
    task: ListCheck,
    message: Message,
    lead: Tags,
    offer: Receipt,
    ledger: Wallet,
};

const PAGE = 25;
const timeFmt = new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' });
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' });

/** The timeline card; `treatmentId` narrows it to one treatment. */
export default function Timeline({ events, treatmentId }: { events: TimelineEvent[]; treatmentId?: number }) {
    const [shown, setShown] = useState(PAGE);
    const list = treatmentId === undefined ? events : events.filter((e) => e.treatment_id === treatmentId);
    const days = groupByDay(list.slice(0, shown));
    return (
        <Card title="خط زمانی" padded={false}>
            {list.length === 0 ? (
                <p className="px-5 py-6 text-center text-muted">هنوز رویدادی ثبت نشده است.</p>
            ) : (
                <div className="grid gap-4 px-5 py-4">
                    {days.map(([day, items]) => (
                        <section key={day} aria-label={faDate(items[0].at)}>
                            <h3 className="mb-2 text-[12px] font-semibold text-faint">{faDate(items[0].at)}</h3>
                            <ol className="relative grid gap-3 border-r-2 border-line pr-4">
                                {items.map((e) => <Item key={e.key} e={e} />)}
                            </ol>
                        </section>
                    ))}
                    {list.length > shown && (
                        <button type="button" className="btn-ghost justify-self-center text-[13px]" onClick={() => setShown(shown + PAGE)}>
                            رویدادهای قدیمی‌تر ({faNum(list.length - shown)})
                        </button>
                    )}
                </div>
            )}
        </Card>
    );
}

function Item({ e }: { e: TimelineEvent }) {
    const Icon = e.warn ? AlertTriangle : ICONS[e.kind];
    const title = e.link ? <Link href={route(e.link.route, e.link.id)} className="hover:text-brand-700">{e.title}</Link> : e.title;
    return (
        <li className="relative text-[13px]">
            <span className={`absolute -right-[27px] top-0 flex size-5 items-center justify-center rounded-full bg-surface ring-2 ring-surface ${e.warn ? 'text-warn' : 'text-brand-700'}`} aria-hidden>
                <Icon size={15} />
            </span>
            <p className="font-medium">{title}</p>
            {e.detail && <p className="text-muted">{e.detail}</p>}
            <p className="text-[12px] text-faint">{[toPersianDigits(timeFmt.format(new Date(e.at))), e.by].filter(Boolean).join(' · ')}</p>
        </li>
    );
}

/** Events by Tehran calendar day, keeping their order. */
function groupByDay(events: TimelineEvent[]): Array<[string, TimelineEvent[]]> {
    const days = new Map<string, TimelineEvent[]>();
    for (const e of events) {
        const day = dayKey.format(new Date(e.at));
        days.set(day, [...(days.get(day) ?? []), e]);
    }
    return [...days.entries()];
}
