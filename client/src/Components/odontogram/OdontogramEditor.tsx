/**
 * The patient's odontogram, drawn and edited by Ortho Clinic's copy of React Advanced Odontogram
 * (vendor/odontogram, MIT; decisions/0322): «معمولی» (teeth, caries, restorations, endo, prostheses,
 * orthodontics) and «پریو» (probing, bleeding, recession, furcation) are two views of one chart.
 *
 * Rules it guarantees:
 * - one engine user at a time: the library's engine is a single module-level instance, so the editor waits for
 *   it (`claimEngine`) and the page's tooth pickers show the picture it shares (`sharePicture`, ChartPicture);
 * - the chart is loaded from `initial` once the engine has drawn its grid, and handed back only through
 *   `onSave`, with its pictures, so the server keeps what the doctor saw;
 * - everything the library draws stays inside `.odon-scope` (its stylesheet is scoped, Ortho patch 6).
 * Never: write to the server itself, or touch <html>'s classes (the clinic's night mode is the page's).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    buildOdontogramSvg,
    buildPerioSvg,
    cancelDualStateConfirm,
    acceptDualStateConfirm,
    DualStateConfirm,
    getStatusChart,
    importStatus,
    OdontogramChartSurface,
    OdontogramProvider,
    onStateChange,
    PerioChart,
    PerioSidebar,
    ToothControlsSurface,
    useOdontogramUi,
    whenOdontogramReady,
    type OdontogramPayload,
} from '@ortho-clinic/odontogram';
import { CHART_VIEW_LABELS, type ChartView } from '@/lib/chartView';
import './odontogram.css';
import { claimEngine, keepPicture, sharePicture } from './engine';
import { slimPicture } from './picture';

/** What a save hands back: the chart and its two pictures (sanitised again by the server); a picture is null when
 * that view was never drawn, and then the pickers draw it from the chart. */
export interface SavedChart { payload: OdontogramPayload; picture: string | null; perioPicture: string | null }

const isNight = () => document.documentElement.dataset.theme === 'dark';

/**
 * Inputs: the patient, `initial` chart (null for a patient without one), the first `view`, `readOnly`, and
 * `onSave` (leave out to hide «ذخیره»). Side effects: holds the library's engine while shown and shares the
 * chart's picture with the page's pickers.
 */
export default function OdontogramEditor({ patientId, keepStamp = null, initial, view, readOnly = false, saving = false, onSave }: {
    patientId: number;
    /** The chart's stamp when the server has no picture of it: the editor hands its first drawing over (decisions/0326). */
    keepStamp?: string | null;
    initial: OdontogramPayload | null;
    view: ChartView;
    readOnly?: boolean;
    saving?: boolean;
    onSave?: (chart: SavedChart) => void;
}) {
    const dark = useMemo(isNight, []);
    const held = useEngine();
    if (!held) return <div className="skeleton h-[420px] rounded-xl" />;
    return (
        <div className="odon-scope odon-clinic" dir="rtl">
            <OdontogramProvider
                language="fa"
                numberingSystem="FDI"
                darkMode={dark}
                readOnly={readOnly}
                enableNotes={false}
                enableIcdas={false}
                pulpDetailLevel="simple"
                wearDetailLevel="simple"
                discolorationDetailLevel="simple"
                toothInfo={false}
            >
                <EditorBody patientId={patientId} keepStamp={keepStamp} initial={initial} view={view} readOnly={readOnly} saving={saving} onSave={onSave} />
            </OdontogramProvider>
        </div>
    );
}

/** True once this editor holds the engine; it lets go when the editor goes. */
function useEngine(): boolean {
    const [held, setHeld] = useState(false);
    useEffect(() => {
        let release: (() => void) | null = null;
        let gone = false;
        void claimEngine().then((r) => { if (gone) r(); else { release = r; setHeld(true); } });
        return () => { gone = true; release?.(); };
    }, []);
    return held;
}

/** The picture of the «معمولی» view, which exists only while that view is drawn (the export reads its layout). */
function normalPicture(): string | null {
    const xml = buildOdontogramSvg()?.xml;
    return xml ? slimPicture(xml) : null;
}

function EditorBody({ patientId, keepStamp, initial, view, readOnly, saving, onSave }: { patientId: number; keepStamp: string | null; initial: OdontogramPayload | null; view: ChartView; readOnly: boolean; saving: boolean; onSave?: (chart: SavedChart) => void }) {
    const ui = useOdontogramUi();
    const [loaded, setLoaded] = useState(false);
    const [dirty, setDirty] = useState(false);
    const quiet = useRef(true);
    /** The last picture of the «معمولی» view, for a save made from «پریو». */
    const lastNormal = useRef<string | null>(null);
    const keepNormal = () => {
        const pic = normalPicture();
        if (pic) { lastNormal.current = pic; sharePicture(patientId, pic); }
        return pic;
    };
    const showView = (v: ChartView) => {
        if (v === 'perio' && !ui.isPerioView) keepNormal();
        ui.setActiveView(v === 'perio' ? 'dentalChart' : 'odontogram');
    };

    useEffect(() => {
        let gone = false;
        void whenOdontogramReady().then(() => {
            if (gone) return;
            if (initial) importStatus(initial);
            quiet.current = false;
            setLoaded(true);
            if (view === 'normal') requestAnimationFrame(() => {
                if (gone) return;
                const pic = keepNormal();
                if (pic && keepStamp) void keepPicture(patientId, 'normal', keepStamp, pic);
            });
        });
        const off = onStateChange(() => { if (!quiet.current) setDirty(true); });
        return () => { gone = true; off(); };
        // The chart is loaded once per mount; a new chart from the server remounts the editor (its `key`).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => { ui.setActiveView(view === 'perio' ? 'dentalChart' : 'odontogram'); }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

    const save = async () => {
        if (!onSave) return;
        const picture = ui.isPerioView ? lastNormal.current : keepNormal();
        const perio = (await buildPerioSvg())?.xml;
        const perioPicture = perio ? slimPicture(perio) : null;
        onSave({ payload: getStatusChart(), picture, perioPicture });
        setDirty(false);
    };

    return (
        <div className={loaded ? '' : 'odon-loading'}>
            <div className="odon-clinic-bar">
                <div className="odon-clinic-views" role="tablist" aria-label="نمای چارت">
                    {(['normal', 'perio'] as const).map((v) => {
                        const on = (v === 'perio') === ui.isPerioView;
                        return <button key={v} type="button" role="tab" aria-selected={on} className={on ? 'is-on' : ''} onClick={() => showView(v)}>{CHART_VIEW_LABELS[v]}</button>;
                    })}
                </div>
                {onSave && !readOnly && <button type="button" className="btn-primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? 'در حال ذخیره…' : 'ذخیرهٔ چارت'}</button>}
            </div>
            <main className="layout">
                {!ui.isPerioView && <div className="chart-column"><OdontogramChartSurface /></div>}
                {ui.isPerioView && <div className="dental-chart-column" dir="ltr"><PerioChart inline /></div>}
                {!readOnly && <aside className="panel">{ui.isPerioView ? <PerioSidebar /> : <ToothControlsSurface />}</aside>}
            </main>
            <DualStateConfirm open={ui.confirmOpen} t={ui.t} onAccept={acceptDualStateConfirm} onCancel={cancelDualStateConfirm} />
        </div>
    );
}
