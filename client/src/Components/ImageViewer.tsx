/**
 * The image viewer (phase 3.3, decisions/0066): one patient's pictures full screen, with zoom and pan
 * (two fingers on a phone, the wheel or the buttons on a computer), brightness and contrast, invert
 * for radiographs, rotate and mirror, full screen, the file as it arrived, and the previous and next
 * picture.
 *
 * Rules: every tool changes only what is shown, never the stored file, so the rule that a
 * radiograph's contrast is never altered (owner's decision 2026-10-27) holds. The picture is the
 * full-resolution file the app serves (`documents.show`, audited on each open).
 * Never: save or upload anything from here.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { faNum } from '@/lib/format';
import { ChevronLeft, ChevronRight, Contrast, ExternalLink, FlipHorizontal, Invert, Maximize, RotateCw, Sun, X, ZoomIn, ZoomOut, ZoomReset } from '@/lib/icons';

/** One picture the viewer can show. */
export interface ViewerImage {
    id: number;
    label: string;
    /** A second line: date, treatment, view. */
    sub?: string;
    has_original?: boolean;
    /** Another address than the document's file: its corrected copy waiting for a person (decisions/0070). */
    src?: string;
}

interface View { scale: number; x: number; y: number; rotate: number; mirror: boolean; brightness: number; contrast: number; invert: boolean }
const START: View = { scale: 1, x: 0, y: 0, rotate: 0, mirror: false, brightness: 100, contrast: 100, invert: false };
const MIN = 1;
const MAX = 8;
const clamp = (v: number) => Math.min(MAX, Math.max(MIN, v));

