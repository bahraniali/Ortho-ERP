/**
 * The printable page of a letter (phase 6.1, decisions/0086): plain HTML with its own styles, no
 * script and nothing loaded from elsewhere, served in a sandbox like the generated documents
 * (decisions/0072). Every value is escaped, so a name or a sentence typed into a letter cannot become code.
 * The frame (paper, letterhead, footer) is the clinic's print layout (clinic/printPage.ts, decisions/0282).
 * The patient's chart is printed inline as the cleaned SVG the letter holds (lib/svg.ts rebuilt it, decisions/0322).
 * Never: include a link or a picture that would load from another address.
 */
import { jalaliLabel, localDate } from '../../lib/time.js';
import type { PrintFrame } from '../clinic/appearance.js';
import { esc, frameCss, frameFooter, frameHeader } from '../clinic/printPage.js';
import type { LetterView } from './letters.js';
import { requestSentence, requestTeeth, toothWords, type RequestItem } from './requests.js';

const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
const UPPER_PRIMARY = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65];
const LOWER_PRIMARY = [85, 84, 83, 82, 81, 71, 72, 73, 74, 75];

/**
 * The arch picture with the requested teeth filled, drawn inline (no file to load), as the doctor faces
 * the patient: the patient's right on the left, like the chart the letter was written on (decisions/0087).
 */
export function archSvg(marked: number[]): string {
    const primary = marked.some((t) => t > 50);
    const arch = (teeth: number[], upper: boolean, top: number) =>
        teeth
            .map((t, k) => {
                const a = Math.PI - ((k + 0.5) * Math.PI) / teeth.length;
                const x = 200 + 170 * Math.cos(a);
                const y = top + (upper ? 90 - 80 * Math.sin(a) : 10 + 80 * Math.sin(a));
                const on = marked.includes(t);
                return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="12" fill="${on ? '#ede9fe' : '#f8fafc'}" stroke="${on ? '#7c3aed' : '#94a3b8'}"/><text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" font-size="10" text-anchor="middle" fill="${on ? '#5b21b6' : '#52606d'}" font-weight="${on ? '700' : '400'}">${t}</text>`;
            })
            .join('');
    return `<svg class="arch" viewBox="0 0 400 230" role="img" aria-label="نقشهٔ دندان‌های درخواستی" direction="ltr">${arch(primary ? UPPER_PRIMARY : UPPER, true, 0)}${arch(primary ? LOWER_PRIMARY : LOWER, false, 120)}<text x="8" y="116" font-size="10" fill="#7b8794">راست بیمار</text><text x="392" y="116" font-size="10" text-anchor="end" fill="#7b8794">چپ بیمار</text></svg>`;
}

/**
 * The request block, laid out like ORTHO Lab's «دستورهای کلینیکی» page (decisions/0201): the chart beside
 * the list, each action in words and each tooth three ways (number, words, picture). The picture is the patient's
 * odontogram with the teeth framed (decisions/0322), else the drawn arch when the chart has no picture yet. The
 * clinic may leave the picture off its letters (decisions/0282); the teeth are still named in words.
 */
function requestBlock(l: PrintedLetter, pictures: boolean): string {
    const r = l.request;
    if (!r.items.length) return '';
    const list = `<div><ol>${r.sentences.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>${r.teeth.length ? `<p class="teeth">${r.teeth.map((t) => esc(t.words)).join('<br>')}</p>` : ''}</div>`;
    const chart = l.chart?.view === 'normal' ? `<div class="chart">${l.chart.picture}</div>` : '';
    const picture = !pictures || !r.teeth.length ? '' : chart || archSvg(r.teeth.map((t) => t.fdi));
    return `<section class="request"><h3>کار درخواستی</h3><div class="${picture ? 'cols' : ''}">${picture}${list}</div></section>`;
}

/** The periodontal chart of a letter whose template asks for «پریو» (decisions/0322), unless the clinic leaves pictures off. */
function perioBlock(l: PrintedLetter, pictures: boolean): string {
    return pictures && l.chart?.view === 'perio' ? `<section class="request"><h3>چارت پریو</h3><div class="chart wide">${l.chart.picture}</div></section>` : '';
}

/** The parts of a letter its printed page shows; the settings page's sample letter fills the same shape. */
export type PrintedLetter = Pick<LetterView, 'id' | 'status' | 'subject' | 'body' | 'recipient' | 'patient' | 'treatment' | 'request' | 'chart' | 'requires_ack' | 'attachments' | 'clinician' | 'purpose_label' | 'sent'>;

/**
 * The page for a letter of a clinic, in the clinic's print layout (`frame`, decisions/0282). One signature,
 * the signing doctor's, at the foot (the template's body no longer signs, decisions/0201), with the doctor's
 * stamp image when the clinic keeps one and prints it; no internal codes on paper. Drafts carry a
 * «پیش‌نویس» mark so a printed draft is never taken for the letter.
 */
