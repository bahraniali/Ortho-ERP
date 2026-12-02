/**
 * «سرور مطب» (docs/desktop/contract.md §13.2, decisions/0368): what the clinic's other PCs need to
 * connect to this server on the LAN: its addresses, the CA fingerprint the shell pins (shown
 * grouped and by its first 16 characters, the short code the shell and trust-server.ps1 ask for) and the QR of the
 * connect link. Also the CA certificate itself, served without sign-in so a new PC can fetch it
 * before it trusts anything; it is public by nature (the private key never leaves TLS_DIR).
 *
 * Desktop edition only: on the cloud the page answers 404 and the certificate route has nothing to
 * serve. Never shows patient data or secrets.
 */
import type { NextFunction, Request, Response } from 'express';
import qrcode from 'qrcode-generator';
import { config } from '../../../config.js';
import { isDesktop, serverId } from '../../../domain/edition/edition.js';
import { connectLink, groupFingerprint, lanAddresses, lanCaCertificate, lanCaFingerprint } from '../../../domain/system/lan.js';
import { HttpError } from '../../../lib/errors.js';
import { render } from '../../inertia.js';

/** Middleware: 404 outside the desktop edition, so the page does not exist on the cloud. */
export function desktopOnly(_req: Request, _res: Response, next: NextFunction): void {
    next(isDesktop() ? undefined : new HttpError(404));
}

/** GET /settings/server — the page; `settings.manage`. */
export async function show(req: Request, res: Response) {
    const fingerprint = lanCaFingerprint();
    const scheme = config.desktop.lanTls ? 'https' : 'http';
    const addresses = lanAddresses().map((ip) => `${scheme}://${ip}:${config.port}`);
    const link = fingerprint && addresses[0] ? connectLink({ url: addresses[0], fingerprint, serverId: serverId() }) : null;
    await render(req, res, 'Settings/Server', {
        addresses,
        tls: config.desktop.lanTls,
        fingerprint: fingerprint ? { grouped: groupFingerprint(fingerprint), short: groupFingerprint(fingerprint.slice(0, 16)) } : null,
        link,
        qr: link ? qrDataUrl(link) : null,
        serverId: serverId(),
        version: config.version,
    });
}

/** GET /api/desktop/v1/ca.crt — the LAN CA certificate (PEM), no auth; 404 before it exists. */
export function caCertificate(_req: Request, res: Response) {
    const pem = lanCaCertificate();
    if (!pem) {
        res.status(404).json({ error: 'no_certificate' });
        return;
    }
    res.set({ 'Content-Type': 'application/x-pem-file', 'Content-Disposition': 'attachment; filename="ortho-clinic-ca.crt"', 'Cache-Control': 'no-store' }).send(pem);
}

function qrDataUrl(text: string): string {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return `data:image/svg+xml;base64,${Buffer.from(qr.createSvgTag({ cellSize: 5, margin: 16, scalable: true })).toString('base64')}`;
}
