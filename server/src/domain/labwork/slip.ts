/**
 * The printed page of a lab job (decisions/0203) and of its doctor's order (decisions/0291): what to make,
 * for which teeth, the shade and the due day, in the clinic's print layout (letterhead, paper, footer,
 * clinic/printPage.ts, decisions/0282) like a letter. A signed order adds its lines in words and the signing
 * doctor's name and stamp; an order not yet signed carries a «پیش‌نویس» mark, so it is never taken for the
 * order. Its QR code holds the job's address in this clinic, so whoever opens the box on return scans it and
 * lands on the job to record «رسید» (owner 2026-11-01).
 * Plain HTML, every value escaped, the QR, the arch and the images inline: nothing loads from elsewhere, so a
 * stored copy prints the same years later. Never: put a script or an outside address in the page.
 */
import qrcode from 'qrcode-generator';
import { jalaliLabel, localDate } from '../../lib/time.js';
import type { PrintFrame } from '../clinic/appearance.js';
import { esc, frameCss, frameFooter, frameHeader } from '../clinic/printPage.js';
import { markTeeth } from '../clinical/chartMarks.js';
import { archSvg } from '../letters/render.js';
import type { LabJobView } from './jobs.js';

/** The QR of a text as an inline SVG. */
function qrSvg(text: string): string {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
}

/** The doctor's order as the page prints it; absent for a job recorded by hand. */
export interface PrintedOrder {
    /** The order's fields in words, [label, value], in the form's order; empty fields left out. */
    lines: Array<[string, string]>;
    /** Teeth the order names, drawn on the arch with the job's own. */
    teeth: number[];
    /** The signing doctor and when; null while the order waits for the doctor. */
    signed: { doctor: string; at: string } | null;
}

/**
 * The page. Inputs: the job, its order (none for a job recorded by hand), the print frame (with the signing
 * doctor's stamp when signed), the job's address for the QR and the patient's chart picture (toothChart.ts; null
 * when there is none yet). The teeth are framed on the chart (decisions/0326), or drawn on the arch without one. Pure.
 */
export function renderSlip(j: LabJobView, order: PrintedOrder | null, frame: PrintFrame, jobUrl: string, chart: string | null): string {
    const rows: Array<[string, string]> = [
        ['بیمار', j.patient.name],
        ['کار', j.title],
        ['دندان‌ها', j.teeth.length ? j.teeth.map((t) => t.toLocaleString('fa-IR')).join('، ') : '—'],
        ['رنگ', j.shade ?? '—'],
        ['پزشک', order?.signed?.doctor ?? j.clinician ?? '—'],
        ['تاریخ تحویل از لابراتوار', j.due_on ? jalaliLabel(j.due_on) : '—'],
    ];
    if (j.remake_of) rows.push(['بازسازی کار شمارهٔ', `${j.remake_of.toLocaleString('fa-IR')}${j.remake_reason ? ` — ${j.remake_reason}` : ''}`]);
    const teeth = [...new Set([...j.teeth, ...(order?.teeth ?? [])])].sort((a, b) => a - b);
    const day = jalaliLabel(order?.signed ? localDate(new Date(order.signed.at)) : localDate());
    const side = `<p>شمارهٔ سفارش: ${esc(j.id.toLocaleString('fa-IR'))}</p>${frame.layout.show_date ? `<p>تاریخ: ${esc(day)}</p>` : ''}`;
    const stamp = order?.signed && frame.stamp ? `<img class="stamp" src="${frame.stamp}" alt="">` : '';
    const lines = order?.lines.length ? `<section class="order"><h3>دستور پزشک</h3><table>${order.lines.map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table></section>` : '';
    return `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>سفارش لابراتوار ${esc(j.id.toLocaleString('fa-IR'))}</title>
<style>
body{font-family:Vazirmatn,Tahoma,"DejaVu Sans",sans-serif;color:#1f2933;margin:0;padding:24px;line-height:1.9;background:#fff}
h2{font-size:1.15em;margin:0 0 10px}h3{font-size:1em;margin:0 0 6px;color:var(--accent)}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.qr{width:120px;height:120px;flex:none}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}
table{border-collapse:collapse;width:100%}td{padding:4px 0;border-bottom:1px solid #f1f5f9;vertical-align:top}td:first-child{color:#52606d;width:42%}
.arch{width:100%;max-width:360px;display:block}.chart>svg{display:block;width:100%;max-width:360px;height:auto}
.order{border:1px solid #e4e7eb;border-radius:8px;padding:10px 12px;margin-top:14px;break-inside:avoid}
.note{border:1px solid #e4e7eb;border-radius:8px;padding:10px 12px;margin-top:14px;white-space:pre-line}
.draft{border:2px dashed #b45309;color:#b45309;padding:6px 12px;border-radius:8px;margin-bottom:14px;font-weight:600}
.sign{margin-top:32px;display:flex;justify-content:flex-end;break-inside:avoid}.sign>div{min-width:220px;text-align:center;border-top:1px solid #9aa5b1;padding-top:6px}
.hint{color:#7b8794;font-size:.86em;margin-top:16px}
@media (max-width:560px){body{padding:12px}.cols{grid-template-columns:1fr}}
${frameCss(frame)}
</style></head>
<body><main>
${frameHeader(frame, side)}
${order && !order.signed ? '<div class="draft">پیش‌نویس؛ هنوز پزشک امضا نکرده است</div>' : ''}
<div class="top"><h2>سفارش لابراتوار برای ${esc(j.lab.name)}</h2><div class="qr">${qrSvg(jobUrl)}</div></div>
<div class="cols"><table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table>${teeth.length ? (chart ? `<div class="chart">${markTeeth(chart, teeth)}</div>` : archSvg(teeth)) : ''}</div>
${lines}
${j.note ? `<div class="note">${esc(j.note)}</div>` : ''}
${order?.signed ? `<div class="sign"><div>${stamp}${esc(order.signed.doctor)}<br><small>امضا و مهر</small></div></div>` : ''}
<p class="hint">کد QR فقط در همین مطب باز می‌شود؛ هنگام رسیدن کار آن را اسکن کنید.</p>
${frameFooter(frame)}
</main></body></html>
`;
}
