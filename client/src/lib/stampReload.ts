/**
 * Keep a page live by polling a cheap fingerprint and reloading only the named props when it changes
 * (decisions/0051). Polling, not a push channel: it needs nothing from the proxy in front of the app,
 * and a desk sees a change within one interval. It pauses while the tab is hidden and checks at
 * once when the tab comes back.
 */
import { router } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';
import { getJson } from '@/lib/http';

/** Reload the named props whenever the stamp at `url` changes. */
export function useStampReload(url: string, stamp: string, only: string[], everyMs = 5000): void {
    const seen = useRef(stamp);
    seen.current = stamp;
    useEffect(() => {
        let busy = false;
        const check = async () => {
            if (busy || document.visibilityState !== 'visible') return;
            busy = true;
            try {
                const r = await getJson<{ stamp: string }>(url);
                if (r.stamp !== seen.current) {
                    seen.current = r.stamp;
                    router.reload({ only: [...only, 'stamp'] });
                }
            } catch {
                // A dropped poll is retried on the next tick; the board keeps what it shows.
            } finally {
                busy = false;
            }
        };
        const timer = setInterval(check, everyMs);
        document.addEventListener('visibilitychange', check);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', check);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [url, everyMs]);
}

/** The current time, re-rendered every `everyMs` (for "waiting N minutes" labels). */
export function useNow(everyMs = 30_000): number {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), everyMs);
        return () => clearInterval(t);
    }, [everyMs]);
    return now;
}
