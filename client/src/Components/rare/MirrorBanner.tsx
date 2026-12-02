/**
 * The banner every page shows on a cloud mirror of a desktop clinic (decisions/0364): the clinic server is the
 * only writer, so the person must know before they try that changes go to the clinic (or are refused here), and
 * how fresh this copy is (the age of the last change that arrived).
 *
 * Reads the `deployment` prop (decisions/0358) defensively: it renders nothing when the prop is absent. In
 * Components/rare/: only a mirror draws it, so the layouts load it with `lazy()` there and no other server's
 * first page pays for it (decisions/0106).
 * Never: hide the banner on a mirror, or show it anywhere else.
 */
import { usePage } from '@inertiajs/react';
import { faNum } from '@/lib/format';
import { Info } from '@/lib/icons';

/** The same words as MIRROR_BANNER in server/src/db/mirrorWrites.ts (the refusal's flash and 423 message). */
export const MIRROR_BANNER = 'این نسخه آینهٔ مطب است؛ تغییرها به مطب فرستاده می‌شوند';

/** How long ago the last change from the clinic server arrived, in Persian; null = none yet. */
export function lagText(seconds: number | null): string {
    if (seconds === null) return 'هنوز تغییری از مطب نرسیده است';
    const ago = seconds < 60 ? 'کمتر از یک دقیقه پیش' : seconds < 3600 ? `${faNum(Math.floor(seconds / 60))} دقیقه پیش` : seconds < 86400 ? `${faNum(Math.floor(seconds / 3600))} ساعت پیش` : `${faNum(Math.floor(seconds / 86400))} روز پیش`;
    return `آخرین تغییر رسیده از مطب: ${ago}`;
}

export default function MirrorBanner() {
    const deployment = (usePage().props as { deployment?: { readOnly: boolean; lagSeconds: number | null } }).deployment;
    if (!deployment?.readOnly) return null;
    return (
        <div role="note" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-warn/10 px-4 py-2 text-[13px] text-warn print:hidden">
            <Info size={16} aria-hidden className="shrink-0" />
            <span className="font-semibold">{MIRROR_BANNER}</span>
            <span className="text-faint">{lagText(deployment.lagSeconds)}</span>
        </div>
    );
}
