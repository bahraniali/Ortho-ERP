/**
 * «ارتودنسی: X در N قسط، جدا» (decisions/0307, pm-reply.md): beside the file's total, each orthodontic row with its
 * own terms, since orthodontics starts in its own bundle with its own contract and instalments and outside the
 * package discount (treatments/periodicRows.ts). The server gives the terms; this only says them.
 */
import { faNum, money } from '@/lib/format';

/** One orthodontic row with its own terms (periodicRows.ts `PeriodicLine`). */
export interface PeriodicLine { row_id: number; service: string; amount: number; patient: number; installments: number; down_percent: number | null; started: boolean }

/** «ارتودنسی ثابت: ۱۰۰٬۰۰۰٬۰۰۰ ریال، پیش ۳۰٪ و ۱۰ قسط، جدا». Pure. */
export const periodicText = (l: Pick<PeriodicLine, 'service' | 'patient' | 'installments' | 'down_percent'>): string =>
    `${l.service}: ${money(l.patient)}${l.down_percent ? `، پیش ${faNum(l.down_percent)}٪ و` : ' در'} ${faNum(l.installments)} قسط، جدا`;

export default function PeriodicLines({ lines }: { lines: PeriodicLine[] }) {
    if (!lines.length) return null;
    return <p className="w-full text-[12px] text-muted">{lines.map((l) => periodicText(l)).join(' · ')}</p>;
}
