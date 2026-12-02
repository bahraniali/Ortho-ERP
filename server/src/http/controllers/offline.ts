/**
 * «امروز» without internet (decisions/0349, owner's decision 2026-11-15, after the 2026 shutdown of 70+ days): the
 * service worker at /sw.js and the empty page shell at /offline it keeps for when the network is down.
 *
 * Rules: the worker caches only the shell (no one's data: renderShell) and the build files that shell names; it
 * never caches /api, JSON or any other page's HTML, and answers a navigation from the cache only when the network
 * itself failed. The board's data never passes through here: the page keeps it encrypted on the phone
 * (client/src/lib/offline). Read-only: nothing here or in the offline page writes; booking offline stays off (risk of
 * double booking, same decision).
 * Never: cache a response that carries patient data, or serve a cached page while the server can answer.
 */
import type { Request, Response } from 'express';
import { assetVersion, redirect, renderShell } from '../inertia.js';
import { route } from '../routeTable.js';

/** Where the shell lives; also the worker's cache key for it. */
export const SHELL_PATH = '/offline';

/**
 * The service worker. Its cache is named after the build (`assetVersion`), so a release drops the old shell and
 * files on activation. Precaches the shell (fetched without cookies, so it can never carry a session's data) and
 * every /assets/ file its HTML names; then:
 * - a page navigation goes to the network, and only when that fails is the shell drawn (the offline «امروز»);
 * - an /assets/ file is answered from the cache when it is there (hashed names never change), else the network;
 * - everything else (/api, Inertia's JSON, uploads, other origins, writes) is not touched at all.
 * Patient portal pages (/portal) never fall back to the staff shell.
 */
export function serviceWorkerScript(version: string): string {
    return `'use strict';
const CACHE = 'ortho-shell-' + ${JSON.stringify(version)};
const SHELL = ${JSON.stringify(SHELL_PATH)};
self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        const shell = await fetch(SHELL, { credentials: 'omit', cache: 'no-store' });
        if (!shell.ok) throw new Error('shell ' + shell.status);
        const html = await shell.clone().text();
        const files = [...new Set([...html.matchAll(/(?:href|src)="(\\/assets\\/[^"]+)"/g)].map((m) => m[1]))];
        await cache.addAll(files);
        await cache.put(SHELL, shell);
        await self.skipWaiting();
    })());
});
self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) if (key.startsWith('ortho-shell-') && key !== CACHE) await caches.delete(key);
        await self.clients.claim();
    })());
});
self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (request.mode === 'navigate') {
        if (url.pathname.startsWith('/portal')) return;
        event.respondWith(fetch(request).catch(async () => (await caches.match(SHELL, { cacheName: CACHE })) || Response.error()));
        return;
    }
    if (url.pathname.startsWith('/assets/')) {
        event.respondWith(caches.match(request, { cacheName: CACHE }).then((hit) => hit || fetch(request)));
    }
});
`;
}

/**
 * GET /sw.js: the service worker, never cached by the browser's HTTP cache so a release reaches it on the next
 * check. No side effects.
 */
export function worker(_req: Request, res: Response): void {
    res.set('Cache-Control', 'no-cache').type('application/javascript').send(serviceWorkerScript(assetVersion()));
}

/**
 * GET /offline: the offline «امروز»'s empty shell (page OfflineToday), which the worker fetches without cookies and
 * keeps; the page is in the build's background `setup` chunk (client/src/lib/chunks.ts). Someone signed in who opens the address while online is sent to the real «امروز» instead.
 */
export function shell(req: Request, res: Response): void {
    if (req.authUser) return redirect(req, res, route('today'));
    res.set('Cache-Control', 'no-store');
    renderShell(req, res, { component: 'OfflineToday', url: route('today'), chunk: 'setup' });
}
