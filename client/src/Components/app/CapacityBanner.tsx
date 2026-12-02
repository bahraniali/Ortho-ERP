/**
 * The patient app's capacity banner: how many app patients the clinic's package allows and how many it uses,
 * with a link to buy more when it is full.
 */
import { Link } from '@inertiajs/react';
import { Package } from '@/lib/icons';
import { faNum } from '@/lib/format';

export interface Capacity {
    total: number;
    used: number;
    /** Aligner lab patients: never counted against the package. */
    free_aligner?: number;
}

/**
 * How much of the doctor's package is in use, with the way to buy more. The patients page and the
 * packages page both show it; `compact` drops the explanation line.
 */
export default function CapacityBanner({ capacity, compact = false, showBuy = true }: { capacity: Capacity; compact?: boolean; showBuy?: boolean }) {
    const { total, used, free_aligner = 0 } = capacity;
    const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : used > 0 ? 100 : 0;
    const full = total === 0 || used >= total;
    const tone = full ? 'bg-bad' : pct >= 80 ? 'bg-warn' : 'bg-brand-600';
    return (
        <div className={`card flex flex-wrap items-center gap-4 ${compact ? 'px-4 py-3' : 'p-4 sm:p-5'}`} role="status">
            <div className="min-w-48 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                    <p className="font-semibold">
                        ظرفیت اپلیکیشن بیمار: <span className="tabular-nums">{faNum(used)}</span> از <span className="tabular-nums">{faNum(total)}</span>
                    </p>
                    {full && <span className="text-[12px] font-medium text-bad">{total === 0 ? 'بسته‌ای ندارید' : 'پر شده'}</span>}
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-line" aria-hidden>
                    <div className={`h-full rounded-full transition-[width] ${tone}`} style={{ width: `${pct}%` }} />
                </div>
                {!compact && (
                    <p className="mt-2 text-[12px] text-faint">
                        هر بیمار فعال در اپلیکیشن یک جای بسته می‌گیرد؛ بیماران الاینر لابراتوار رایگان‌اند{free_aligner > 0 ? ` (${faNum(free_aligner)} نفر)` : ''}. با پایان درمان جا آزاد می‌شود.
                    </p>
                )}
            </div>
            {showBuy && (
                <Link href={route('app.packages')} className={full ? 'btn-primary' : 'btn-secondary'}>
                    <Package size={18} />
                    خرید بسته
                </Link>
            )}
        </div>
    );
}
