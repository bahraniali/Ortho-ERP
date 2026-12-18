import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_PRIMARY, buttonReadable, contrast, dayShades, isDark, DEFAULT_MENU, DEFAULT_NIGHT_MENU, menuTokens, nightShades, NO_THEME, PAGE_DAY, PAGE_NIGHT, themeCss } from '../../shared/theme.js';
import { DEFAULT_UI_THEME, UI_THEMES, uiThemeAttr, uiThemeCss, uiThemeMain, uiThemeOf, uiThemeScale } from '../src/lib/uiTheme.js';

/** «رنگ‌های مطب» (decisions/0284): the shades drawn from a clinic's colours read on their page, day and night. */
describe('clinic colours', () => {
    it('draws the app’s own night shades from the app’s own colour, as app.css lists them', () => {
        const css = readFileSync(new URL('../../client/src/app.css', import.meta.url), 'utf8');
        const night = css.slice(css.indexOf(':root[data-theme=dark]'));
        for (const [k, v] of Object.entries(nightShades(APP_PRIMARY))) expect(night).toContain(`--color-${k}: ${v};`);
    });

    it('keeps text in the main colour readable on its page, whatever the colour', () => {
        for (const c of ['#fde047', '#0f766e', '#1e1b4b', '#ffffff', '#000000', '#22d3ee']) {
            expect(contrast(dayShades(c)['brand-700'], '#ffffff')).toBeGreaterThanOrEqual(4.5);
            expect(contrast(nightShades(c)['brand-700'], '#151d1a')).toBeGreaterThanOrEqual(4.5);
        }
    });

    it('writes a menu’s words dark on a light menu and light on a dark one', () => {
        expect(menuTokens('#0f233a', APP_PRIMARY).ink).toBe('#eef1ee');
        expect(menuTokens('#f0fdfa', APP_PRIMARY).ink).toBe('#1a1f1d');
        expect(isDark('#0f233a')).toBe(true);
        expect(buttonReadable('#1d4ed8')).toBe(true);
        expect(buttonReadable('#fde047')).toBe(false);
    });

    it('adds nothing for a clinic that chose nothing, and returns a light menu to the default night menu at night', () => {
        expect(themeCss(NO_THEME)).toBe('');
        const css = themeCss({ ...NO_THEME, primary: '#1d4ed8', sidebar: '#f0fdfa' });
        expect(css).toMatch(/^:root{[^}]*--color-brand-600:#1d4ed8/);
        expect(css).toContain('html:root[data-theme=dark]{--color-brand-50:');
        expect(css).toContain('[data-sidebar]{--color-surface:#f0fdfa');
        expect(css).toContain(':root[data-theme=dark] [data-sidebar]{--color-surface:#080b0a');
        expect(css).not.toMatch(/[<>]/);
    });

    it('draws the default menu in app.css as menuTokens draws it, under the clinic’s own menu colour', () => {
        const css = readFileSync(new URL('../../client/src/app.css', import.meta.url), 'utf8');
        const day = css.slice(css.indexOf(':where([data-sidebar])'));
        const night = css.slice(css.indexOf(':where(:root[data-theme=dark] [data-sidebar])'));
        for (const [k, v] of Object.entries(menuTokens(DEFAULT_MENU, APP_PRIMARY))) expect(day).toContain(`--color-${k}: ${v};`);
        for (const [k, v] of Object.entries(menuTokens(DEFAULT_NIGHT_MENU, APP_PRIMARY))) expect(night).toContain(`--color-${k}: ${v};`);
        expect(themeCss({ ...NO_THEME, primary: '#1d4ed8' })).toContain(`[data-sidebar]{--color-surface:${DEFAULT_MENU}`);
    });

    it('defines brand-200 to brand-400 by day as dayShades draws them, between brand-100 and brand-500', () => {
        const css = readFileSync(new URL('../../client/src/app.css', import.meta.url), 'utf8');
        const day = css.slice(css.indexOf('@theme'), css.indexOf(':root[data-theme=dark]'));
        const shades = dayShades(APP_PRIMARY);
        for (const k of ['brand-200', 'brand-300', 'brand-400']) expect(day).toContain(`--color-${k}: ${shades[k]};`);
        expect(themeCss({ ...NO_THEME, primary: '#1d4ed8' })).toMatch(/--color-brand-300:#[0-9a-f]{6}/);
    });

    it('gives the phone’s status bar the page’s own colour, day and night', () => {
        const css = readFileSync(new URL('../../client/src/app.css', import.meta.url), 'utf8');
        expect(css.slice(css.indexOf('@theme'))).toContain(`--color-canvas: ${PAGE_DAY};`);
        expect(css.slice(css.indexOf(':root[data-theme=dark]'))).toContain(`--color-canvas: ${PAGE_NIGHT};`);
    });

    it('keeps white words on a status fill and form borders readable, day and night (WCAG 1.4.3, 1.4.11)', () => {
        const css = readFileSync(new URL('../../client/src/app.css', import.meta.url), 'utf8');
        const value = (from: string, token: string) => css.slice(css.indexOf(from)).match(new RegExp(`--color-${token}: (#[0-9a-f]{6});`))![1];
        for (const tone of ['bad', 'ok', 'warn']) {
            expect(contrast(value('@theme', tone), '#ffffff')).toBeGreaterThanOrEqual(4.5);
            expect(contrast(value('/* Night: a solid status fill', tone), '#ffffff')).toBeGreaterThanOrEqual(4.5);
        }
        for (const [from, pages] of [['@theme', ['surface', 'canvas']], [':root[data-theme=dark]', ['surface', 'canvas']]] as const) {
            for (const page of pages) expect(contrast(value(from, 'field'), value(from, page))).toBeGreaterThanOrEqual(3);
        }
    });
});

/** Ortho Core's palette (`UI_THEME`, decisions/0385): app.css draws each one as lib/uiTheme.ts names it, under the clinic's own colours. */
describe('the palette from Ortho Core', () => {
    const css = readFileSync(new URL('../../client/src/app.css', import.meta.url), 'utf8');
    const block = (selector: string) => {
        const at = css.indexOf(`${selector} {`);
        expect(at, selector).toBeGreaterThan(-1);
        return { at, body: css.slice(at, css.indexOf('}', at)) };
    };
    const others = UI_THEMES.filter((t) => t !== DEFAULT_UI_THEME);

    it('takes only a palette this app ships, else the default', () => {
        expect(uiThemeOf('violet')).toBe('violet');
        expect(uiThemeOf('rainbow')).toBe('teal');
        expect(uiThemeOf(undefined)).toBe('teal');
        expect(uiThemeOf('toString')).toBe('teal');
        expect(uiThemeMain(DEFAULT_UI_THEME)).toBe(APP_PRIMARY);
    });

    it('keeps the default palette as app.css’s own tokens, with no block of its own', () => {
        const day = css.slice(css.indexOf('@theme'), css.indexOf(':root[data-theme=dark]'));
        for (const [k, v] of Object.entries(uiThemeScale(DEFAULT_UI_THEME))) expect(day).toContain(`--color-brand-${k}: ${v};`);
        expect(css).not.toContain(`data-palette='${DEFAULT_UI_THEME}'`);
    });

    it('carries white button words at 4.5:1 in every palette', () => {
        for (const t of UI_THEMES) expect(contrast(uiThemeMain(t), '#ffffff')).toBeGreaterThanOrEqual(4.5);
    });

    it('draws each palette’s day scale, night shades and menu tint as the code names them', () => {
        for (const t of others) {
            const scale = uiThemeScale(t);
            const day = block(`:where(html[data-palette='${t}'])`).body;
            for (const [k, v] of Object.entries(scale)) expect(day).toContain(`--color-brand-${k}: ${v};`);
            expect(day).toContain(`--color-brand-hover: ${scale[700]};`);
            const night = block(`:root:where([data-palette='${t}'])[data-theme=dark]`).body;
            for (const [k, v] of Object.entries(nightShades(scale[600]))) expect(night).toContain(`--color-${k}: ${v};`);
            const menu = block(`:where(:root[data-palette='${t}'] [data-sidebar])`).body;
            const nightMenu = block(`:where(:root[data-palette='${t}'][data-theme=dark] [data-sidebar])`).body;
            for (const k of ['brand-50', 'brand-700']) {
                expect(menu).toContain(`--color-${k}: ${menuTokens(DEFAULT_MENU, scale[600])[k]};`);
                expect(nightMenu).toContain(`--color-${k}: ${menuTokens(DEFAULT_NIGHT_MENU, scale[600])[k]};`);
            }
        }
    });

    it('stays under the clinic’s own colours: each block weighs no more than the default it replaces and comes after it', () => {
        const tealNight = css.indexOf(':root[data-theme=dark] {');
        const tealMenu = css.indexOf(':where([data-sidebar]) {');
        const tealNightMenu = css.indexOf(':where(:root[data-theme=dark] [data-sidebar]) {');
        for (const t of others) {
            expect(block(`:root:where([data-palette='${t}'])[data-theme=dark]`).at).toBeGreaterThan(tealNight);
            const menu = block(`:where(:root[data-palette='${t}'] [data-sidebar])`).at;
            expect(menu).toBeGreaterThan(Math.max(tealMenu, tealNightMenu));
            // The palette's night menu comes after its day menu, so at night it is the one drawn.
            expect(block(`:where(:root[data-palette='${t}'][data-theme=dark] [data-sidebar])`).at).toBeGreaterThan(menu);
        }
        // The clinic's selectors: `:root` (day), `html:root[data-theme=dark]` (night), `[data-sidebar]` (menu) all outrank them.
        const clinic = themeCss({ ...NO_THEME, primary: '#be185d' }, uiThemeMain('blue'));
        expect(clinic).toMatch(/^:root{/);
        expect(clinic).toContain('html:root[data-theme=dark]{');
    });

    it('tints the menu’s selected item with the palette when a clinic picks only a menu colour', () => {
        const clinic = themeCss({ ...NO_THEME, sidebar: '#0f233a' }, uiThemeMain('violet'));
        expect(clinic).toContain(`--color-brand-50:${menuTokens('#0f233a', uiThemeMain('violet'))['brand-50']}`);
        expect(themeCss(NO_THEME, uiThemeMain('violet'))).toBe('');
    });
});

/** A colour of the team's own from Ortho Core (`UI_THEME` = `#rrggbb`, decisions/0394): the scale drawn from it, inline. */
describe('a custom colour from Ortho Core', () => {
    it('takes `#rrggbb` in either case as the colour, lower-cased, and anything else as the default', () => {
        expect(uiThemeOf('#BE185D')).toBe('#be185d');
        expect(uiThemeOf('#be185d')).toBe('#be185d');
        for (const bad of ['#be185', '#be185dd', 'be185d', '#gg0000', '#be185d;}', ' #be185d', '#fff', 'red']) expect(uiThemeOf(bad)).toBe('teal');
    });

    it('names no preset on <html> for a colour, so no preset block draws under it', () => {
        expect(uiThemeAttr('#be185d')).toBe('custom');
        expect(uiThemeAttr('blue')).toBe('blue');
    });

    it('draws the day scale on :where(html) and the night shades on the clinic’s night selector, from shared/theme.ts', () => {
        const css = uiThemeCss('#be185d');
        const day = css.slice(css.indexOf(':where(html){'));
        for (const [k, v] of Object.entries(dayShades('#be185d'))) expect(day).toContain(`--color-${k}:${v}`);
        const night = css.slice(css.indexOf('html:root[data-theme=dark]{'));
        for (const [k, v] of Object.entries(nightShades('#be185d'))) expect(night).toContain(`--color-${k}:${v}`);
        expect(css).toContain(`--color-brand-50:${menuTokens(DEFAULT_MENU, '#be185d')['brand-50']}`);
        expect(css).toContain(`--color-brand-50:${menuTokens(DEFAULT_NIGHT_MENU, '#be185d')['brand-50']}`);
        expect(css).not.toMatch(/[<>]/);
    });

    it('adds nothing for a preset: app.css’s attribute blocks draw those', () => {
        for (const t of UI_THEMES) expect(uiThemeCss(t)).toBe('');
    });

    it('darkens a colour white words cannot read on until they read at 4.5:1, and keeps a dark enough one as it is', () => {
        expect(uiThemeMain('#be185d')).toBe('#be185d');
        for (const light of ['#fde047', '#22d3ee', '#ffffff', '#a3e635'] as const) {
            const main = uiThemeMain(light);
            expect(contrast(main, '#ffffff')).toBeGreaterThanOrEqual(4.5);
            expect(uiThemeCss(light)).toContain(`--color-brand-600:${main}`);
        }
    });

    it('stays under the clinic’s own colours: same night selector, sent before the clinic’s; menus under `[data-sidebar]`', () => {
        const css = uiThemeCss('#be185d');
        expect(css).toMatch(/^:where\(html\)\{/);
        expect(css).toContain(':where(html) [data-sidebar]{');
        // The night menu comes after the day menu, so at night it is the one drawn.
        expect(css.indexOf(':where(html[data-theme=dark]) [data-sidebar]{')).toBeGreaterThan(css.indexOf(':where(html) [data-sidebar]{'));
    });
});
