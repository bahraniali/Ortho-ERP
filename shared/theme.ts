/**
 * The clinic's colours on screen (decisions/0284, owner's ask 2026-11-09): from the one or two colours a clinic
 * picks, the shades every screen uses, for day and for night. Used by the server (the CSS sent with each page)
 * and by the settings page (its live preview and the readability warning), so both draw the same shades.
 *
 * Rules:
 * - a clinic picks a main colour (buttons, links, the selected menu item) and, if it wants, a menu colour; each
 *   may have its own night value, else night is made from the day value;
 * - text drawn in the main colour is darkened (day) or lightened (night) until it reads at 4.5:1 on its page;
 * - a menu colour decides by its own lightness whether the menu's words are dark or light; with none the menu is the
 *   default dark one (DEFAULT_MENU), and at night a light menu colour gives way to DEFAULT_NIGHT_MENU.
 * Never: take anything but `#rrggbb` (the server checks it before calling here), so no CSS can be injected.
 */

/** What a clinic chose; null means the app's own colour. */
export interface ClinicTheme {
    primary: string | null;
    sidebar: string | null;
    primary_dark: string | null;
    sidebar_dark: string | null;
}

export const NO_THEME: ClinicTheme = { primary: null, sidebar: null, primary_dark: null, sidebar_dark: null };

/** The app's own main colour with the default palette (teal) and the night page it sits on (client/src/app.css). */
export const APP_PRIMARY = '#0f766e';
const NIGHT_SURFACE = '#151d1a';

/**
 * The page's own colour, day and night (client/src/app.css `--color-canvas`): the phone's status bar takes it through
 * <meta name="theme-color"> (server/src/http/inertia.ts), so the bar and the page's top read as one surface.
 */
export const PAGE_DAY = '#f4f1ea';
export const PAGE_NIGHT = '#0c110f';
const WHITE = '#ffffff';
const BLACK = '#000000';

/**
 * The menu's own colour when a clinic chose none (decisions/0347, owner's go 2026-11-15): a dark warm menu around a
 * light page, by day and a shade below the night page at night. client/src/app.css draws these with `:where()`, so a
 * clinic's own menu colour (themeCss, same selectors at a higher weight) always wins; server/test/theme.test.ts checks
 * that the two agree.
 */
export const DEFAULT_MENU = '#1d2321';
export const DEFAULT_NIGHT_MENU = '#080b0a';

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c: number[]) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;

/** `a` moved toward `b` by `t` (0 = a, 1 = b). */
export function mix(a: string, b: string, t: number): string {
    const x = rgb(a);
    const y = rgb(b);
    return toHex(x.map((v, i) => v + (y[i] - v) * t));
}

