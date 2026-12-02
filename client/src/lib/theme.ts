/**
 * Day or night (decisions/0284): each person picks «روز», «شب» or «مثل گوشی» on this browser; the choice is kept in
 * `localStorage.theme` (light, dark, or nothing) and drawn as `data-theme="dark"` on <html>, which switches the
 * colour tokens in app.css. The server's page shell sets it before the first paint with the same rule
 * (http/inertia.ts THEME_BOOT), so a page never flashes white at night.
 * Never: store the choice on the server; it belongs to the device, like its own night mode.
 */
export type ThemeChoice = 'light' | 'dark' | 'auto';

export const THEME_LABELS: Record<ThemeChoice, string> = { light: 'روز', dark: 'شب', auto: 'مثل گوشی' };

const night = () => window.matchMedia('(prefers-color-scheme: dark)');

/** This browser's choice; «مثل گوشی» when none is kept or storage is closed. */
export function themeChoice(): ThemeChoice {
    try {
        const t = localStorage.getItem('theme');
        return t === 'light' || t === 'dark' ? t : 'auto';
    } catch {
        return 'auto';
    }
}

function draw(choice: ThemeChoice): void {
    const dark = choice === 'dark' || (choice === 'auto' && night().matches);
    if (dark) document.documentElement.dataset.theme = 'dark';
    else delete document.documentElement.dataset.theme;
    paintStatusBar();
}

/**
 * The phone's status bar takes the page's own colour (`--color-canvas`), read from the tokens just drawn so it never
 * drifts from app.css (owner's decisions 2026-11-15). The server's shell sets the first value (http/inertia.ts).
 */
function paintStatusBar(): void {
    const meta = document.querySelector<HTMLMetaElement>('meta[name=theme-color]');
    const page = getComputedStyle(document.documentElement).getPropertyValue('--color-canvas').trim();
    if (meta && page) meta.content = page;
}

/**
 * Draw `change` with the night crossing in from a circle that grows out of `from` (the switch the person pressed),
 * decisions/0347. The browser's view transition does the drawing; without one, or when the device asks for less
 * motion, the change is simply drawn.
 */
function reveal(change: () => void, from?: Element): void {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!from || reduced || typeof document.startViewTransition !== 'function') return change();
    const r = from.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(change).ready.then(() => {
        document.documentElement.animate(
            { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
            { duration: 560, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' },
        );
    }).catch(() => undefined);
}

/** Keep and draw a new choice; `from`, the switch pressed, is where the new look spreads from. */
export function setThemeChoice(choice: ThemeChoice, from?: Element): void {
    try {
        if (choice === 'auto') localStorage.removeItem('theme');
        else localStorage.setItem('theme', choice);
    } catch {
        // A closed storage (private window) still switches this page.
    }
    reveal(() => draw(choice), from);
}

/** Follow the device's night mode while the choice is «مثل گوشی». Called once at start. */
export function followDeviceTheme(): void {
    night().addEventListener('change', () => themeChoice() === 'auto' && draw('auto'));
}

/** Put the clinic's colours (the server's CSS from shared/theme.ts) in the page, after a switch of clinic too. */
export function setClinicColours(css: string): void {
    let style = document.getElementById('clinic-theme');
    if (!style) {
        style = document.createElement('style');
        style.id = 'clinic-theme';
        document.head.appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
}
