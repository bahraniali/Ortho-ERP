/**
 * Whose chart the tooth pickers draw on (decisions/0322): a page about one patient wraps its content in
 * `ChartPatient`, and every tooth picker inside shows that patient's odontogram as its picture.
 *
 * Why its own small module: the pickers' drawing lives in the `chart` build file (lib/chunks.ts); the pages
 * only need this name, so they never pull the drawing into their first download.
 * It also lets a page that prints the chart make sure the server holds its picture first (`usePrintableChart`).
 * Never: hold the chart itself; the picker fetches it (`patients.teeth.show`) when it is shown.
 */
import { router } from '@inertiajs/react';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import type { ChartView } from '@/lib/chartView';

const PatientOfChart = createContext<number | null>(null);

/** Inputs: the patient whose chart the pickers inside show. */
export function ChartPatient({ patientId, children }: { patientId: number; children: ReactNode }) {
    return <PatientOfChart.Provider value={patientId}>{children}</PatientOfChart.Provider>;
}

/** The patient of the surrounding page, or null where there is none (a public letter, the settings): a blank chart. */
export const useChartPatient = (): number | null => useContext(PatientOfChart);

/**
 * Before a page prints a patient's chart (a letter, a lab slip), make sure the server has its picture
 * (decisions/0326): the browser draws it when the server has none, and hands it over. `needed` false does nothing.
 * When this gave the server a picture it lacked, `reload` names the page props to fetch again. Never throws.
 */
export function usePrintableChart(patientId: number, view: ChartView, needed: boolean, reload: string[] = []): void {
    useEffect(() => {
        if (!needed) return;
        let gone = false;
        void import('@/Components/odontogram/engine')
            .then((m) => m.ensurePatientPicture(patientId, view))
            .then((kept) => { if (kept && !gone && reload.length) router.reload({ only: reload }); }, () => undefined);
        return () => { gone = true; };
    }, [patientId, view, needed]); // eslint-disable-line react-hooks/exhaustive-deps
}
