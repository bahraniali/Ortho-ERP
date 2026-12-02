/**
 * Who uses the odontogram's engine right now, and pictures drawn with it off screen (decisions/0322).
 *
 * Why: the library's engine is one instance per page (module state, element ids like #toothGrid), so the patient's
 * editor and the pictures of the tooth pickers take turns. A picture is drawn by mounting the chart off screen,
 * loading the chart into it, exporting the SVG and unmounting again; pictures are kept per chart for the page's life.
 * Rules it guarantees:
 * - at most one mounted chart at a time: every user waits for `claimEngine` and releases it when done;
 * - the same chart is drawn once; a later ask gets the kept picture;
 * - the patient's editor shares its own picture (`sharePicture`), so a page with the editor never waits for it;
 * - a patient's picture is asked of the server once per visited page: a visit forgets them, because a signed
 *   session on another page may have changed the chart.
 * Never: draw while another holder has the engine, or keep a picture of one patient under another's key.
 */
import { router } from '@inertiajs/react';
import { createRoot } from 'react-dom/client';
import { buildOdontogramSvg, buildPerioSvg, importStatus, OdontogramChartSurface, OdontogramProvider, whenOdontogramReady, type OdontogramPayload } from '@ortho-clinic/odontogram';
import './odontogram.css';
import { getJson, postJson } from '@/lib/http';
import type { ChartView } from '@/lib/chartView';
import { slimPicture } from './picture';

let busy: Promise<void> = Promise.resolve();

/**
 * Wait for the engine and hold it. Result: the release function; call it exactly once (unmount, or after a picture).
 */
export function claimEngine(): Promise<() => void> {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const turn = busy.then(() => release);
    busy = busy.then(() => held);
    return turn;
}

const pictures = new Map<string, Promise<string>>();
const shared = new Map<string, string>();
const listeners = new Set<() => void>();

router.on('navigate', () => { shared.clear(); loads.clear(); });

/** The patient's editor hands over its picture (after it loaded the chart and after each save). */
export function sharePicture(patientId: number, svg: string): void {
    shared.set(`patient:${patientId}`, svg);
    listeners.forEach((l) => l());
}

/** The picture the patient's editor shared on this page, if any. */
export const sharedPicture = (patientId: number): string | undefined => shared.get(`patient:${patientId}`);

/** Calls back when an editor shares a new picture; returns the unsubscribe. */
export function onSharedPicture(cb: () => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** The picture of the shown chart in a view, cleaned (picture.ts); empty when the engine has nothing to export. */
async function exportView(view: ChartView): Promise<string> {
    const xml = view === 'perio' ? (await buildPerioSvg())?.xml : buildOdontogramSvg()?.xml;
    return xml ? slimPicture(xml) : '';
}

/** Mount the chart off screen, load this chart (none: the blank chart), export the view. Holds the engine for the time it takes. */
async function draw(payload: OdontogramPayload | null, view: ChartView): Promise<string> {
    const release = await claimEngine();
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    // Off screen but not `visibility:hidden`: the export leaves out whatever is hidden (pruneHiddenClone).
    host.style.cssText = 'position:absolute;left:-20000px;top:0;width:760px;pointer-events:none';
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
        root.render(
            <div className="odon-scope odon-clinic odon-render" dir="rtl">
                <OdontogramProvider language="fa" numberingSystem="FDI" readOnly toothInfo={false}>
                    <main className="layout"><div className="chart-column"><OdontogramChartSurface /></div></main>
                </OdontogramProvider>
            </div>,
        );
        await whenOdontogramReady();
        if (payload) importStatus(payload);
        await nextFrame();
        return await exportView(view);
    } finally {
        root.unmount();
        host.remove();
        release();
    }
}

/** The picture of a chart (null: the blank chart) in a view, drawn once per page and kept. */
export function pictureOf(payload: OdontogramPayload | null, view: ChartView = 'normal'): Promise<string> {
    const key = `${view}:${JSON.stringify(payload)}`;
    let p = pictures.get(key);
    if (!p) {
        p = draw(payload, view).catch((e) => { pictures.delete(key); throw e; });
        pictures.set(key, p);
    }
    return p;
}

/** What the server answers for a patient's chart (`patients.teeth.show`). */
interface PatientChart { payload: OdontogramPayload; picture: string | null; perioPicture: string | null; stamp: string }

/**
 * Hand the server a picture drawn here of the patient's current chart (decisions/0326), so letters and lab slips
 * print it. Result: whether it was kept; false when refused (no `clinical.draft`, or the chart changed since).
 */
export function keepPicture(patientId: number, view: ChartView, stamp: string, picture: string): Promise<boolean> {
    if (!picture) return Promise.resolve(false);
    return postJson<{ kept: boolean }>(route('patients.teeth.picture', patientId), { view, stamp, picture }).then((r) => r.kept, () => false);
}

/** The patient's picture in a view, and whether this page drew it and the server kept it just now. */
async function loadPatientPicture(patientId: number, view: ChartView): Promise<{ picture: string; kept: boolean }> {
    const c = await getJson<PatientChart>(route('patients.teeth.show', patientId));
    const own = view === 'perio' ? c.perioPicture : c.picture;
    if (own) return { picture: own, kept: false };
    const picture = await pictureOf(c.payload, view);
    return { picture, kept: await keepPicture(patientId, view, c.stamp, picture) };
}

const loads = new Map<string, Promise<{ picture: string; kept: boolean }>>();

/** The load of a patient's picture in a view, once per visited page. */
function patientLoad(patientId: number, view: ChartView) {
    const key = `${view}:${patientId}`;
    let p = loads.get(key);
    if (!p) {
        p = loadPatientPicture(patientId, view).catch((e) => { loads.delete(key); throw e; });
        loads.set(key, p);
    }
    return p;
}

/**
 * A patient's picture in a view: the one the server has (the last save's, or one a browser drew of this chart),
 * else drawn here and handed to the server. Errors: the server's (404 for another clinic's patient).
 */
export const patientPicture = (patientId: number, view: ChartView = 'normal'): Promise<string> => patientLoad(patientId, view).then((r) => r.picture);

/**
 * Make sure the server has a picture of the patient's chart in a view, drawing one here when it has none
 * (decisions/0326). Result: true when this call gave the server a picture it lacked, so the page should reload
 * what it printed without one. Never throws.
 */
export const ensurePatientPicture = (patientId: number, view: ChartView = 'normal'): Promise<boolean> => patientLoad(patientId, view).then((r) => r.kept, () => false);
