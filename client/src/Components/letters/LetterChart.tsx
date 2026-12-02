/**
 * The patient's odontogram as a letter shows it (decisions/0322): the picture the server gives with the letter,
 * cleaned by lib/svg.ts and, on «معمولی», with the requested teeth framed (domain/clinical/chartMarks.ts).
 * Never: show a picture from anywhere but the letter itself; it is the one the recipient sees.
 */
import type { ChartView } from '@/lib/chartView';

/** A letter's chart: its view and its picture (LetterView `chart` on the server). */
export interface LetterChartData { view: ChartView; picture: string }

/** Inputs: the chart and a name for screen readers. No side effects. */
export default function LetterChart({ chart, label }: { chart: LetterChartData; label: string }) {
    return <div role="img" aria-label={label} dir="ltr" className="w-full overflow-x-auto [&>svg]:block [&>svg]:h-auto [&>svg]:w-full [&>svg]:min-w-[30rem]" dangerouslySetInnerHTML={{ __html: chart.picture }} />;
}

/**
 * The picture of the letter's chart in the browser, for sending (decisions/0322): the patient's chart in the
 * letter's view, from the chart's own build file. Null when it cannot be had; the server then keeps its own.
 */
export async function letterPicture(patientId: number, view: ChartView): Promise<string | null> {
    try {
        const { patientPicture } = await import('@/Components/odontogram/engine');
        return (await patientPicture(patientId, view)) || null;
    } catch {
        return null;
    }
}
