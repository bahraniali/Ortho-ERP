/**
 * Requested teeth marked on a chart picture (decisions/0322): a letter and its printed page show the patient's
 * odontogram with the teeth it asks for framed, as the tooth pickers do on screen.
 *
 * Rules: the picture is one lib/svg.ts already rebuilt; each tooth's drawings are the nested `<svg data-tooth>`
 * the odontogram's export writes (Ortho patch 4), at their `x`, `y`, `width` and `height`; a primary tooth
 * (51–85) is framed on the position the chart keeps for it (55 → 15). Teeth the picture lacks are left out.
 * Never: change the picture's own drawing; the frames are added after it, so they lie on top.
 */
import { chartPosition } from './odontogramMapping.js';

type Box = { x: number; y: number; w: number; h: number };

const NUMBER = (attrs: string, name: string): number | null => {
    const m = new RegExp(`\\s${name}="(-?[\\d.]+)"`).exec(attrs);
    return m ? Number(m[1]) : null;
};

/** Each tooth's box in the picture: its views together. */
function toothBoxes(svg: string): Map<number, Box> {
    const boxes = new Map<number, Box>();
    for (const m of svg.matchAll(/<svg\b([^>]*\sdata-tooth="(\d+)"[^>]*)>/g)) {
        const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((n) => NUMBER(m[1], n));
        if (x === null || y === null || w === null || h === null) continue;
        const tooth = Number(m[2]);
        const had = boxes.get(tooth);
        boxes.set(tooth, had ? union(had, { x, y, w, h }) : { x, y, w, h });
    }
    return boxes;
}

const union = (a: Box, b: Box): Box => {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/**
 * The picture with a violet frame around each of `teeth` (FDI, permanent or primary). Input: a cleaned chart
 * picture. Result: the same SVG text with the frames before its last closing tag. Pure.
 */
export function markTeeth(svg: string, teeth: number[]): string {
    const boxes = toothBoxes(svg);
    const frames = [...new Set(teeth.map((t) => chartPosition(t).position))]
        .flatMap((p) => {
            const b = boxes.get(p);
            return b ? [`<rect x="${b.x - 2}" y="${b.y - 2}" width="${b.w + 4}" height="${b.h + 4}" rx="5" fill="#7c3aed" fill-opacity="0.12" stroke="#7c3aed" stroke-width="2"/>`] : [];
        })
        .join('');
    const end = svg.lastIndexOf('</svg>');
    return end < 0 || !frames ? svg : `${svg.slice(0, end)}<g class="marks">${frames}</g>${svg.slice(end)}`;
}
