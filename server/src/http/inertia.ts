import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import { config } from '../config.js';
import { coreSignInEnabled, coreSmsAvailable } from '../domain/identity/coreSignIn.js';
import { NO_MODULES } from '../domain/app/modules.js';
import { deploymentProp } from '../domain/edition/status.js';
import { smsEnabled } from '../domain/identity/sms.js';
import { labEnabled } from '../domain/lab/client.js';
import { escapeHtml } from '../lib/text.js';
import { isPreloadedFontFile } from '../lib/uiFont.js';
import { requestCoreBilling, requestMoneyUnit, requestBranches, requestSimpleMenu, requestModules } from './requestClinic.js';
import { unreadCount } from '../domain/notifications/notify.js';
import { overdueCount } from '../domain/tasks/tasks.js';
import { attendanceOn } from '../domain/attendance/settings.js';
import { hearsCalls } from '../domain/devices/calls.js';
import { canPlaceCalls } from '../domain/telephony/settings.js';
import { clinicBrand } from '../domain/clinic/appearance.js';
import { NO_PLUGIN_MENUS, pluginMenus } from '../plugins/menus.js';
import { PAGE_DAY, PAGE_NIGHT } from '../../../shared/theme.js';
import { uiThemeAttr, uiThemeCss } from '../lib/uiTheme.js';
import { routeTable } from './routeTable.js';
import type { Flash } from './types.js';

/**
 * The Inertia.js server protocol (v2): first visits get an HTML shell with the page object;
 * Inertia visits get the page object as JSON.
 */
interface ManifestChunk {
    file: string;
    name?: string;
    css?: string[];
    imports?: string[];
    assets?: string[];
}

let manifestCache: { version: string; manifest: Record<string, ManifestChunk> } | null = null;
let devMode = false;

export function setInertiaDev(on: boolean): void {
    devMode = on;
}

function manifest() {
    if (manifestCache && !devMode) return manifestCache;
    const file = path.join(config.clientDir, '.vite', 'manifest.json');
    if (!existsSync(file)) return (manifestCache = { version: 'dev', manifest: {} });
    const raw = readFileSync(file, 'utf8');
    manifestCache = { version: createHash('md5').update(raw).digest('hex'), manifest: JSON.parse(raw) };
    return manifestCache;
}

export const assetVersion = () => manifest().version;

const ENTRY = 'src/app.tsx';

/**
 * Preload tags for the build's named chunks (client/src/lib/chunks.ts), for a page whose component lives in one of
 * them: the manifest does not name a manual chunk's pages, so the shell names the chunk itself.
 */
function chunkTags(names: string[]): string {
    if (devMode) return '';
    const chunks = Object.values(manifest().manifest).filter((c) => c.name && names.includes(c.name) && c.file.endsWith('.js'));
    return chunks.flatMap((c) => [...(c.css ?? []).map((f) => `<link rel="stylesheet" href="/${f}">`), `<link rel="modulepreload" href="/${c.file}">`]).join('\n');
}

function assetTags(nonce: string, component?: string): string {
    if (devMode) {
        return [
            `<script type="module" nonce="${nonce}">import RefreshRuntime from "/@react-refresh";RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>(t)=>t;window.__vite_plugin_react_preamble_installed__=true;</script>`,
            `<script type="module" src="/@vite/client" nonce="${nonce}"></script>`,
            `<script type="module" src="/${ENTRY}" nonce="${nonce}"></script>`,
        ].join('\n');
    }
    const m = manifest().manifest;
    const entry = m[ENTRY];
    if (!entry) return '<!-- client build missing: run npm run build -->';
    const css = new Set<string>();
    const seen = new Set<string>();
    const walk = (key: string) => {
        if (seen.has(key)) return;
        seen.add(key);
        const c = m[key];
        c?.css?.forEach((f) => css.add(f));
        c?.imports?.forEach(walk);
    };
    walk(ENTRY);
    const page = component ? `src/Pages/${component}.tsx` : '';
    if (m[page]) walk(page);
    const preload = [...seen].filter((k) => k !== ENTRY && m[k]?.file).map((k) => m[k].file);
    // Only the active family (Ortho Core's UI_FONT): the browser never downloads the other one.
    const fonts = (entry.assets ?? []).filter((f) => isPreloadedFontFile(config.uiFont, f));
    return [
        ...fonts.map((f) => `<link rel="preload" as="font" type="font/woff2" href="/${f}" crossorigin>`),
        ...[...css].map((f) => `<link rel="stylesheet" href="/${f}">`),
        `<script type="module" src="/${entry.file}" nonce="${nonce}"></script>`,
        ...preload.map((f) => `<link rel="modulepreload" href="/${f}">`),
    ].join('\n');
}

