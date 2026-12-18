/**
 * The colour palette the page shell asks for (owner's ask 2026-12-18: Core sets every app's default colours the way it
 * sets the font, decisions/0385). Ortho Core sends the palette as the setting `UI_THEME`, beside `UI_FONT`; `.env` may
 * set it too, for a server without Core.
 *
 * Every palette ships inside this app: the stylesheet maps `<html data-palette>` to the brand scale (client/src/app.css),
 * and this module names the palettes and their scales, so server/test/theme.test.ts can check the two agree. The
 * attribute is `data-palette`, not the `data-theme` the other apps use: here `data-theme` already carries day or
 * night (decisions/0284).
 *
 * Core may also send a colour of the team's own, `#rrggbb` (owner's ask 2026-12-18: «می‌خوام کالر پیکر داشته باشم»,
 * decisions/0394): it is brand-600, and the scale is drawn from it by shared/theme.ts dayShades/nightShades, the same
 * shades a clinic's own colour gets, and sent inline in the page (`<style id="ui-theme">`, uiThemeCss).
 *
 * Rules it guarantees: the value is always a palette this app ships or a checked `#rrggbb` in lower case; anything else
 * (a palette Core added later, a typo) becomes DEFAULT_UI_THEME, so a palette can never stop the other settings from
 * applying, and no other string ever reaches CSS. Only the brand scale changes; status colours, ink, paper, lines and
 * the menu stay. A clinic's own colour («رنگ‌های مطب», shared/theme.ts themeCss) always wins over the palette or the
 * custom colour: they are the default under it.
 * Never: load a palette from outside the app; put an unchecked string into CSS.
 */
import { contrast, dayShades, DEFAULT_MENU, DEFAULT_NIGHT_MENU, menuTokens, nightShades, readable } from '../../../shared/theme.js';

/** A palette's brand scale, as app.css names the tokens (`--color-brand-<step>`; hover is 700). */
export interface BrandScale {
    50: string;
    100: string;
    200: string;
    300: string;
    400: string;
    500: string;
    600: string;
    700: string;
}

/**
 * The palettes this app ships, keyed as Core's `UI_THEME` names them. White words on 600 read at 4.5:1 or more in each.
 * `teal` is today's look (app.css `@theme`), drawn with no block of its own.
 */
const PALETTES = {
    teal: { 50: '#f0fdfa', 100: '#ccfbf1', 200: '#a8cecb', 300: '#81b8b3', 400: '#5aa19c', 500: '#0d9488', 600: '#0f766e', 700: '#115e59' },
    blue: { 50: '#eff6ff', 100: '#dbeafe', 200: '#bfdbfe', 300: '#93c5fd', 400: '#60a5fa', 500: '#3b82f6', 600: '#2563eb', 700: '#1d4ed8' },
    violet: { 50: '#f5f3ff', 100: '#ede9fe', 200: '#ddd6fe', 300: '#c4b5fd', 400: '#a78bfa', 500: '#8b5cf6', 600: '#7c3aed', 700: '#6d28d9' },
    emerald: { 50: '#ecfdf5', 100: '#d1fae5', 200: '#a7f3d0', 300: '#6ee7b7', 400: '#34d399', 500: '#10b981', 600: '#047857', 700: '#065f46' },
} as const satisfies Record<string, BrandScale>;

/** A palette this app ships. */
export type UiPreset = keyof typeof PALETTES;

/** A colour of the team's own, checked `#rrggbb` in lower case (decisions/0394). */
export type UiCustomColour = `#${string}`;

/** What `UI_THEME` holds once checked: a palette this app ships or a custom colour. */
export type UiTheme = UiPreset | UiCustomColour;

/** Every palette this app ships, the default first. */
export const UI_THEMES = Object.keys(PALETTES) as UiPreset[];

/** Teal until Core says otherwise: the look every clinic had before the setting existed. */
export const DEFAULT_UI_THEME: UiPreset = 'teal';

const CUSTOM = /^#[0-9a-fA-F]{6}$/;
const WHITE = '#ffffff';
const BLACK = '#000000';

const isPreset = (v: string): v is UiPreset => Object.hasOwn(PALETTES, v);

/** `v` when it names a palette this app ships or is `#rrggbb` (returned lower-cased), else DEFAULT_UI_THEME. */
export function uiThemeOf(v: unknown): UiTheme {
    if (typeof v !== 'string') return DEFAULT_UI_THEME;
    if (isPreset(v)) return v;
    return CUSTOM.test(v) ? (v.toLowerCase() as UiCustomColour) : DEFAULT_UI_THEME;
}

/** The brand scale of a palette this app ships. */
export function uiThemeScale(theme: UiPreset): BrandScale {
    return PALETTES[theme];
}

/**
 * What the page shell writes as `<html data-palette>`: the palette's name, or `custom` for a colour, which no block in
 * app.css matches, so only the inline scale (uiThemeCss) draws over the teal tokens.
 */
export function uiThemeAttr(theme: UiTheme): string {
    return isPreset(theme) ? theme : 'custom';
}

/**
 * The main colour (brand-600, buttons): what «رنگ خود برنامه» means on the clinic's colour settings, and the tint of
 * the menu's selected item when a clinic picks only a menu colour (shared/theme.ts themeCss). A custom colour that white
 * words read on below 4.5:1 (a yellow, a light cyan) is darkened toward black in 0.05 steps until they do, so the
 * buttons stay readable whatever the team picks (contract of owner's ask 2026-12-18, decisions/0394).
 */
export function uiThemeMain(theme: UiTheme): string {
    if (isPreset(theme)) return PALETTES[theme][600];
    return contrast(theme, WHITE) >= 4.5 ? theme : readable(theme, BLACK, WHITE);
}

const block = (selector: string, tokens: Record<string, string>) => `${selector}{${Object.entries(tokens).map(([k, v]) => `--color-${k}:${v}`).join(';')}}`;
const menuTint = (menu: string, main: string) => {
    const t = menuTokens(menu, main);
    return { 'brand-50': t['brand-50'], 'brand-700': t['brand-700'] };
};

/**
 * The CSS a custom colour adds to every page (`<style id="ui-theme">`, server/src/http/inertia.ts); empty for a palette,
 * which app.css draws from `data-palette`. The page sends it before the clinic's `<style id="clinic-theme">`, so
 * precedence, lowest first, stays Tailwind's `@theme` < this < the clinic's own colours:
 * - day: `:where(html)` weighs nothing, but is outside any layer, so it beats `@theme`; the clinic's `:root` beats it;
 * - night: `html:root[data-theme=dark]`, the clinic's own night selector, outweighs app.css's teal night block
 *   (`:root[data-theme=dark]`) wherever the stylesheet loads; the clinic's block, sent after it, wins the tie;
 * - menu: `:where(html) [data-sidebar]` outweighs app.css's default menu (`:where()`, weight 0) and ties the clinic's
 *   `[data-sidebar]`, which comes later; the night menu comes after the day menu, so at night it is drawn.
 * Values come only from a checked `#rrggbb` through shared/theme.ts, so no CSS can be injected.
 */
export function uiThemeCss(theme: UiTheme): string {
    if (isPreset(theme)) return '';
    const main = uiThemeMain(theme);
    return [
        block(':where(html)', dayShades(main)),
        block('html:root[data-theme=dark]', nightShades(main)),
        block(':where(html) [data-sidebar]', menuTint(DEFAULT_MENU, main)),
        block(':where(html[data-theme=dark]) [data-sidebar]', menuTint(DEFAULT_NIGHT_MENU, main)),
    ].join('\n');
}
