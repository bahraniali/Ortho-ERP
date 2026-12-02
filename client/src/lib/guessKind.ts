/**
 * A first guess of a document's kind for the multi-file upload (phase 3.2, decisions/0065): from the
 * file name, then from simple traits of the picture (shape, colour, brightness). It is only a
 * pre-filled choice the person confirms or changes; nothing is filed on a guess (owner's decision
 * 2026-10-27: per-type slots plus a guessed type the user confirms; image recognition after alpha).
 * The rules are shared with the server (shared/kindGuess.ts); this file only measures the picture.
 * Never: send the file anywhere to guess; the picture is read in this browser only.
 */
import { pickKind, type PictureTraits } from '../../../shared/kindGuess';

/** Measure a picture in the browser: a 64-pixel-wide copy is plenty for these traits. */
async function traitsOf(file: File): Promise<PictureTraits | null> {
    try {
        const bitmap = await createImageBitmap(file);
        const w = 64;
        const h = Math.max(1, Math.round((bitmap.height / bitmap.width) * w));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(bitmap, 0, 0, w, h);
        const px = ctx.getImageData(0, 0, w, h).data;
        let sat = 0;
        let light = 0;
        for (let i = 0; i < px.length; i += 4) {
            const max = Math.max(px[i], px[i + 1], px[i + 2]);
            const min = Math.min(px[i], px[i + 1], px[i + 2]);
            sat += max === 0 ? 0 : (max - min) / max;
            light += max / 255;
        }
        const n = px.length / 4;
        return { ratio: bitmap.width / bitmap.height, saturation: sat / n, brightness: light / n };
    } catch {
        return null;
    }
}

/**
 * The guessed kind of one file, among the kinds the clinic offers (`offered`); «سایر» when nothing
 * fits. A PDF without a telling name is taken for a letter.
 */
export async function guessKind(file: File, offered: string[]): Promise<string> {
    const traits = file.type.startsWith('image/') ? await traitsOf(file) : null;
    const mime = file.type || (file.name.toLowerCase().endsWith('.stl') ? 'model/stl' : '');
    return pickKind(offered, { name: file.name, mime }, traits) ?? (offered.includes('other') ? 'other' : offered[0]);
}
