/**
 * Chart pictures (decisions/0322): the odontogram's exported SVG made small enough to keep and print.
 *
 * Why: the library's export copies every tooth drawing with all of its gradients, about 0.85 MB for a chart of
 * which nine tenths are gradients no shape uses. Dropping what nothing points at, and the engine's layer
 * switches, leaves the same drawing.
 * Never: change what the picture shows; the server cleans it again (lib/svg.ts) whatever arrives.
 */

/** The ids a picture's shapes use through `url(#id)`. */
function usedIds(svg: Element): Set<string> {
    const used = new Set<string>();
    const visit = (value: string | null) => {
        if (!value) return;
        for (const m of value.matchAll(/url\(\s*['"]?#([^)'"\s]+)/g)) used.add(m[1]);
    };
    for (const el of svg.querySelectorAll('*')) {
        if (el.closest('defs')) continue;
        for (const attr of Array.from(el.attributes)) visit(attr.value);
    }
    return used;
}

/**
 * The `<style>` rules of the form `.class { prop: value; }` written onto the elements they style, as attributes,
 * so the picture keeps its look once the server drops `<style>` (lib/svg.ts allows no style sheets). The perio
 * export styles its curves and grid this way. A rule overrides the element's own attribute and a later rule an
 * earlier one, as the style sheet did; rules of other forms are left out.
 */
function inlineClassRules(svg: Element): void {
    for (const style of Array.from(svg.querySelectorAll('style'))) {
        for (const m of (style.textContent ?? '').matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) {
            const decls = m[2].split(';').map((d) => d.split(':').map((x) => x.trim())).filter(([k, v]) => k && v);
            for (const el of Array.from(svg.getElementsByClassName(m[1]))) {
                for (const [k, v] of decls) el.setAttribute(k, v);
            }
        }
    }
}

/**
 * The picture without switched-off layers, unused gradients and definitions, `<style>` blocks (their class rules
 * written onto the elements) and `data-active` switches.
 * Input and result: SVG text. Pure apart from the browser's parser.
 */
export function slimPicture(xml: string): string {
    const doc = new DOMParser().parseFromString(xml, 'image/svg+xml');
    const svg = doc.documentElement;
    if (svg.nodeName !== 'svg') return xml;
    // The engine hides a switched-off layer only through its `<style>`, dropped below, so the layer goes too
    // (first, so the gradients only it used go with it).
    for (const el of Array.from(svg.querySelectorAll('[data-active="0"]'))) el.remove();
    inlineClassRules(svg);
    const used = usedIds(svg);
    for (const el of Array.from(svg.querySelectorAll('defs > *'))) if (!used.has(el.id)) el.remove();
    for (const el of Array.from(svg.querySelectorAll('defs'))) if (!el.children.length) el.remove();
    for (const el of Array.from(svg.querySelectorAll('style'))) el.remove();
    for (const el of Array.from(svg.querySelectorAll('[data-active]'))) el.removeAttribute('data-active');
    return new XMLSerializer().serializeToString(svg);
}
