/**
 * A lead's phone calls, placed from the app or reported by Telefonchy (decisions/0141), newest first; a
 * missed call in is marked so the desk calls back. Loaded lazily by the lead page (Components/rare), since
 * only leads phoned through the clinic's line have any.
 */
import { Card } from '@/Components/ui';
import { faDateTime, faNum } from '@/lib/format';
import { PhoneIncoming, PhoneOutgoing } from '@/lib/icons';

/** One call with this enquiry's number, as domain/telephony/history.ts sends it. */
export type Call = { id: number; direction: 'in' | 'out'; number: string; at: string; status: string; result: string | null; note: string | null; talk_seconds: number | null; by: string | null; missed: boolean };

/** The enquiry's calls, newest first; a missed call in is marked so the desk calls back. */
export default function LeadCallsCard({ calls }: { calls: Call[] }) {
    return (
        <Card title="تماس‌ها" className="lg:col-span-3" padded={false}>
            <ul className="divide-y divide-line">
                {calls.map((c) => {
                    const Icon = c.direction === 'out' ? PhoneOutgoing : PhoneIncoming;
                    return (
                        <li key={c.id} className="flex items-start gap-3 px-5 py-3 text-[13px]">
                            <span className={c.missed ? 'text-warn' : 'text-brand-700'} aria-hidden><Icon size={16} /></span>
                            <div className="min-w-0 flex-1">
                                <p className="font-medium">{c.direction === 'out' ? 'تماس مطب' : 'تماس ورودی'}: {c.status}{c.result && ` · ${c.result}`}</p>
                                {c.note && <p className="whitespace-pre-line text-muted">{c.note}</p>}
                                <p className="text-[12px] text-faint">{[c.by, faDateTime(c.at), c.talk_seconds ? `${faNum(Math.ceil(c.talk_seconds / 60))} دقیقه` : null].filter(Boolean).join(' · ')}</p>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </Card>
    );
}
