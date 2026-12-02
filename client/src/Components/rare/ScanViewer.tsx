/**
 * The scan viewer (phase 11.4, decisions/0119): a patient's DICOM radiographs and STL models, full
 * screen, with a ruler and notes, and two scans side by side to compare.
 *
 * Rules:
 * - DICOM: window and level change only what is shown (a radiograph's file is never altered, owner's
 *   decision 2026-10-27); a ruler is in millimetres only when the file states its pixel spacing;
 * - STL: turned, zoomed and moved with the mouse or fingers; a ruler between two points of the model
 *   is in the model's units, which intraoral scanners write in millimetres;
 * - rulers and notes are saved beside the file (`documents.annotations`), never into it;
 * - the libraries (dicom-parser, three.js) are fetched only when a scan is opened (`viewer` file).
 * Never: upload or change a file from here.
 */
import { router } from '@inertiajs/react';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { faNum } from '@/lib/format';
import { Columns, Contrast, Cube, Download, Invert, Message, Ruler, Save, Trash2, X, ZoomIn, ZoomOut } from '@/lib/icons';
import type { DocumentRow, ScanAnnotation } from '@/types';
import { DicomRefusal, lengthMm, paint, readDicom, type DicomImage } from './dicomImage';

type Tool = 'look' | 'ruler' | 'note';

/** The viewer's buttons on its dark background, as ImageViewer.tsx draws them. */
const BTN = 'inline-flex min-h-9 items-center gap-1 rounded-xl px-2.5 text-white/90 hover:bg-white/10 aria-pressed:bg-white/20 disabled:opacity-50';

export default function ScanViewer({ scans, start, canEdit, onClose }: { scans: DocumentRow[]; start: number; canEdit: boolean; onClose: () => void }) {
    const [first, setFirst] = useState(start);
    // The second scan beside the first, or null for one.
    const [second, setSecond] = useState<number | null>(null);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        document.addEventListener('keydown', onKey);
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; };
    }, [onClose]);
    const pick = (value: number, set: (i: number) => void) => (
        <select className="input min-h-9 max-w-56 py-1 text-[13px]" aria-label="فایل" value={value} onChange={(e) => set(Number(e.target.value))}>
            {scans.map((s, i) => <option key={s.id} value={i}>{labelOf(s)}</option>)}
        </select>
    );
    return (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#0b1220] text-white" role="dialog" aria-modal="true" aria-label="نمایش اسکن">
            <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                {pick(first, setFirst)}
                {scans.length > 1 && (second === null
                    ? <button type="button" className={BTN} onClick={() => setSecond(first === 0 ? 1 : 0)}><Columns size={17} />مقایسه</button>
                    : <>{pick(second, setSecond)}<button type="button" className={BTN} onClick={() => setSecond(null)}>یک فایل</button></>)}
                <button type="button" className={`${BTN} ms-auto`} aria-label="بستن" onClick={onClose}><X size={18} /></button>
            </div>
            <div className={`grid min-h-0 flex-1 gap-1 ${second === null ? '' : 'md:grid-cols-2'}`}>
                <ScanPane key={scans[first].id} scan={scans[first]} canEdit={canEdit} />
                {second !== null && <ScanPane key={`b${scans[second].id}`} scan={scans[second]} canEdit={canEdit} />}
            </div>
        </div>
    );
}

const labelOf = (d: DocumentRow) => [d.kind_label, d.title, d.taken_on ?? d.created_at.slice(0, 10)].filter(Boolean).join(' · ');

