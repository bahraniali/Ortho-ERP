/**
 * Cleans a chart picture (an SVG the browser drew from the odontogram, decisions/0322) before the server keeps
 * it, shows it on a page or prints it in a letter.
 *
 * Why an allowlist and not a filter: the picture arrives from a browser, so whoever holds a session could send
 * any markup. The cleaner reads tags and attributes one by one and writes back only drawing elements and
 * drawing attributes it knows, with their values escaped again; anything else (scripts, event handlers, links,
 * foreign content, comments, external `url(...)`, `<style>`) is dropped, not repaired.
 * Rules it guarantees:
 * - the result is a single <svg> that loads nothing from anywhere (only `url(#id)` references inside it);
 * - text inside <text>/<tspan> is escaped again;
 * - a picture larger than MAX_PICTURE_BYTES, or with no <svg> root, is refused (a ValidationError on `picture`).
 * Never: return markup it did not rebuild itself.
 */
import { ValidationError } from './errors.js';

/** The largest picture kept: a full chart with both views is far smaller (measured about 0.3 MB). */
export const MAX_PICTURE_BYTES = 2_000_000;

const TAGS = new Set([
    'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan',
    'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'title',
]);

/** Tags whose text content is kept (escaped). */
const TEXT_TAGS = new Set(['text', 'tspan', 'title']);

const ATTRIBUTES = new Set([
    'xmlns', 'version', 'viewbox', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
    'fx', 'fy', 'd', 'points', 'transform', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width',
    'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset',
    'stroke-miterlimit', 'opacity', 'style', 'id', 'class', 'offset', 'stop-color', 'stop-opacity',
    'gradientunits', 'gradienttransform', 'spreadmethod', 'clip-path', 'clip-rule', 'clippathunits', 'mask',
    'maskunits', 'patternunits', 'patterntransform', 'preserveaspectratio', 'text-anchor', 'dominant-baseline',
    'font-family', 'font-size', 'font-weight', 'letter-spacing', 'direction', 'display', 'visibility',
    'vector-effect', 'paint-order', 'role', 'aria-label',
]);

/** A value that could reach outside the picture or run something. */
function unsafeValue(value: string): boolean {
    const v = value.toLowerCase();
    if (/(javascript|vbscript|data)\s*:/.test(v) || v.includes('expression(') || v.includes('@import') || v.includes('<')) return true;
    // url(...) only to an element of this picture.
    for (const m of v.matchAll(/url\(\s*['"]?\s*(.)/g)) if (m[1] !== '#') return true;
    return false;
}

const escapeText = (s: string) => s.replace(/&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => s.replace(/&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Attributes of one tag, kept only when allowed and safe; `data-*` keeps letters, digits and dashes only. */
function cleanAttributes(raw: string): string {
    const out: string[] = [];
    for (const m of raw.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
        const name = m[1].toLowerCase();
        const value = m[3] ?? m[4] ?? '';
        const allowed = ATTRIBUTES.has(name) || (/^data-[a-z0-9-]+$/.test(name) && /^[\w .:-]*$/.test(value));
        if (!allowed || unsafeValue(value)) continue;
        out.push(`${m[1]}="${escapeAttr(value)}"`);
    }
    return out.length ? ' ' + out.join(' ') : '';
}

/**
 * The picture rebuilt from its allowed parts. Input: the SVG text. Result: clean SVG text.
 * Throws a ValidationError on `picture` when it is too large or not an SVG.
 */
export function cleanSvg(input: string): string {
    if (Buffer.byteLength(input, 'utf8') > MAX_PICTURE_BYTES) throw ValidationError.of('picture', 'تصویر چارت بزرگ‌تر از اندازهٔ مجاز است.');
    const source = input.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!DOCTYPE[^>]*>/gi, '');
    const out: string[] = [];
    const open: string[] = [];
    // Depth of an element we dropped: everything inside it goes too.
    let skipping = 0;
    const token = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>|([^<]+)/g;
    for (const m of source.matchAll(token)) {
        const [, closing, rawName, attrs, selfClosing, text] = m;
        if (text !== undefined) {
            if (!skipping && open.length && TEXT_TAGS.has(open[open.length - 1]) && text.trim()) out.push(escapeText(text));
            continue;
        }
        const name = rawName.toLowerCase();
        const known = TAGS.has(name);
        if (closing) {
            if (skipping) { skipping--; continue; }
            if (open.length && open[open.length - 1] === name) { open.pop(); out.push(`</${rawName}>`); }
            continue;
        }
        if (skipping || !known) {
            if (!selfClosing) skipping++;
            continue;
        }
        if (!out.length && name !== 'svg') continue;
        out.push(`<${rawName}${cleanAttributes(attrs)}${selfClosing ? '/' : ''}>`);
        if (!selfClosing) open.push(name);
    }
    while (open.length) out.push(`</${open.pop()}>`);
    const svg = out.join('');
    if (!svg.startsWith('<svg')) throw ValidationError.of('picture', 'تصویر چارت معتبر نیست.');
    return svg;
}
