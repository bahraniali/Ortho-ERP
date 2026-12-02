/**
 * A page to write and sketch on with a pen or a finger (decisions/0333): a handwritten note, a sketch, or marks on a
 * chart of the teeth. Two layers: the background (blank, lined or the teeth) and the ink, so the eraser never rubs
 * the background out; `exportPng` flattens both into one picture for the record.
 * Rules: one fixed page size whatever the screen, so a note looks the same on every device and prints the same; a
 * pen's pressure changes the line's width; once a pen has touched the page, fingers are ignored (the hand resting on
 * the tablet does not draw).
 * Never: send anything itself; the card that holds it does.
 */
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Eraser, Pencil, Trash2, Undo } from '@/lib/icons';

/** The page's size in its own pixels: about A4's shape, fine enough for handwriting. */
const PAGE_W = 1000;
const PAGE_H = 1300;
/** How many strokes «برگرداندن» can take back. */
const UNDO_STEPS = 20;

export type Background = 'blank' | 'lined' | 'teeth';
export interface DrawingBoardApi {
    /** The page as one PNG; null when nothing was drawn. */
    exportPng: () => Promise<Blob | null>;
}

const INKS = [
    { color: '#111827', label: 'مشکی' },
    { color: '#1d4ed8', label: 'آبی' },
    { color: '#dc2626', label: 'قرمز' },
];

/**
 * The chart's rows, one quadrant each, in FDI numbers, left to right as the dentist facing the patient sees them; a row
 * of eight keeps each tooth large enough to write in on a phone. The room under the chart is for the note.
 */
const QUADRANTS = [
    { label: 'بالا، راست بیمار', teeth: [18, 17, 16, 15, 14, 13, 12, 11] },
    { label: 'بالا، چپ بیمار', teeth: [21, 22, 23, 24, 25, 26, 27, 28] },
    { label: 'پایین، راست بیمار', teeth: [48, 47, 46, 45, 44, 43, 42, 41] },
    { label: 'پایین، چپ بیمار', teeth: [31, 32, 33, 34, 35, 36, 37, 38] },
];

function paintBackground(ctx: CanvasRenderingContext2D, kind: Background) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    if (kind === 'lined') {
        for (let y = 90; y < PAGE_H; y += 52) {
            ctx.beginPath();
            ctx.moveTo(40, y);
            ctx.lineTo(PAGE_W - 40, y);
            ctx.stroke();
        }
    }
    if (kind === 'teeth') {
        const cell = (PAGE_W - 80) / 8;
        ctx.textAlign = 'center';
        QUADRANTS.forEach((q, r) => {
            const top = 70 + r * (cell + 90);
            ctx.font = '24px sans-serif';
            ctx.fillStyle = '#64748b';
            ctx.textAlign = 'right';
            ctx.fillText(q.label, PAGE_W - 40, top - 16);
            ctx.textAlign = 'center';
            ctx.font = '26px sans-serif';
            q.teeth.forEach((n, i) => {
                const x = 40 + i * cell;
                ctx.strokeRect(x, top, cell, cell);
                ctx.fillText(n.toLocaleString('fa-IR', { useGrouping: false }), x + cell / 2, top + cell + 32);
            });
        });
    }
}

/** Whether anything is left on the ink layer (strokes undone or erased leave it empty). */
function hasInk(c: HTMLCanvasElement): boolean {
    const px = c.getContext('2d')!.getImageData(0, 0, PAGE_W, PAGE_H).data;
    for (let i = 3; i < px.length; i += 4) if (px[i]! > 0) return true;
    return false;
}