/** One scan with its own tools, rulers and notes; saving sends this scan's list. */
function ScanPane({ scan, canEdit }: { scan: DocumentRow; canEdit: boolean }) {
    const [notes, setNotes] = useState<ScanAnnotation[]>(scan.annotations ?? []);
    const [tool, setTool] = useState<Tool>('look');
    const [text, setText] = useState('');
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const add = (a: ScanAnnotation) => { setNotes((n) => [...n, a]); setDirty(true); };
    const remove = (i: number) => { setNotes((n) => n.filter((_, j) => j !== i)); setDirty(true); };
    const save = () => router.put(route('documents.annotations', scan.id), { annotations: notes }, {
        preserveScroll: true,
        preserveState: true,
        onStart: () => setSaving(true),
        onFinish: () => setSaving(false),
        onSuccess: () => setDirty(false),
    });
    const placing = { tool, text, add, onPlaced: () => setText('') };
    return (
        <div className="flex min-h-0 flex-col border-white/10 md:border-s">
            <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2 text-[13px]">
                <ToolButton active={tool === 'look'} onClick={() => setTool('look')} icon={scan.viewer === 'stl' ? <Cube size={17} /> : <Contrast size={17} />} label="نمایش" />
                <ToolButton active={tool === 'ruler'} onClick={() => setTool('ruler')} icon={<Ruler size={17} />} label="خط‌کش" />
                <ToolButton active={tool === 'note'} onClick={() => setTool('note')} icon={<Message size={17} />} label="یادداشت" />
                {tool === 'note' && <input className="input min-h-9 w-44 py-1 text-[13px] text-ink" placeholder="متن، سپس روی فایل بزنید" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />}
                <a className={BTN} href={route('documents.show', scan.id)} download><Download size={17} />دانلود</a>
                {canEdit && dirty && <button type="button" className={`${BTN} bg-brand-600`} disabled={saving} onClick={save}><Save size={17} />ذخیره</button>}
            </div>
            <div className="relative min-h-[45vh] flex-1 overflow-hidden">
                {scan.viewer === 'dicom' ? <DicomPane id={scan.id} notes={notes} placing={placing} /> : <StlPane id={scan.id} notes={notes} placing={placing} />}
            </div>
            {notes.length > 0 && (
                <ol className="max-h-32 overflow-y-auto px-3 py-2 text-[12px] text-white/80">
                    {notes.map((n, i) => (
                        <li key={i} className="flex items-center gap-2 py-0.5">
                            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-warn text-[11px] text-ink">{faNum(i + 1)}</span>
                            <span className="flex-1">{n.type === 'ruler' ? (n.mm === null ? 'خط‌کش (فایل فاصلهٔ پیکسل ندارد)' : `${faNum(n.mm)} میلی‌متر`) : n.text}</span>
                            {canEdit && <button type="button" className="p-1 text-white/60 hover:text-white" aria-label="حذف" onClick={() => remove(i)}><Trash2 size={14} /></button>}
                        </li>
                    ))}
                </ol>
            )}
        </div>
    );
}

function ToolButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: ReactNode; label: string }) {
    return <button type="button" aria-pressed={active} className={BTN} onClick={onClick}>{icon}{label}</button>;
}

interface Placing { tool: Tool; text: string; add: (a: ScanAnnotation) => void; onPlaced: () => void }

/** Turns clicks into a ruler (two points) or a note (one point with the typed words). */
function usePlacer(placing: Placing, measure: (a: number[], b: number[]) => number | null) {
    const [pending, setPending] = useState<number[] | null>(null);
    useEffect(() => setPending(null), [placing.tool]);
    const place = (p: number[]) => {
        if (placing.tool === 'note' && placing.text.trim()) { placing.add({ type: 'note', points: [p], text: placing.text.trim() }); placing.onPlaced(); }
        else if (placing.tool === 'ruler' && !pending) setPending(p);
        else if (placing.tool === 'ruler' && pending) { placing.add({ type: 'ruler', points: [pending, p], mm: measure(pending, p) }); setPending(null); }
    };
    return { pending, place };
}

const fetchFile = (id: number) => fetch(route('documents.show', id), { credentials: 'same-origin' }).then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.arrayBuffer();
});

