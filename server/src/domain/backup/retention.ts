/**
 * Which snapshots a destination keeps (decisions/0342): grandfather-father-son. Defaults 7 daily, 4 weekly and 12
 * monthly (the server's BACKUP_KEEP_*, or the clinic's own numbers).
 *
 * Rules it guarantees: the newest snapshot of each of the last `daily` days, of each of the last `weekly` weeks
 * (Iranian weeks, Saturday to Friday) and of each of the last `monthly` Jalali months is kept, days counted on
 * Tehran's clock; the newest snapshot of all is always kept, whatever the numbers. Never: read or delete anything
 * (prune.ts does, from this answer).
 */
import { addDays, localDate, toJalali, weekday } from '../../lib/time.js';
import type { Retention } from './settings.js';

/** The Saturday that starts a day's Iranian week. */
const weekOf = (day: string) => addDays(day, -((weekday(day) + 1) % 7));
const monthOf = (day: string) => {
    const j = toJalali(day);
    return `${j.jy}-${j.jm}`;
};

/** Of `times` (snapshot times), those to keep under `keep`. Order of the answer: newest first. */
export function snapshotsToKeep(times: Date[], keep: Retention): Date[] {
    const newestFirst = [...times].sort((a, b) => b.getTime() - a.getTime());
    const kept = new Set<Date>(newestFirst.slice(0, 1));
    const pick = (bucketOf: (day: string) => string, count: number) => {
        const seen = new Set<string>();
        for (const t of newestFirst) {
            const bucket = bucketOf(localDate(t));
            if (seen.has(bucket)) continue;
            if (seen.size >= count) break;
            seen.add(bucket);
            kept.add(t);
        }
    };
    pick((d) => d, keep.daily);
    pick(weekOf, keep.weekly);
    pick(monthOf, keep.monthly);
    return newestFirst.filter((t) => kept.has(t));
}
