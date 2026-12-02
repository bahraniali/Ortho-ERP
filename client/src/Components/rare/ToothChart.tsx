/**
 * «چارت دندان» on the patient's file (decisions/0322; before it 0118): the odontogram, opened on the view of the
 * patient's treatment («معمولی» or «پریو»), with each tooth's history below. A save is a new version of the
 * chart (the server never changes an old one); signed sessions' fillings, root canals and the like appear on it by
 * themselves.
 * Never: save anything but through «ذخیرهٔ چارت»; a reader without `clinical.draft` sees the chart read-only.
 */
import { router } from '@inertiajs/react';
import { lazy, Suspense, useState } from 'react';
import type { OdontogramPayload } from '@ortho-clinic/odontogram';
import type { SavedChart } from '@/Components/odontogram/OdontogramEditor';
import type { ChartView } from '@/lib/chartView';
import { Card, EmptyState } from '@/Components/ui';
import { faDate } from '@/lib/format';

const OdontogramEditor = lazy(() => import('@/Components/odontogram/OdontogramEditor'));

export interface ToothEvent { tooth: number; state: string; surfaces: string | null; note: string | null; at: string; by: string | null; source: 'chart' | 'session' }

/** The page's `tooth_chart` prop (server: domain/clinical/toothChart.ts `toothChart` and the controller). */
export interface ToothChartData {
    payload: OdontogramPayload;
    picture: string | null;
    /** The chart's fingerprint, sent back with a picture drawn here (decisions/0326). */
    stamp: string;
    perioPicture: string | null;
    savedAt: string | null;
    savedBy: string | null;
    view: ChartView;
    teeth: Record<string, string>;
    history: ToothEvent[];
    states: Record<string, string>;
    surfaces: Record<string, string>;
}

/** Room kept while the chart's code arrives, so the page does not jump. */
const ChartRoom = () => <div className="skeleton h-[420px] rounded-xl" />;

export default function ToothChart({ patientId, chart, canRecord }: { patientId: number; chart: ToothChartData; canRecord: boolean }) {
    const [saving, setSaving] = useState(false);
    const save = (c: SavedChart) =>
        router.post(route('patients.teeth', patientId), { payload: c.payload, picture: c.picture, perio_picture: c.perioPicture } as never, {
            preserveScroll: true,
            onStart: () => setSaving(true),
            onFinish: () => setSaving(false),
        });
    const saved = chart.savedAt ? `آخرین ذخیره ${faDate(chart.savedAt)}${chart.savedBy ? ` · ${chart.savedBy}` : ''}` : undefined;
    return (
        <Card title="چارت دندان" actions={saved && <span className="text-[12px] text-faint">{saved}</span>}>
            <Suspense fallback={<ChartRoom />}>
                {/* A new save from the server is a new chart: the editor starts again from it. */}
                <OdontogramEditor key={chart.savedAt ?? 'none'} patientId={patientId} keepStamp={chart.picture ? null : chart.stamp} initial={chart.payload} view={chart.view} readOnly={!canRecord} saving={saving} onSave={canRecord ? save : undefined} />
            </Suspense>
            <History chart={chart} />
        </Card>
    );
}

/** The findings and signed work of every tooth, newest first (the old chart's list, decisions/0118). */
function History({ chart }: { chart: ToothChartData }) {
    return (
        <div className="mt-4">
            <p className="mb-2 text-[12px] text-muted">سابقهٔ جلسه‌های امضاشده و یافته‌های پیشین</p>
            {!chart.history.length ? <EmptyState title="چیزی ثبت نشده است" /> : (
                <ul className="divide-y divide-line text-[13px]">
                    {chart.history.slice(0, 30).map((e, k) => (
                        <li key={k} className="flex flex-wrap items-baseline gap-x-2 py-2">
                            <span className="tabular-nums font-medium">{e.tooth}</span>
                            <span>{chart.states[e.state] ?? e.state}{e.surfaces ? ` (${e.surfaces})` : ''}</span>
                            {e.note && <span className="text-muted">— {e.note}</span>}
                            <span className="ms-auto text-[12px] text-faint">{e.source === 'session' ? 'جلسهٔ امضاشده · ' : ''}{e.by ?? ''} · {faDate(e.at)}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