function DicomPane({ id, notes, placing }: { id: number; notes: ScanAnnotation[]; placing: Placing }) {
    const [image, setImage] = useState<DicomImage | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [win, setWin] = useState({ center: 0, width: 1, invert: false });
    const [zoom, setZoom] = useState(1);
    const canvas = useRef<HTMLCanvasElement>(null);
    const { pending, place } = usePlacer(placing, (a, b) => lengthMm(a, b, image?.spacing ?? null));
    useEffect(() => {
        let live = true;
        fetchFile(id).then(readDicom).then((img) => {
            if (!live) return;
            setImage(img);
            setWin({ center: img.center, width: img.width, invert: false });
        }).catch((e) => live && setError(e instanceof DicomRefusal ? e.message : 'فایل باز نشد.'));
        return () => { live = false; };
    }, [id]);
    useEffect(() => {
        if (!image || !canvas.current) return;
        canvas.current.getContext('2d')?.putImageData(paint(image, win.center, win.width, win.invert), 0, 0);
    }, [image, win]);
    if (error) return <p className="p-6 text-center text-white/80">{error}</p>;
    if (!image) return <p className="p-6 text-center text-white/60">در حال باز کردن…</p>;
    const toPixel = (e: ReactPointerEvent<SVGSVGElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        return [Math.round(((e.clientX - r.left) / r.width) * image.columns), Math.round(((e.clientY - r.top) / r.height) * image.rows)];
    };
    const stroke = Math.max(image.columns, image.rows) / 400;
    return (
        <div className="flex h-full flex-col">
            {!image.rgb && (
                <div className="flex flex-wrap items-center gap-3 px-3 pb-2 text-[12px] text-white/80">
                    <label className="flex items-center gap-1">سطح<input type="range" min={image.min} max={image.max} value={win.center} onChange={(e) => setWin((w) => ({ ...w, center: Number(e.target.value) }))} /></label>
                    <label className="flex items-center gap-1">پهنا<input type="range" min={1} max={Math.max(image.max - image.min, 2)} value={win.width} onChange={(e) => setWin((w) => ({ ...w, width: Number(e.target.value) }))} /></label>
                    <button type="button" className={BTN} aria-pressed={win.invert} onClick={() => setWin((w) => ({ ...w, invert: !w.invert }))}><Invert size={16} />معکوس</button>
                    <button type="button" className={BTN} onClick={() => setWin({ center: image.center, width: image.width, invert: false })}>پیش‌فرض</button>
                    <button type="button" className={BTN} aria-label="بزرگ‌نمایی" onClick={() => setZoom((z) => Math.min(z * 1.5, 6))}><ZoomIn size={16} /></button>
                    <button type="button" className={BTN} aria-label="کوچک‌نمایی" onClick={() => setZoom((z) => Math.max(z / 1.5, 1))}><ZoomOut size={16} /></button>
                    {!image.spacing && <span>فاصلهٔ پیکسل در فایل نیست؛ خط‌کش میلی‌متر نشان نمی‌دهد.</span>}
                </div>
            )}
            <div className="min-h-0 flex-1 overflow-auto">
                <div className="relative mx-auto" style={{ width: `${zoom * 100}%`, maxWidth: zoom === 1 ? `min(100%, calc((100vh - 12rem) * ${image.columns / image.rows}))` : undefined }}>
                    <canvas ref={canvas} width={image.columns} height={image.rows} className="block h-auto w-full" />
                    <svg viewBox={`0 0 ${image.columns} ${image.rows}`} className={`absolute inset-0 h-full w-full ${placing.tool === 'look' ? '' : 'cursor-crosshair'}`} onPointerUp={(e) => placing.tool !== 'look' && place(toPixel(e))}>
                        {notes.map((n, i) => <Mark key={i} n={n} i={i} stroke={stroke} />)}
                        {pending && <circle cx={pending[0]} cy={pending[1]} r={stroke * 3} fill="#f59e0b" />}
                    </svg>
                </div>
            </div>
        </div>
    );
}

/** A ruler or a note drawn over a radiograph, numbered as in the list below it. */
function Mark({ n, i, stroke }: { n: ScanAnnotation; i: number; stroke: number }) {
    const [a, b] = n.points;
    const at = b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : a;
    return (
        <g>
            {b && <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#f59e0b" strokeWidth={stroke} />}
            <circle cx={at[0]} cy={at[1]} r={stroke * 6} fill="#f59e0b" />
            <text x={at[0]} y={at[1]} fontSize={stroke * 8} textAnchor="middle" dominantBaseline="central" fill="#0b1220">{faNum(i + 1)}</text>
        </g>
    );
}

function StlPane({ id, notes, placing }: { id: number; notes: ScanAnnotation[]; placing: Placing }) {
    const host = useRef<HTMLDivElement>(null);
    const [error, setError] = useState<string | null>(null);
    const [ready, setReady] = useState(false);
    // What the scene keeps between renders: the mesh to aim at and the group of marks.
    const scene = useRef<StlScene | null>(null);
    const placingRef = useRef(placing);
    placingRef.current = placing;
    const units = (a: number[], b: number[]) => Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], (b[2] ?? 0) - (a[2] ?? 0)) * 10) / 10;
    const { pending, place } = usePlacer(placing, units);
    const placeRef = useRef(place);
    placeRef.current = place;
    useEffect(() => {
        let live = true;
        let stop = () => {};
        Promise.all([fetchFile(id), loadThree()]).then(([bytes, three]) => {
            if (!live || !host.current) return;
            const s = buildScene(three, host.current, bytes, (p) => placingRef.current.tool !== 'look' && placeRef.current(p));
            scene.current = s;
            stop = s.dispose;
            setReady(true);
        }).catch(() => live && setError('مدل باز نشد.'));
        return () => { live = false; stop(); };
    }, [id]);
    useEffect(() => { if (ready) scene.current?.mark(notes, pending); }, [ready, notes, pending]);
    return (
        <div ref={host} className={`absolute inset-0 ${placing.tool === 'look' ? '' : 'cursor-crosshair'}`}>
            {error ? <p className="p-6 text-center text-white/80">{error}</p> : !ready && <p className="p-6 text-center text-white/60">در حال باز کردن…</p>}
        </div>
    );
}