export function flash(req: Request, values: Flash): void {
    req.session.flash = { ...(req.session.flash ?? {}), ...values };
}

/** Props every page receives. Consumes the flash and the validation errors. */
async function shared(req: Request): Promise<Record<string, unknown>> {
    const user = req.authUser;
    const fl = req.session?.flash ?? {};
    const errors = req.session?.errors ?? {};
    if (req.session) {
        delete req.session.flash;
        delete req.session.errors;
    }
    return {
        appName: config.appName,
        auth: user
            ? {
                  user: { id: user.id, name: user.name, mobile: user.mobile, isPlatformAdmin: user.isPlatformAdmin },
                  clinic: user.clinic ? { id: user.clinic.clinicId, name: user.clinic.clinicName, role: user.clinic.role, staffId: user.clinic.staffId, isClinician: user.clinic.isClinician, isProvider: user.clinic.isProvider } : null,
                  memberships: user.memberships.map((m) => ({ id: m.clinicId, name: m.clinicName, role: m.role })),
                  permissions: [...user.permissions],
              }
            : null,
        // With sign-in through Core, codes are Core's: offered unless Core said its SMS is off.
        sms: coreSignInEnabled() ? coreSmsAvailable() : smsEnabled(),
        // «ساخت مطب» for a guest with an invite code needs Core's sign-in API (decisions/0031).
        coreSignIn: coreSignInEnabled(),
        lab: labEnabled(),
        // Both from one read of the clinic's row per request (http/requestClinic.ts).
        modules: user?.clinic ? await requestModules(req) : NO_MODULES,
        // The clinic pays through its wallet in Ortho Core (modules, packages, the app per patient); the lab's own packages are hidden.
        coreBilling: user?.clinic ? await requestCoreBilling(req) : false,
        // Display and input only; amounts travel in rials (decisions/0074).
        moneyUnit: user?.clinic ? await requestMoneyUnit(req) : 'toman',
        // A small practice's menu shows only the daily screens (decisions/0126).
        simpleMenu: user?.clinic ? await requestSimpleMenu(req) : false,
        // The practice's branches of dentistry; orthodontic screens show only with `ortho` (decisions/0280).
        branches: user?.clinic ? await requestBranches(req) : [],
        // The menu's «اعلان‌ها» badge (decisions/0101): one indexed count per page.
        unreadNotifications: user?.clinic?.staffId ? await unreadCount(user.clinic.clinicId, user.clinic.staffId) : 0,
        // «کارهای من»'s red badge in the menu and the phone's bottom bar (decisions/0300): one indexed count per page.
        overdueTasks: user?.clinic && user.can('tasks.view') ? await overdueCount(user) : 0,
        // The page listens for calls only where a phone system reports them and the person sees patients (decisions/0122).
        callerId: user?.clinic && user.can('patients.view') ? await hearsCalls(user.clinic.clinicId) : false,
        // «تماس» dials through Telefonchy where the clinic is connected and this person has an extension (decisions/0139).
        canCall: user?.clinic && user.can('patients.view') ? await canPlaceCalls(user.clinic.clinicId, user.clinic.staffId) : false,
        // Edition and clinic mode (decisions/0358): the desktop pages, a mirror's read-only banner, a clinic on hold.
        deployment: await deploymentProp(user?.clinic?.clinicId ?? null),
        // «حضور و غیاب» in the menu only once the clinic switched it on (decisions/0336).
        attendance: user?.clinic?.staffId ? await attendanceOn(user.clinic.clinicId) : false,
        // The plugins' menu items and settings screens this person sees (decisions/0354).
        plugins: user?.clinic ? await pluginMenus(req) : NO_PLUGIN_MENUS,
        // The clinic's logo for the top bar (decisions/0282): ids of images served at /clinic-images/:image.
        brand: user?.clinic ? await clinicBrand(user.clinic.clinicId) : null,
        portal: req.portal ? { mobile: req.portal.mobile, clinic: { id: req.portal.clinicId, name: req.portal.clinicName } } : null,
        flash: { success: fl.success ?? null, error: fl.error ?? null, otp_sent: fl.otp_sent ?? null, letter_code: fl.letter_code ?? null, device_key: fl.device_key ?? null, undo: fl.undo ?? null },
        errors,
    };
}