export function renderLetter(l: PrintedLetter, frame: PrintFrame): string {
    const layout = frame.layout;
    const to = [l.recipient.name, l.recipient.specialty].filter(Boolean).map((s) => esc(s!)).join('، ');
    const day = jalaliLabel(l.sent ? localDate(new Date(l.sent.at)) : localDate());
    const side = [layout.show_number ? `<p>شمارهٔ نامه: ${esc(l.id.toLocaleString('fa-IR'))}</p>` : '', layout.show_date ? `<p>تاریخ: ${esc(day)}</p>` : ''].join('');
    const paragraphs = l.body.split(/\n+/).map((p) => `<p>${esc(p)}</p>`).join('');
    const stamp = frame.stamp ? `<img class="stamp" src="${frame.stamp}" alt="">` : '';
    return `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(l.subject)}</title>
<style>
body{font-family:Vazirmatn,Tahoma,"DejaVu Sans",sans-serif;color:#1f2933;margin:0;padding:32px;line-height:2;background:#fff}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:4px 16px;color:#52606d;margin-bottom:16px}.meta b{color:#1f2933}
h2{font-size:1.15em;margin:0 0 8px}h3{font-size:1em;margin:0 0 6px;color:var(--accent)}
.draft{border:2px dashed #b45309;color:#b45309;padding:6px 12px;border-radius:8px;margin-bottom:16px;font-weight:600}
.ack{border:1px solid var(--accent);border-radius:8px;padding:10px 12px;margin-top:16px}
.request{border:1px solid #e4e7eb;border-radius:8px;padding:12px 14px;margin:16px 0;break-inside:avoid}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}.request ol{margin:0;padding-inline-start:20px}.teeth{color:#52606d;font-size:.93em;margin:8px 0 0}
.arch{width:100%;max-width:380px;display:block}.chart>svg{display:block;width:100%;max-width:380px;height:auto}.chart.wide>svg{max-width:none}
.sign{margin-top:40px;display:flex;justify-content:flex-end;break-inside:avoid}.sign>div{min-width:220px;text-align:center;border-top:1px solid #9aa5b1;padding-top:6px}
@media (max-width:560px){body{padding:16px}.cols{grid-template-columns:1fr}}
${frameCss(frame)}
</style></head>
<body><main>
${frameHeader(frame, side)}
${l.status === 'draft' ? '<div class="draft">پیش‌نویس؛ هنوز ارسال نشده است</div>' : ''}
<div class="meta">${to ? `<span>به: <b>${to}</b></span>` : ''}<span>بیمار: <b>${esc(l.patient.name)}</b> (پروندهٔ ${esc(l.patient.id.toLocaleString('fa-IR'))})</span>${l.treatment ? `<span>درمان: <b>${esc(l.treatment.service)}</b></span>` : ''}</div>
<h2>${esc(l.subject)}</h2>
${paragraphs}
${requestBlock(l, layout.show_arch)}
${perioBlock(l, layout.show_arch)}
${l.requires_ack ? '<div class="ack">پیش از انجام کار، لطفاً آنچه را در این نامه خواسته شده با بیمار و مدارک پیوست تطبیق دهید و تأیید کنید.</div>' : ''}
${l.attachments.length ? `<p>مدارک پیوست:</p><ul>${l.attachments.map((a) => `<li>${esc(a.title)}</li>`).join('')}</ul>` : ''}
${l.clinician ? `<div class="sign"><div>${stamp}${esc(l.clinician.name)}<br><small>امضا و مهر</small></div></div>` : ''}
${frameFooter(frame, esc(l.purpose_label))}
</main></body></html>
`;
}

/**
 * A made-up letter for the print layout's live preview in settings (decisions/0282): every part a letter can
 * print (number, date, request with teeth, read-back box, attachments, the doctor's signature), so the clinic
 * sees each switch take effect. Marked as a sample in its subject; never stored or sent.
 */
export function sampleLetter(doctor: { id: number; name: string } | null): PrintedLetter {
    const items: RequestItem[] = [{ code: 'extraction', details: { teeth: [14, 24] } }];
    const teeth = requestTeeth(items);
    return {
        id: 128,
        status: 'sent',
        subject: 'نمونهٔ نامه: کشیدن دندان پیش از ارتودنسی',
        body: 'همکار گرامی، با سلام و احترام\nبیمار برای درمان ارتودنسی به این مطب مراجعه کرده است. لطفاً کار درخواستی زیر را انجام دهید و نتیجه را اطلاع دهید.\nبا سپاس',
        recipient: { kind: 'doctor', kind_label: 'پزشک مشخص', name: 'دکتر نمونه', specialty: 'جراح فک و صورت', mobile: null, staff_id: null, colleague: null },
        patient: { id: 1024, name: 'نام بیمار' },
        treatment: { id: 1, service: 'ارتودنسی ثابت' },
        request: { items, sentences: items.map(requestSentence), teeth: teeth.map((fdi) => ({ fdi, words: toothWords(fdi) })) },
        chart: null,
        requires_ack: true,
        attachments: [{ id: 1, title: 'رادیوگرافی پانورامیک' }],
        clinician: doctor,
        purpose_label: 'ارجاع برای انجام کار',
        sent: { at: new Date().toISOString(), by: null, method: null },
    };
}