type Three = Awaited<ReturnType<typeof loadThree>>;
interface StlScene { mark: (notes: ScanAnnotation[], pending: number[] | null) => void; dispose: () => void }

async function loadThree() {
    const [THREE, { STLLoader }, { OrbitControls }] = await Promise.all([
        import('three'),
        import('three/examples/jsm/loaders/STLLoader.js'),
        import('three/examples/jsm/controls/OrbitControls.js'),
    ]);
    return { THREE, STLLoader, OrbitControls };
}

/**
 * The model in a lit scene, centred and framed; a click that did not turn the model (moved under
 * 5 pixels) is a point on the model for the ruler or a note.
 */
function buildScene({ THREE, STLLoader, OrbitControls }: Three, host: HTMLDivElement, bytes: ArrayBuffer, onPoint: (p: number[]) => void): StlScene {
    const geometry = new STLLoader().parse(bytes);
    geometry.computeVertexNormals();
    geometry.center();
    geometry.computeBoundingSphere();
    const radius = geometry.boundingSphere?.radius || 1;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x0b1220);
    host.appendChild(renderer.domElement);
    const camera = new THREE.PerspectiveCamera(40, 1, radius / 100, radius * 20);
    camera.position.set(0, 0, radius * 2.6);
    const world = new THREE.Scene();
    world.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.2));
    const light = new THREE.DirectionalLight(0xffffff, 1.4);
    camera.add(light);
    world.add(camera);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xe8dccb, roughness: 0.6, metalness: 0.05 }));
    world.add(mesh);
    const marks = new THREE.Group();
    world.add(marks);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    const resize = () => {
        const { clientWidth: w, clientHeight: h } = host;
        renderer.setSize(w, h, false);
        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        camera.aspect = w / Math.max(h, 1);
        camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    let frame = 0;
    const loop = () => { controls.update(); renderer.render(world, camera); frame = requestAnimationFrame(loop); };
    loop();
    const ray = new THREE.Raycaster();
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e: PointerEvent) => {
        if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
        const r = renderer.domElement.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
        const hit = ray.intersectObject(mesh)[0];
        if (hit) onPoint([hit.point.x, hit.point.y, hit.point.z].map((v) => Math.round(v * 100) / 100));
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    const dot = new THREE.SphereGeometry(radius / 80, 12, 8);
    const amber = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    const line = new THREE.LineBasicMaterial({ color: 0xf59e0b });
    const at = (p: number[]) => new THREE.Vector3(p[0], p[1], p[2] ?? 0);
    return {
        mark(notes, pending) {
            marks.clear();
            for (const n of notes) {
                for (const p of n.points) marks.add(Object.assign(new THREE.Mesh(dot, amber), { position: at(p) }));
                if (n.points.length === 2) marks.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(n.points.map(at)), line));
            }
            if (pending) marks.add(Object.assign(new THREE.Mesh(dot, amber), { position: at(pending) }));
        },
        dispose() {
            cancelAnimationFrame(frame);
            observer.disconnect();
            controls.dispose();
            renderer.domElement.removeEventListener('pointerdown', onDown);
            renderer.domElement.removeEventListener('pointerup', onUp);
            geometry.dispose();
            renderer.dispose();
            renderer.domElement.remove();
        },
    };
}
