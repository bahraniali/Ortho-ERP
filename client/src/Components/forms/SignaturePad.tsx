/**
 * A signature drawn with a finger or a pen on the screen (decisions/0331): the clinic's tablet at the desk or the
 * patient's phone. It hands back a PNG data URL after each stroke, or '' once cleared.
 * Rules: pointer events only (pen, touch and mouse alike), the page does not scroll while drawing, the drawing is
 * kept at the screen's pixel density so a printed signature stays sharp.
 * Never: send anything itself; the form that holds it does.
 */
import { useEffect, useRef, useState } from 'react';
import { Eraser } from '@/lib/icons';

/** Height of the drawing area in CSS pixels: room for a signature, small enough for a phone. */
const HEIGHT = 160;

/** `value` only tells whether there is a signature (the drawing itself lives on the canvas); `onChange` gets the PNG. */
export default function SignaturePad({ value, onChange, label = 'امضا' }: { value: string; onChange: (png: string) => void; label?: string }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const drawing = useRef(false);
    const [width, setWidth] = useState(0);

    useEffect(() => {
        const c = canvas.current;
        if (!c) return;
        const fit = () => setWidth(c.parentElement?.clientWidth ?? 300);
        fit();
        window.addEventListener('resize', fit);
        return () => window.removeEventListener('resize', fit);
    }, []);

    useEffect(() => {
        const c = canvas.current;
        if (!c || !width) return;
        const ratio = window.devicePixelRatio || 1;
        c.width = width * ratio;
        c.height = HEIGHT * ratio;
        const ctx = c.getContext('2d')!;
        ctx.scale(ratio, ratio);
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#111827';
        // A resize clears the canvas, so a signature drawn before it has to be drawn again; only a new width runs this.
        if (value) onChange('');
    }, [width]);

    const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        return [e.clientX - r.left, e.clientY - r.top] as const;
    };
    const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drawing.current = true;
        const ctx = e.currentTarget.getContext('2d')!;
        const [x, y] = point(e);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 0.1, y + 0.1);
        ctx.stroke();
    };
    const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!drawing.current) return;
        const ctx = e.currentTarget.getContext('2d')!;
        const [x, y] = point(e);
        ctx.lineTo(x, y);
        ctx.stroke();
    };
    const up = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!drawing.current) return;
        drawing.current = false;
        onChange(e.currentTarget.toDataURL('image/png'));
    };
    const clear = () => {
        const c = canvas.current;
        if (!c) return;
        c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
        onChange('');
    };

    return (
        <div className="grid gap-1">
            <div className="relative overflow-hidden rounded-xl border border-dashed border-line-strong bg-white">
                <canvas ref={canvas} aria-label={label} role="img" style={{ width: '100%', height: HEIGHT, touchAction: 'none' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
                {!value && <span className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-[12px] text-faint">با انگشت یا قلم اینجا امضا کنید</span>}
            </div>
            {value && <button type="button" className="btn-ghost justify-self-start text-[12px]" onClick={clear}><Eraser size={16} />پاک کردن و امضای دوباره</button>}
        </div>
    );
}
