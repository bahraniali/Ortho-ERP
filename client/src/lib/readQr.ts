/**
 * Read a cover sheet's QR from a picture in the inbox (phase 3.6, decisions/0069), in this browser:
 * the browser decodes the picture and jsQR finds the code in its pixels. The reader is a file of its
 * own (lib/chunks.ts `qr`), fetched the first time a page reads a scan.
 * PDFs are not read here (their pages would need a PDF renderer); their code is typed from the sheet.
 * Never: send the picture anywhere to read it.
 */

/** The largest side a scan is read at: a sheet's QR is big, and a full 600-dpi page is slow to scan. */
const MAX_SIDE = 1600;

/** The QR text of a picture at `url` that starts with `prefix`, or null when there is none. */
export async function readQr(url: string, prefix: string): Promise<string | null> {
    try {
        const [{ default: jsQR }, blob] = await Promise.all([import('jsqr'), fetch(url, { credentials: 'same-origin' }).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))]);
        const bitmap = await createImageBitmap(blob);
        const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
        const w = Math.max(1, Math.round(bitmap.width * scale));
        const h = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return null;
        ctx.drawImage(bitmap, 0, 0, w, h);
        const found = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        return found?.data.startsWith(prefix) ? found.data : null;
    } catch {
        return null;
    }
}
