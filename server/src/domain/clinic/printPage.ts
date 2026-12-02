/**
 * The frame every printed page of the clinic shares (decisions/0282): paper size and margins, the letterhead
 * (logo, name, tagline, contact details) or the blank space left for pre-printed paper, the accent colour and the
 * footer. Letters (letters/render.ts) and issued documents (patients/generated.ts) put their own content inside.
 * Every value is escaped; images are inline `data:` URLs, so the page loads nothing from elsewhere.
 * Never: add a script, a link or anything fetched from another address.
 */
import type { PrintFrame } from './appearance.js';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const FONT_PX = { sm: 13, md: 14, lg: 16 } as const;
// The page as wide on screen as the paper's printable width, so the preview breaks lines like the print.
const WIDTH_PX = { A4: 760, A5: 520 } as const;

/** The frame's styles: paper, margins, font size, the accent colour and the letterhead's arrangements. */
export function frameCss(f: PrintFrame): string {
    const l = f.layout;
    return `@page{size:${l.paper};margin:${l.margin_mm}mm}
:root{--accent:${l.accent}}
body{font-size:${FONT_PX[l.font_size]}px}
main{max-width:${WIDTH_PX[l.paper]}px;margin:0 auto}
.lh{display:flex;align-items:center;gap:14px;border-bottom:2px solid var(--accent);padding-bottom:12px;margin-bottom:16px}
.lh .who{flex:1;min-width:0}.lh h1{font-size:1.3em;margin:0;color:var(--accent)}.lh p{margin:0;color:#52606d;font-size:.86em}
.lh .side{text-align:left}.lh .side p{margin:0;color:#52606d;font-size:.86em}
.lh-left .logo{order:3}.lh-left .side{order:2}
.lh-center{flex-direction:column;text-align:center}.lh-center .side{text-align:center}
.logo{max-height:72px;max-width:180px;object-fit:contain;display:block}
.space{display:flex;justify-content:flex-end;align-items:flex-end;margin-bottom:16px}.space p{margin:0;color:#52606d;font-size:.86em;text-align:left}
.foot{margin-top:24px;padding-top:8px;border-top:1px solid #e4e7eb;color:#7b8794;font-size:.86em}.foot p{margin:0}
.stamp{max-height:110px;max-width:200px;object-fit:contain;display:block;margin:0 auto 4px}
@media print{body{padding:0}main{max-width:none}}`;
}

const contactLine = (f: PrintFrame) => [f.clinic.address, f.clinic.phone].filter(Boolean).map((s) => esc(s!)).join(' · ');

/**
 * The top of the page. `side` is the page's own lines beside the letterhead (a letter's number and date),
 * already escaped. On pre-printed paper only the blank space and `side` are drawn.
 */
export function frameHeader(f: PrintFrame, side = ''): string {
    const l = f.layout;
    if (l.preprinted) return `<div class="space" style="height:${l.header_space_mm}mm">${side ? `<div>${side}</div>` : ''}</div>`;
    const contact = l.contact_position === 'top' ? contactLine(f) : '';
    const logo = f.logo ? `<img class="logo" src="${f.logo}" alt="">` : '';
    const pos = l.logo_position === 'none' ? 'right' : l.logo_position;
    return `<header class="lh lh-${pos}">${logo}<div class="who"><h1>${esc(f.clinic.name)}</h1>${l.tagline ? `<p>${esc(l.tagline)}</p>` : ''}${contact ? `<p>${contact}</p>` : ''}</div>${side ? `<div class="side">${side}</div>` : ''}</header>`;
}

/** The bottom of the page: the page's own line (`own`, already escaped), the contact details when set to print there, and the clinic's footer text. */
export function frameFooter(f: PrintFrame, own = ''): string {
    const l = f.layout;
    const contact = l.contact_position === 'bottom' && !l.preprinted ? contactLine(f) : '';
    const lines = [own, contact, l.footer_text ? esc(l.footer_text) : ''].filter(Boolean);
    return lines.length ? `<footer class="foot">${lines.map((x) => `<p>${x}</p>`).join('')}</footer>` : '';
}
