/**
 * The two views of a patient's odontogram (decisions/0322, owner's ask 2026-11-12): «معمولی» (teeth and
 * restorations) and «پریو» (the periodontal chart). A treatment and a letter template each name the view
 * they open on; «معمولی» unless they say otherwise. Server twin: domain/services/definition.ts CHART_VIEWS.
 * Its own module so the settings pages can name a view without pulling in the chart's build file.
 */

/** Which view of the chart shows first. */
export type ChartView = 'normal' | 'perio';

/** The views as the clinic names them, in the order they are offered. */
export const CHART_VIEW_LABELS: Record<ChartView, string> = { normal: 'معمولی', perio: 'پریو' };