type Props = Record<string, unknown>;

/**
 * Whether this request is an Inertia partial reload of `component` (a page already open asking for some of its
 * props again). A page uses it to skip what only a real opening does, such as auditing `patient.viewed`.
 */
export function isPartialReload(req: Request, component: string): boolean {
    return req.get('X-Inertia-Partial-Component') === component && !!(req.get('X-Inertia-Partial-Data') || req.get('X-Inertia-Partial-Except'));
}

/**
 * Resolve lazily-built props (functions), honouring partial reloads. The lazy props run at once, not one after
 * another: they are independent reads, and a page of thirty of them waited for each in turn (review 2026-11-15).
 */
async function resolveProps(req: Request, component: string, props: Props): Promise<Props> {
    const only = req.get('X-Inertia-Partial-Data');
    const except = req.get('X-Inertia-Partial-Except');
    let keys = Object.keys(props);
    if (isPartialReload(req, component)) {
        if (only) {
            const want = new Set(only.split(','));
            keys = keys.filter((k) => want.has(k) || k === 'errors');
        }
        if (except) {
            const drop = new Set(except.split(','));
            keys = keys.filter((k) => !drop.has(k));
        }
    }
    const values = await Promise.all(keys.map((k) => {
        const v = props[k];
        return typeof v === 'function' ? (v as () => unknown)() : v;
    }));
    return Object.fromEntries(keys.map((k, i) => [k, values[i]]));
}

function encodePage(page: unknown): string {
    return JSON.stringify(page, (_k, v) => (v instanceof Date ? v.toISOString() : v));
}

export async function render(req: Request, res: Response, component: string, props: Props = {}, status = 200): Promise<void> {
    const all = { ...(await shared(req)), ...props };
    const page = { component, props: await resolveProps(req, component, all), url: req.originalUrl, version: assetVersion(), clearHistory: false, encryptHistory: false };
    res.vary('X-Inertia');
    if (req.get('X-Inertia')) {
        res.status(status).set('X-Inertia', 'true').type('application/json').send(encodePage(page));
        return;
    }
    res.status(status).type('html').send(htmlDocument(req, page, all.brand));
}

/**
 * The HTML shell of a page that carries nobody's data: no shared props (no signed-in person, clinic, menu counts or
 * colours, no props). For the offline «امروز» the service worker keeps (decisions/0349): the copy it caches must
 * hold no patient or staff data. `url` is the address the page claims, so a reload asks for that page again;
 * `chunk` is the build chunk that holds the component, preloaded so the worker caches it with the shell.
 */
export function renderShell(req: Request, res: Response, shell: { component: string; url: string; chunk: string }): void {
    const page = { component: shell.component, props: { appName: config.appName, auth: null, errors: {} }, url: shell.url, version: assetVersion(), clearHistory: false, encryptHistory: false };
    res.type('html').send(htmlDocument(req, page, null, chunkTags([shell.chunk])));
}

