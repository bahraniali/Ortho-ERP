import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_PRIMARY, buttonReadable, contrast, dayShades, isDark, DEFAULT_MENU, DEFAULT_NIGHT_MENU, menuTokens, nightShades, NO_THEME, PAGE_DAY, PAGE_NIGHT, themeCss } from '../../shared/theme.js';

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
