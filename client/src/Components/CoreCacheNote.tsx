/**
 * The note shown while Ortho Core does not answer (desktop edition, decisions/0360): how old the
 * last answer kept on this server is, and a warning once it is older than 14 days. Clinic work is
 * never blocked by it; the note only says why modules and packages may be out of date.
 */
import { faDate } from '@/lib/format';

/** How old Core's kept answers are, as the server sends it (domain/system/coreCache.ts). */
export interface CoreCacheAge {
    fetched_at: string;
    stale: boolean;
}

export default function CoreCacheNote({ cached }: { cached: CoreCacheAge | null }) {
    if (!cached) return null;
    return (
        <p className={`mt-2 text-[13px] ${cached.stale ? 'text-warn font-semibold' : 'text-muted'}`}>
            {cached.stale
                ? `آخرین پاسخ Ortho Core برای ${faDate(cached.fetched_at)} است و بیش از ۱۴ روز گذشته؛ امکانات و بسته‌ها شاید به‌روز نباشند. سرور مطب را به اینترنت وصل کنید. کار مطب متوقف نمی‌شود.`
                : `تا وقتی Ortho Core پاسخ ندهد، آخرین پاسخ آن (${faDate(cached.fetched_at)}) به کار می‌رود.`}
        </p>
    );
}
