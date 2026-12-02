/**
 * The clinic's live feed from ORTHO Lab, proxied by /app/events behind the staff session. One
 * EventSource for the whole tab (it survives Inertia page changes); the browser reconnects by itself
 * and sends Last-Event-ID, which the server passes to the lab as `after`.
 */
import { useEffect } from 'react';
import { getJson } from '@/lib/http';

/** One event of the live feed. */
export interface LiveEvent {
    type: 'message' | 'incident' | 'photos' | 'wear';
    id: string;
    data: Record<string, unknown> & { account_id?: number | null };
}

export interface AppBadges {
    unread: number;
    incidents: number;
    photos: number;
}

type Handler = (e: LiveEvent) => void;
const handlers = new Set<Handler>();
let source: EventSource | null = null;
let badges: AppBadges | null = null;
const badgeWatchers = new Set<(b: AppBadges) => void>();
let badgeTimer: ReturnType<typeof setTimeout> | null = null;

function connect() {
    if (source || typeof EventSource === 'undefined') return;
    source = new EventSource(route('app.events'), { withCredentials: true });
    for (const type of ['message', 'incident', 'photos', 'wear'] as const) {
        source.addEventListener(type, (ev) => {
            let data: LiveEvent['data'] = {};
            try {
                data = JSON.parse((ev as MessageEvent).data);
            } catch {
                return;
            }
            const e: LiveEvent = { type, id: (ev as MessageEvent).lastEventId, data };
            if ((type === 'message' && data.message && (data.message as { sender?: string }).sender === 'patient') || type === 'incident') chime(type === 'incident');
            handlers.forEach((h) => h(e));
            if (type !== 'wear') scheduleBadges();
        });
    }
}

export function useLive(handler: Handler, deps: unknown[] = []): void {
    useEffect(() => {
        connect();
        handlers.add(handler);
        return () => void handlers.delete(handler);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
}

function scheduleBadges() {
    if (badgeTimer) return;
    badgeTimer = setTimeout(() => {
        badgeTimer = null;
        void refreshBadges();
    }, 400);
}

export async function refreshBadges(): Promise<void> {
    try {
        badges = await getJson<AppBadges>(route('app.badges'));
        badgeWatchers.forEach((w) => w(badges!));
    } catch {
        // the lab may be unreachable for a moment; the badges keep their last value
    }
}

/** The navigation badges: cached across pages, refreshed on connect and on every event. */
export function useAppBadges(enabled: boolean, onChange: (b: AppBadges) => void): void {
    useEffect(() => {
        if (!enabled) return;
        connect();
        badgeWatchers.add(onChange);
        if (badges) onChange(badges);
        else void refreshBadges();
        return () => void badgeWatchers.delete(onChange);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled]);
}

let audio: AudioContext | null = null;

/** A short two-note chime, synthesized (no asset); browsers allow it after the first user gesture. */
export function chime(urgent = false): void {
    try {
        audio ??= new AudioContext();
        if (audio.state === 'suspended') void audio.resume();
        const notes = urgent ? [880, 660, 880] : [660, 880];
        notes.forEach((f, i) => {
            const osc = audio!.createOscillator();
            const gain = audio!.createGain();
            osc.type = 'sine';
            osc.frequency.value = f;
            const t = audio!.currentTime + i * 0.16;
            gain.gain.setValueAtTime(0.0001, t);
            gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
            osc.connect(gain).connect(audio!.destination);
            osc.start(t);
            osc.stop(t + 0.16);
        });
    } catch {
        // no audio here
    }
}
