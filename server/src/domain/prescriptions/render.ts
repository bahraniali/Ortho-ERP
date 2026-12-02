/**
 * The printed page of a prescription (decisions/0334), in the clinic's print layout (clinic/printPage.ts, decisions/0282):
 * the patient, the day, the numbered lines (drug, dose, amount), the doctor's note and the doctor's signature with the
 * stamp when the clinic prints stamps. Plain HTML, every value escaped, served in a sandbox like every issued page.
 * Never: include a script or anything loaded from elsewhere.
 */
import type { PrintFrame } from '../clinic/appearance.js';
import { esc, frameCss, frameFooter, frameHeader } from '../clinic/printPage.js';

/** One line of a prescription as it prints. */
export interface PrescriptionLine { name: string; dose: string | null; amount: string | null }

/** What the page shows: the patient (and age when known), the day in words, the lines, the note and the doctor. */
export interface PrintedPrescription {
    number: number;
    day: string;
    patient: { name: string; age: number | null };
    lines: PrescriptionLine[];
    note: string | null;
    doctor: { name: string; title: string | null };
}

const fa = (n: number) => n.toLocaleString('fa-IR');

/** The prescription's page in the clinic's frame. */
export function renderPrescription(p: PrintedPrescription, frame: PrintFrame): string {
    const side = [frame.layout.show_number ? `<p>شمارهٔ نسخه: ${esc(fa(p.number))}</p>` : '', frame.layout.show_date ? `<p>تاریخ: ${esc(p.day)}</p>` : ''].join('');
    const lines = p.lines.map((l) => `<li><b>${esc(l.name)}</b>${l.amount ? ` <span class="amount">(${esc(l.amount)})</span>` : ''}${l.dose ? `<div class="dose">${esc(l.dose)}</div>` : ''}</li>`).join('');
    const stamp = frame.stamp ? `<img class="stamp" src="${frame.stamp}" alt="">` : '';
    return `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>نسخهٔ ${esc(p.patient.name)}</title>
<style>
body{font-family:Vazirmatn,Tahoma,"DejaVu Sans",sans-serif;color:#1f2933;margin:0;padding:32px;line-height:2;background:#fff}
.meta{display:flex;flex-wrap:wrap;gap:4px 24px;color:#52606d;margin-bottom:12px}.meta b{color:#1f2933}
.rx{font-size:1.6em;font-weight:700;color:var(--accent);margin:4px 0}
ol{margin:0;padding-inline-start:24px}li{margin-bottom:10px;break-inside:avoid}.amount{color:#52606d}.dose{color:#3e4c59}
.note{margin-top:16px;padding:10px 12px;border:1px solid #e4e7eb;border-radius:8px;white-space:pre-line}
.sign{margin-top:40px;display:flex;justify-content:flex-end;break-inside:avoid}.sign>div{min-width:220px;text-align:center;border-top:1px solid #9aa5b1;padding-top:6px}
@media (max-width:560px){body{padding:16px}}
${frameCss(frame)}
</style></head>
<body><main>
${frameHeader(frame, side)}
<div class="meta"><span>بیمار: <b>${esc(p.patient.name)}</b></span>${p.patient.age !== null ? `<span>سن: <b>${esc(fa(p.patient.age))} سال</b></span>` : ''}</div>
<p class="rx" aria-label="نسخه">Rx</p>
<ol>${lines}</ol>
${p.note ? `<div class="note">${esc(p.note)}</div>` : ''}
<div class="sign"><div>${stamp}${esc(p.doctor.name)}${p.doctor.title ? `<br><small>${esc(p.doctor.title)}</small>` : ''}<br><small>امضا و مهر</small></div></div>
${frameFooter(frame, 'نسخهٔ دارو')}
</main></body></html>
`;
}