/**
 * The first visit's HTML: the page object in #app and the build's tags for its component. `<html>` carries Ortho Core's
 * font (`data-font`) and palette (`data-palette`, decisions/0385), so the first paint already has both; a custom colour
 * from Core (decisions/0394) is `data-palette="custom"` with its scale in #ui-theme; the clinic's own colours
 * (#clinic-theme, sent after it) are drawn over either.
 */
function htmlDocument(req: Request, page: { component: string }, brand: unknown, extraTags = ''): string {
    const title = escapeHtml(config.appName);
    return `<!DOCTYPE html>
<html lang="fa" dir="rtl" data-font="${config.uiFont}" data-palette="${uiThemeAttr(config.uiTheme)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="${PAGE_DAY}">
<title data-app="${title}">${title}</title>
<script nonce="${req.cspNonce}">${THEME_BOOT}</script>
<style id="ui-theme">${uiThemeCss(config.uiTheme)}</style>
${themeStyle(brand)}
<script nonce="${req.cspNonce}">window.__ROUTES__=${JSON.stringify(routeTable()).replace(/</g, '\\u003c')};</script>
${assetTags(req.cspNonce, page.component)}
${extraTags}
</head>
<body class="antialiased">
<div id="app" data-page="${escapeHtml(encodePage(page))}"></div>
</body>
</html>`;
}

/**
 * Day or night before the page draws (decisions/0284): the person's choice from this browser (`localStorage.theme`:
 * light, dark, or nothing for «مثل گوشی»), else the device's. At night the phone's status bar (<meta theme-color>,
 * owner's decisions 2026-11-15) takes the night page's colour too, so the bar does not glare above a dark page.
 * Kept in step with client/src/lib/theme.ts.
 */
const THEME_BOOT = `try{var t=localStorage.getItem('theme');if(t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.dataset.theme='dark';document.querySelector('meta[name=theme-color]').content='${PAGE_NIGHT}'}}catch(e){}`;

/** The clinic's colours as a <style> (shared/theme.ts); its values are only checked `#rrggbb`, `<` escaped all the same. */
function themeStyle(brand: unknown): string {
    const css = (brand as { css?: string } | null)?.css ?? '';
    return `<style id="clinic-theme">${css.replace(/</g, '\\3c ')}</style>`;
}

/** Redirect; non-GET Inertia visits get 303 so the browser follows with GET. */
export function redirect(req: Request, res: Response, url: string): void {
    res.redirect(req.method === 'GET' ? 302 : 303, url);
}

/**
 * Send the browser to another site (the payment gateway, the patient app). An Inertia visit is an
 * XHR that cannot follow a redirect to another origin, so it gets Inertia's 409 with
 * X-Inertia-Location and does a full visit; a plain request gets 302 (GET) or 303.
 */
export function away(req: Request, res: Response, url: string): void {
    if (req.get('X-Inertia')) return void res.status(409).set('X-Inertia-Location', url).end();
    res.redirect(req.method === 'GET' ? 302 : 303, url);
}

/**
 * The referring page when it is ours, else `fallback`. The session no longer remembers the last
 * page: writing it made every navigation a session write, and browsers send a same-origin Referer
 * (Referrer-Policy same-origin) on every Inertia visit and form post (decisions/0029).
 */
export function back(req: Request, res: Response, fallback = '/'): void {
    let target = fallback;
    const ref = req.get('Referer');
    if (ref) {
        try {
            const u = new URL(ref);
            // A path like "//evil.example/" would leave as a protocol-relative Location (security audit 2026-11-09).
            if (u.host === req.get('host') && !/^\/[\\/]/.test(u.pathname)) target = u.pathname + u.search;
        } catch {
            // a malformed Referer: use the fallback
        }
    }
    redirect(req, res, target);
}

/** Did the client ask for JSON rather than a page? */
export function expectsJson(req: Request): boolean {
    if (req.get('X-Inertia')) return false;
    return req.xhr || (req.get('Accept') ?? '').includes('json');
}