export default function DrawingBoard({ background, ref }: { background: Background; ref?: Ref<DrawingBoardApi> }) {
    const back = useRef<HTMLCanvasElement>(null);
    const ink = useRef<HTMLCanvasElement>(null);
    const drawing = useRef(false);
    const penSeen = useRef(false);
    const history = useRef<ImageData[]>([]);
    const [color, setColor] = useState(INKS[0]!.color);
    const [erasing, setErasing] = useState(false);
    const [drawn, setDrawn] = useState(false);

    useEffect(() => {
        paintBackground(back.current!.getContext('2d')!, background);
    }, [background]);

    useImperativeHandle(ref, () => ({
        exportPng: async () => {
            if (!hasInk(ink.current!)) return null;
            const out = document.createElement('canvas');
            out.width = PAGE_W;
            out.height = PAGE_H;
            const ctx = out.getContext('2d')!;
            ctx.drawImage(back.current!, 0, 0);
            ctx.drawImage(ink.current!, 0, 0);
            return new Promise((resolve) => out.toBlob((b) => resolve(b), 'image/png'));
        },
    }), []);

    /** The pointer's place on the page, whatever size the page is drawn at. */
    const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        return [((e.clientX - r.left) / r.width) * PAGE_W, ((e.clientY - r.top) / r.height) * PAGE_H] as const;
    };
    const styleFor = (ctx: CanvasRenderingContext2D, e: React.PointerEvent) => {
        const pressure = e.pointerType === 'pen' && e.pressure > 0 ? 0.4 + e.pressure : 1;
        ctx.globalCompositeOperation = erasing ? 'destination-out' : 'source-over';
        ctx.strokeStyle = color;
        ctx.lineWidth = (erasing ? 28 : 3) * pressure;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
    };
    const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (e.pointerType === 'pen') penSeen.current = true;
        else if (e.pointerType === 'touch' && penSeen.current) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const ctx = e.currentTarget.getContext('2d')!;
        history.current = [...history.current.slice(-(UNDO_STEPS - 1)), ctx.getImageData(0, 0, PAGE_W, PAGE_H)];
        drawing.current = true;
        styleFor(ctx, e);
        const [x, y] = at(e);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 0.1, y + 0.1);
        ctx.stroke();
    };
    const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!drawing.current) return;
        const ctx = e.currentTarget.getContext('2d')!;
        styleFor(ctx, e);
        const [x, y] = at(e);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x, y);
    };
    const up = () => {
        if (!drawing.current) return;
        drawing.current = false;
        setDrawn(true);
    };
    const undo = () => {
        const last = history.current.pop();
        if (last) ink.current!.getContext('2d')!.putImageData(last, 0, 0);
        if (!history.current.length) setDrawn(false);
    };
    const clear = () => {
        const ctx = ink.current!.getContext('2d')!;
        history.current = [...history.current.slice(-(UNDO_STEPS - 1)), ctx.getImageData(0, 0, PAGE_W, PAGE_H)];
        ctx.clearRect(0, 0, PAGE_W, PAGE_H);
    };

    const tool = (on: boolean) => `btn-ghost min-h-10 px-2.5 ${on ? 'bg-brand-50 text-brand-700' : ''}`;
    return (
        <div className="grid gap-2">
            <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="ابزار نوشتن">
                {INKS.map((i) => (
                    <button key={i.color} type="button" className={tool(!erasing && color === i.color)} aria-pressed={!erasing && color === i.color} onClick={() => { setColor(i.color); setErasing(false); }}>
                        <Pencil size={18} style={{ color: i.color }} />{i.label}
                    </button>
                ))}
                <button type="button" className={tool(erasing)} aria-pressed={erasing} onClick={() => setErasing(true)}><Eraser size={18} />پاک‌کن</button>
                <span className="flex-1" />
                <button type="button" className="btn-ghost min-h-10 px-2.5" disabled={!drawn} onClick={undo}><Undo size={18} />برگرداندن</button>
                <button type="button" className="btn-ghost min-h-10 px-2.5 text-bad" disabled={!drawn} onClick={clear}><Trash2 size={18} />پاک کردن همه</button>
            </div>
            <div className="relative w-full overflow-hidden rounded-xl border border-line-strong" style={{ aspectRatio: `${PAGE_W} / ${PAGE_H}` }}>
                <canvas ref={back} width={PAGE_W} height={PAGE_H} className="absolute inset-0 size-full" aria-hidden />
                <canvas ref={ink} width={PAGE_W} height={PAGE_H} role="img" aria-label="صفحهٔ یادداشت" className="absolute inset-0 size-full" style={{ touchAction: 'none' }}
                    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
            </div>
        </div>
    );
}
