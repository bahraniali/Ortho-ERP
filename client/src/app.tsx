/**
 * The client's entry: finds each Inertia page's file (the app's own or a plugin's), wraps it in the error boundary
 * and starts the app.
 */
import './app.css';
import './lib/route';
import { createInertiaApp, router } from '@inertiajs/react';
import type { ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import ErrorBoundary from './Components/ErrorBoundary';
import { isSetupScreen } from './lib/chunks';
import { keepPlace } from './lib/keepPlace';
import { watchBusyButtons } from './lib/busy';
import { startPageTiming } from './lib/timing';
import { setMoneyUnit } from './lib/format';
import { followDeviceTheme, setClinicColours } from './lib/theme';
import { followClinicOfTab } from './lib/clinicTab';
import type { ScopeAuth } from './lib/offline/boot';

const pages = import.meta.glob<{ default: ComponentType }>('./Pages/**/*.tsx');
// A plugin's pages live in its own folder and are named `plugins/<key>/<Page>` (decisions/0354).
const pluginPages = import.meta.glob<{ default: ComponentType }>('./plugins/*/Pages/**/*.tsx');

/** The file of an Inertia page name: the app's own under Pages/, a plugin's under plugins/<key>/Pages/. */
function pageFile(name: string): (() => Promise<{ default: ComponentType }>) | undefined {
    const plugin = /^plugins\/([a-z][a-z0-9_]*)\/(.+)$/.exec(name);
    return plugin ? pluginPages[`./plugins/${plugin[1]}/Pages/${plugin[2]}.tsx`] : pages[`./Pages/${name}.tsx`];
}

createInertiaApp({
    title: (title) => {
        const app = document.querySelector('title')?.dataset.app ?? 'ارتو کلینیک';
        return title ? `${title} | ${app}` : app;
    },
    resolve: async (name) => {
        const page = pageFile(name);
        if (!page) throw new Error(`Page not found: ${name}`);
        return page();
    },
    setup({ el, App, props }) {
        setMoneyUnit(props.initialPage.props.moneyUnit);
        // Before the new page renders, so its amounts read in the clinic's unit (decisions/0074).
        router.on('success', (event) => setMoneyUnit(event.detail.page.props.moneyUnit));
        // The clinic's colours follow a switch of clinic without a full reload (decisions/0284).
        router.on('success', (event) => setClinicColours((event.detail.page.props as { brand?: { css?: string } | null }).brand?.css ?? ''));
        // Each write says which clinic its tab shows; another tab's switch then cannot misplace it (decisions/0388).
        followClinicOfTab(props.initialPage.props);
        followDeviceTheme();
        // Every button that sends something shows busy the same way and cannot send twice (lib/busy.ts).
        watchBusyButtons();
        createRoot(el).render(<ErrorBoundary full><App {...props} /></ErrorBoundary>);
        startPageTiming(props.initialPage.component);
        startOfflineLater(props.initialPage.component, props.initialPage.props.auth as ScopeAuth | null);
    },
    progress: { color: 'var(--color-brand-600)', delay: 150 },
    // An action that comes back to the same page keeps the person's place on it (lib/keepPlace.ts).
    defaults: { visitOptions: keepPlace },
});

/** Fetches the rarely used screens' file once the first page has shown, while the network is idle. */
function preloadSetupScreens(): void {
    const first = Object.keys(pages).find(isSetupScreen);
    if (!first) return;
    const later = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 2000));
    later(() => {
        void pages[first]().catch(() => undefined);
        // The tooth pickers' chart (decisions/0322), so a session's teeth field draws at once.
        void import('./Components/odontogram/ChartPicture').catch(() => undefined);
    });
}
if (document.readyState === 'complete') preloadSetupScreens();
else window.addEventListener('load', preloadSetupScreens, { once: true });

/**
 * The offline «امروز» (decisions/0349): its worker and the copy's guard start once the first page has shown and the
 * browser is idle, from the background file, so neither the first load nor a page change waits for them.
 */
function startOfflineLater(component: string, auth: ScopeAuth | null): void {
    const later = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 2000));
    const start = () => later(() => void import('./lib/offline/boot').then((m) => m.startOffline(component, auth)).catch(() => undefined));
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
}
