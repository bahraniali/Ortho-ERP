/**
 * The font family the page shell asks for (Ortho Core's decisions/0039, owner's ask 2026-11-13: one font
 * setting in Core that every app follows). Ortho Core sends the family as the setting `UI_FONT`; `.env` may set
 * it too, for a server without Core.
 *
 * Every family's files ship inside this app (owner's choice 2026-11-13, «فایلها داخل هر اپ»): the fonts are
 * commercial and self-hosted only, and the app must render without Core. The stylesheet maps
 * `<html data-font>` to the family (client/src/app.css); this module names the families and which built files
 * to preload for each.
 *
 * Rules it guarantees: the value is always a family this app ships; anything else (a family Core added later,
 * a typo) becomes DEFAULT_UI_FONT, so a font choice can never stop the other settings from applying.
 * Never: load a font from outside the app.
 */

/** The families this app ships, keyed as Core's `UI_FONT` names them, with the built files to preload. */
const FAMILIES = {
    /** Bonyade Koodak: preload the three weights nearly every page uses. */
    koodak: /BonyadeKoodak-(Regular|Medium|Bold)-/,
    /** Nix: one variable file holds every weight. */
    nix: /Nix-FaNum-VF-/,
} as const;

/** A family this app ships. */
export type UiFont = keyof typeof FAMILIES;

/** Bonyade Koodak until Core says otherwise: Core's own default (owner's message 2026-11-13: «فونت رو دوست نداشتم»). */
export const DEFAULT_UI_FONT: UiFont = 'koodak';

/** `v` when it names a family this app ships, else DEFAULT_UI_FONT. */
export function uiFontOf(v: unknown): UiFont {
    return typeof v === 'string' && Object.hasOwn(FAMILIES, v) ? (v as UiFont) : DEFAULT_UI_FONT;
}

/**
 * Headings and big numbers are always Nix, whatever the body's family (decisions/0347, owner 2026-11-15), so its one
 * variable file is preloaded too: the first heading must not wait for it nor jump when it arrives.
 */
const DISPLAY = /Nix-FaNum-VF-/;

/** Whether a built asset's name is one of `font`'s files to preload, or the headings' file. */
export function isPreloadedFontFile(font: UiFont, file: string): boolean {
    return FAMILIES[font].test(file) || DISPLAY.test(file);
}
