/**
 * Where a reader stands with a «دانشنامه»'s essentials (decisions/0340): «همه تأیید شده» or «۲ از ۵ تأیید شده», with
 * the entries changed since their last confirmation named apart, because those are the ones to look at first.
 * The words carry the state; the dot's colour only repeats it.
 */
import { StatusDot } from '@/Components/ui';
import { faNum } from '@/lib/format';

/** A reader's progress, as the server counts it (domain/knowledge/reading.ts). */
export interface Progress {
    essentials: number;
    read: number;
    changed: number;
}

/** One line: done, or how many are confirmed and how many changed since. */
export default function ProgressLine({ p, who = 'mine' }: { p: Progress; who?: 'mine' | 'theirs' }) {
    if (!p.essentials) return <span className="text-[13px] text-muted">مورد ضروری ندارد</span>;
    if (p.read >= p.essentials) return <span className="text-[13px]"><StatusDot tone="ok">همه تأیید شده</StatusDot></span>;
    const left = p.essentials - p.read;
    return (
        <span className="text-[13px]">
            <StatusDot tone={p.read ? 'warn' : 'bad'}>
                {faNum(p.read)} از {faNum(p.essentials)} تأیید شده
                {p.changed > 0 && <span className="font-normal text-muted"> · {faNum(p.changed)} مورد تغییر کرده</span>}
            </StatusDot>
            <span className="sr-only">{who === 'mine' ? `${faNum(left)} مورد مانده است` : `${faNum(left)} مورد را هنوز تأیید نکرده است`}</span>
        </span>
    );
}