/** WCAG relative luminance. */
export function luminance(hex: string): number {
    const [r, g, b] = rgb(hex).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

/** A colour is dark when white text reads better on it than black text. */
export const isDark = (hex: string) => contrast(hex, WHITE) >= contrast(hex, BLACK);

/**
 * `base` moved toward `to` in small steps until it reads at `ratio` on `page` (or as far as it goes). Also used by
 * server/src/lib/uiTheme.ts to darken a custom colour from Ortho Core until white words read on it (decisions/0394).
 */
export function readable(base: string, to: string, page: string, ratio = 4.5): string {
    for (let t = 0; t <= 1; t += 0.05) {
        const c = mix(base, to, t);
        if (contrast(c, page) >= ratio) return c;
    }
    return to;
}

/**
 * brand-200, -300 and -400 (borders of a picked or hovered card) as even steps from brand-100 to brand-500, so they
 * follow whatever main colour a clinic picks, day and night (owner's decisions 2026-11-15: they were used but never
 * defined, so those borders drew nothing).
 */
const steps = (from: string, to: string) => ({ 'brand-200': mix(from, to, 0.25), 'brand-300': mix(from, to, 0.5), 'brand-400': mix(from, to, 0.75) });

/** The main colour's shades on the day page: tints for backgrounds, the colour for buttons, a readable text shade. */
export function dayShades(p: string): Record<string, string> {
    return {
        'brand-50': mix(p, WHITE, 0.93),
        'brand-100': mix(p, WHITE, 0.8),
        ...steps(mix(p, WHITE, 0.8), mix(p, WHITE, 0.15)),
        'brand-500': mix(p, WHITE, 0.15),
        'brand-600': p,
        'brand-700': readable(mix(p, BLACK, 0.2), BLACK, WHITE),
        'brand-hover': mix(p, BLACK, 0.15),
    };
}

/** The same at night: tints mixed into the night page, the text shade lightened until it reads there. */
export function nightShades(p: string): Record<string, string> {
    return {
        'brand-50': mix(p, NIGHT_SURFACE, 0.78),
        'brand-100': mix(p, NIGHT_SURFACE, 0.6),
        ...steps(mix(p, NIGHT_SURFACE, 0.6), mix(p, WHITE, 0.25)),
        'brand-500': mix(p, WHITE, 0.25),
        'brand-600': p,
        'brand-700': readable(mix(p, WHITE, 0.35), WHITE, NIGHT_SURFACE),
        'brand-hover': mix(p, WHITE, 0.12),
    };
}

/** The menu's own page, words and lines on a menu colour `s`, with the main colour's tint for the selected item. */
export function menuTokens(s: string, p: string): Record<string, string> {
    const dark = isDark(s);
    const ink = dark ? '#eef1ee' : '#1a1f1d';
    return {
        surface: s,
        canvas: mix(s, dark ? WHITE : BLACK, dark ? 0.08 : 0.04),
        subtle: mix(s, dark ? WHITE : BLACK, dark ? 0.12 : 0.06),
        line: mix(s, ink, 0.16),
        'line-strong': mix(s, ink, 0.28),
        ink,
        muted: mix(s, ink, 0.72),
        faint: mix(s, ink, 0.6),
        'brand-50': mix(p, s, dark ? 0.72 : 0.88),
        'brand-700': readable(dark ? mix(p, WHITE, 0.35) : mix(p, BLACK, 0.2), dark ? WHITE : BLACK, s),
    };
}

const block = (selector: string, tokens: Record<string, string>, extra = '') => `${selector}{${Object.entries(tokens).map(([k, v]) => `--color-${k}:${v}`).join(';')}${extra}}`;

/** Which of the clinic's two logos a menu of this colour shows (client/src/app.css `.logo-day`, `.logo-night`). */
const logoFor = (menu: string) => (isDark(menu) ? ';--logo-day:none;--logo-night:block' : ';--logo-day:block;--logo-night:none');

/**
 * The CSS a clinic's choice adds to every page: the main colour's shades for day (`:root`) and night
 * (`html:root[data-theme=dark]`), and the menu's own tokens on `[data-sidebar]`. Empty for a clinic that chose nothing.
 * `base` is the app's own main colour under the clinic's: Ortho Core's palette (`UI_THEME`, decisions/0385), so a clinic
 * that picks only a menu colour gets the selected item tinted like the rest of the page.
 * Every selector here outranks app.css's palette blocks (`data-palette`, weight `:where()` or `:root[data-theme]`), so a
 * clinic's own colour always wins over the palette.
 */
export function themeCss(t: ClinicTheme, base = APP_PRIMARY): string {
    const day = t.primary;
    const night = t.primary_dark ?? t.primary;
    const out: string[] = [];
    if (day) out.push(block(':root', dayShades(day)));
    // `html:root` outranks app.css's own `:root[data-theme=dark]` block, whichever of the two the page loads last.
    if (night) out.push(block('html:root[data-theme=dark]', nightShades(night)));
    // A clinic with its own main colour but no menu colour still gets the default menu, drawn here so the menu's
    // selected item takes the clinic's colour rather than app.css's teal.
    const menu = t.sidebar ?? (day ? DEFAULT_MENU : null);
    if (menu) out.push(block('[data-sidebar]', menuTokens(menu, day ?? base), logoFor(menu)));
    // At night a light menu colour would glare: the menu takes the default night menu unless it has its own night
    // colour or is dark already.
    const nightMenu = t.sidebar_dark ?? (t.sidebar && isDark(t.sidebar) ? t.sidebar : t.sidebar || night ? DEFAULT_NIGHT_MENU : null);
    if (nightMenu) out.push(block(':root[data-theme=dark] [data-sidebar]', menuTokens(nightMenu, night ?? base), logoFor(nightMenu)));
    return out.join('\n');
}

/** Whether white words on a button of colour `hex` read well (4.5:1); the settings page warns when not. */
export const buttonReadable = (hex: string) => contrast(hex, WHITE) >= 4.5;