export default function ImageViewer({ images, start, onClose }: { images: ViewerImage[]; start: number; onClose: () => void }) {
    const [index, setIndex] = useState(start);
    const [view, setView] = useState<View>(START);
    const [loaded, setLoaded] = useState(false);
    const frame = useRef<HTMLDivElement>(null);
    const pointers = useRef(new Map<number, { x: number; y: number }>());
    const pinch = useRef<{ distance: number; scale: number } | null>(null);
    const image = images[index];

    const go = useCallback((step: number) => {
        setIndex((i) => (i + step + images.length) % images.length);
        setView(START);
        setLoaded(false);
    }, [images.length]);
    const zoom = (factor: number) => setView((v) => ({ ...v, scale: clamp(v.scale * factor), ...(clamp(v.scale * factor) === 1 ? { x: 0, y: 0 } : {}) }));

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
            // The page reads right to left: the next picture is on the left.
            else if (e.key === 'ArrowLeft') go(1);
            else if (e.key === 'ArrowRight') go(-1);
            else if (e.key === '+' || e.key === '=') zoom(1.25);
            else if (e.key === '-') zoom(0.8);
        };
        document.addEventListener('keydown', onKey);
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.removeEventListener('keydown', onKey);
            document.body.style.overflow = overflow;
        };
    }, [go, onClose]);

    const down = (e: ReactPointerEvent) => {
        (e.target as Element).setPointerCapture?.(e.pointerId);
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()];
            pinch.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), scale: view.scale };
        }
    };
    const move = (e: ReactPointerEvent) => {
        const before = pointers.current.get(e.pointerId);
        if (!before) return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.current.size === 2 && pinch.current) {
            const [a, b] = [...pointers.current.values()];
            const scale = clamp((pinch.current.scale * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.current.distance);
            setView((v) => ({ ...v, scale }));
        } else if (pointers.current.size === 1 && view.scale > 1) {
            setView((v) => ({ ...v, x: v.x + e.clientX - before.x, y: v.y + e.clientY - before.y }));
        }
    };
    const up = (e: ReactPointerEvent) => {
        pointers.current.delete(e.pointerId);
        if (pointers.current.size < 2) pinch.current = null;
    };
    const fullScreen = () => (document.fullscreenElement ? document.exitFullscreen() : frame.current?.requestFullscreen())?.catch(() => undefined);

    const file = route('documents.show', image.id);
    const src = image.src ?? file;
    const transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale}) rotate(${view.rotate}deg) scaleX(${view.mirror ? -1 : 1})`;
    const filter = `brightness(${view.brightness}%) contrast(${view.contrast}%)${view.invert ? ' invert(1)' : ''}`;
    const tool = 'flex size-11 items-center justify-center rounded-xl text-white/90 hover:bg-white/10 aria-pressed:bg-white/20';
    return (
        <div ref={frame} className="fixed inset-0 z-50 flex flex-col bg-neutral-950 text-white" role="dialog" aria-modal="true" aria-label={`نمایش ${image.label}`}>
            <header className="flex items-center gap-3 px-3 py-2">
                <button type="button" className={tool} onClick={onClose} aria-label="بستن"><X size={22} /></button>
                <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{image.label}</p>
                    {image.sub && <p className="truncate text-[12px] text-white/60">{image.sub}</p>}
                </div>
                {images.length > 1 && <span className="text-[13px] tabular-nums text-white/70">{faNum(index + 1)} از {faNum(images.length)}</span>}
                <a className={tool} href={src} target="_blank" rel="noopener" aria-label="باز کردن فایل با وضوح کامل در برگهٔ تازه"><ExternalLink size={20} /></a>
                {image.has_original && <a className="flex min-h-11 items-center rounded-xl px-3 text-[13px] hover:bg-white/10" href={`${file}?original=1`} target="_blank" rel="noopener">فایل اصلی</a>}
                <button type="button" className={tool} onClick={fullScreen} aria-label="تمام‌صفحه"><Maximize size={20} /></button>
            </header>
            <div
                className="relative flex-1 touch-none select-none overflow-hidden"
                onPointerDown={down}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
                onWheel={(e) => zoom(e.deltaY < 0 ? 1.15 : 0.87)}
                onDoubleClick={() => setView((v) => (v.scale > 1 ? { ...v, scale: 1, x: 0, y: 0 } : { ...v, scale: 2.5 }))}
            >
                {!loaded && <p className="absolute inset-0 flex items-center justify-center text-white/60">در حال بارگذاری…</p>}
                <img
                    key={src}
                    src={src}
                    alt={image.label}
                    draggable={false}
                    onLoad={() => setLoaded(true)}
                    className="absolute inset-0 m-auto max-h-full max-w-full object-contain"
                    style={{ transform, filter, cursor: view.scale > 1 ? 'grab' : 'zoom-in', transition: pointers.current.size ? 'none' : 'transform 120ms' }}
                />
                {images.length > 1 && (
                    <>
                        <button type="button" className="absolute right-2 top-1/2 flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 hover:bg-black/70" onClick={() => go(-1)} aria-label="تصویر قبلی"><ChevronRight size={26} /></button>
                        <button type="button" className="absolute left-2 top-1/2 flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 hover:bg-black/70" onClick={() => go(1)} aria-label="تصویر بعدی"><ChevronLeft size={26} /></button>
                    </>
                )}
            </div>
            <footer className="grid gap-2 border-t border-white/10 px-3 py-2">
                <div className="flex flex-wrap items-center justify-center gap-1">
                    <button type="button" className={tool} onClick={() => zoom(1.25)} aria-label="بزرگ‌نمایی"><ZoomIn size={20} /></button>
                    <button type="button" className={tool} onClick={() => zoom(0.8)} aria-label="کوچک‌نمایی"><ZoomOut size={20} /></button>
                    <button type="button" className={tool} onClick={() => setView(START)} aria-label="بازگشت به حالت اول"><ZoomReset size={20} /></button>
                    <button type="button" className={tool} onClick={() => setView((v) => ({ ...v, rotate: (v.rotate + 90) % 360 }))} aria-label="چرخش ۹۰ درجه"><RotateCw size={20} /></button>
                    <button type="button" className={tool} aria-pressed={view.mirror} onClick={() => setView((v) => ({ ...v, mirror: !v.mirror }))} aria-label="قرینه"><FlipHorizontal size={20} /></button>
                    <button type="button" className={tool} aria-pressed={view.invert} onClick={() => setView((v) => ({ ...v, invert: !v.invert }))} aria-label="معکوس کردن رنگ"><Invert size={20} /></button>
                </div>
                <div className="mx-auto grid w-full max-w-xl gap-x-4 gap-y-1 sm:grid-cols-2">
                    <Slider icon={<Sun size={18} />} label="نور" value={view.brightness} onChange={(brightness) => setView((v) => ({ ...v, brightness }))} />
                    <Slider icon={<Contrast size={18} />} label="کنتراست" value={view.contrast} onChange={(contrast) => setView((v) => ({ ...v, contrast }))} />
                </div>
            </footer>
        </div>
    );
}

/** A 20–300% control for one display filter; 100 is the picture as stored. */
function Slider({ icon, label, value, onChange }: { icon: ReactNode; label: string; value: number; onChange: (v: number) => void }) {
    return (
        <label className="flex min-h-11 items-center gap-2 text-[13px] text-white/80">
            {icon}
            <span className="w-14 shrink-0">{label}</span>
            <input type="range" min={20} max={300} step={5} value={value} onChange={(e) => onChange(Number(e.target.value))} onDoubleClick={() => onChange(100)} className="min-w-0 flex-1 accent-white" aria-label={label} />
            <span className="w-10 text-end tabular-nums">{faNum(value)}٪</span>
        </label>
    );
}
