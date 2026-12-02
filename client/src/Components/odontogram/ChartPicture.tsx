/**
 * The tooth pickers' chart (decisions/0322, before it the lab's arch of decisions/0129): the patient's odontogram
 * as a picture, with the chosen teeth and each group's teeth coloured over it and a tap target on every tooth.
 *
 * Why a picture and not the chart itself: the library's engine is one per page (engine.tsx), and a picker only
 * needs to show the chart and report taps. The patient is the page's (`ChartPatient`, lib/chartPatient.tsx);
 * without one, the blank chart.
 * Rules: FDI numbers, the patient's right on the screen's left; a primary tooth (51–85) is picked on the
 * permanent tooth drawn in its place (11 → 51), as the chart keeps one position for both.
 * Never: change a tooth by itself, it only reports taps; put anything into the page but the cleaned picture
 * (the server's cleanSvg, or the engine's own export).
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useChartPatient } from '@/lib/chartPatient';
import { onSharedPicture, patientPicture, pictureOf, sharedPicture } from './engine';

/** Teeth that share a colour on the chart: a state, or the current choice. */
export interface ChartGroup { label: string; teeth: number[]; fill: string; outline: string }

type Box = { x: number; y: number; w: number; h: number };

/** The colour of chosen teeth, the lab's violet. */
const PICKED = { fill: '#ede9fe', outline: '#7c3aed' };

/** A primary tooth's number from the permanent tooth drawn in its place (11 → 51, 35 → 75); molars have none. */
const asPrimary = (t: number): number | null => (t % 10 <= 5 ? t + 40 : null);

/** The picture to show: the editor's on this page, else the patient's, else the blank chart. Undefined while it comes. */
function usePicture(patientId: number | null): string | undefined {
    const [svg, setSvg] = useState<string | undefined>(() => (patientId === null ? undefined : sharedPicture(patientId)));
    useEffect(() => {
        let gone = false;
        const show = (s: string) => { if (!gone) setSvg(s); };
        const fromEditor = () => { const s = patientId === null ? undefined : sharedPicture(patientId); if (s) show(s); return Boolean(s); };
        if (!fromEditor()) {
            const own = patientId === null ? pictureOf(null) : patientPicture(patientId).catch(() => pictureOf(null));
            void own.then((s) => { if (!fromEditor()) show(s); }, () => undefined);
        }
        const off = onSharedPicture(fromEditor);
        return () => { gone = true; off(); };
    }, [patientId]);
    return svg;
}

/** Each tooth's box in the drawing (both of its views together), relative to `base`. */
function measureTeeth(base: HTMLElement, svgHost: HTMLElement): Record<number, Box> {
    const origin = base.getBoundingClientRect();
    const out: Record<number, Box> = {};
    for (const el of svgHost.querySelectorAll<SVGElement>('[data-tooth]')) {
        const t = Number(el.dataset.tooth);
        const r = el.getBoundingClientRect();
        const b = { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
        const had = out[t];
        out[t] = had ? union(had, b) : b;
    }
    return out;
}

const union = (a: Box, b: Box): Box => {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/**
 * Inputs: `selected` teeth (violet), `groups` (coloured by the first group a tooth is in), `marks` (small
 * labels on a tooth, e.g. its surfaces), `onTooth` (tap; leave out for read-only), `primary` (pick primary
 * teeth), `label` (the group's name for screen readers). No side effects but drawing the picture once.
 */
export default function ChartPicture({ selected = [], groups = [], marks = {}, onTooth, primary = false, label }: {
    selected?: number[];
    groups?: ChartGroup[];
    marks?: Record<number, ReactNode>;
    onTooth?: (tooth: number) => void;
    primary?: boolean;
    label: string;
}) {
    const svg = usePicture(useChartPatient());
    const ref = useRef<HTMLDivElement>(null);
    const host = useRef<HTMLDivElement>(null);
    const [boxes, setBoxes] = useState<Record<number, Box>>({});

    useLayoutEffect(() => {
        const base = ref.current, pic = host.current;
        if (!base || !pic || !svg) return;
        const measure = () => setBoxes(measureTeeth(base, pic));
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(base);
        return () => ro.disconnect();
    }, [svg]);

    const colour = new Map<number, { fill: string; outline: string }>();
    for (const g of [{ label: 'انتخاب', teeth: selected, ...PICKED }, ...groups]) for (const t of g.teeth) if (!colour.has(t)) colour.set(t, g);

    if (!svg) return <ChartPictureSpace />;
    return (
        <div ref={ref} role="group" aria-label={label} className="chart-picture relative mx-auto w-full max-w-[42rem] select-none" dir="ltr">
            <div ref={host} className="chart-picture-art pointer-events-none" aria-hidden dangerouslySetInnerHTML={{ __html: svg }} />
            {Object.entries(boxes).map(([k, b]) => {
                const t = primary ? asPrimary(Number(k)) : Number(k);
                if (t === null) return null;
                const c = colour.get(t);
                const mark = marks[t];
                return (
                    <span key={k}>
                        {c && <span className="pointer-events-none absolute rounded-md border-2" style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderColor: c.outline, backgroundColor: `${c.outline}24` }} />}
                        {onTooth && (
                            <button type="button" role="checkbox" aria-checked={selected.includes(t)} aria-label={`دندان ${t}`} onClick={() => onTooth(t)}
                                className="absolute rounded-md hover:bg-brand-500/10 focus-visible:outline-2 focus-visible:outline-brand-500"
                                style={{ left: b.x, top: b.y, width: b.w, height: b.h }} />
                        )}
                        {mark && <span className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2" style={{ left: b.x + b.w / 2, top: b.y + b.h / 2 }}>{mark}</span>}
                    </span>
                );
            })}
        </div>
    );
}

/** The chart's place while its picture comes, so the form below does not jump. */
export function ChartPictureSpace() {
    return <div className="skeleton mx-auto aspect-[664/524] w-full max-w-[42rem] rounded-xl" aria-hidden />;
}
