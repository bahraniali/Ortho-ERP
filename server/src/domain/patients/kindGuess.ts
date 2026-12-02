/**
 * The guessed kind of a file that reaches «مدارک بی‌پرونده» without a person choosing it (phase 11.5,
 * decisions/0120): the shared rules (shared/kindGuess.ts) applied to the file's name and to traits
 * measured on a 64-pixel copy of the picture, on this server.
 *
 * Rules: a guess only pre-fills the kind a person confirms on filing; a picture that cannot be read
 * gives no guess, never an error, so an upload is never refused for it.
 * Never: send the file anywhere, or keep the small copy.
 */
import { loadSharp } from '../../connector/index.js';
import { logger } from '../../lib/logger.js';
import { pickKind, type PictureTraits } from '../../../../shared/kindGuess.js';

/** The guessed kind among `offered`, or null. */
export async function guessFileKind(offered: string[], file: { name: string; mime: string; bytes: Buffer }): Promise<string | null> {
    const traits = file.mime.startsWith('image/') ? await traitsOf(file.bytes) : null;
    return pickKind(offered, file, traits);
}

/** Shape, saturation and brightness of a picture, as the browser measures them (client/src/lib/guessKind.ts). */
export async function traitsOf(bytes: Buffer): Promise<PictureTraits | null> {
    try {
        const sharp = await loadSharp();
        const { data, info } = await sharp(bytes, { failOn: 'none', limitInputPixels: 80_000_000 }).rotate().resize({ width: 64 }).raw().toBuffer({ resolveWithObject: true });
        const step = info.channels;
        let sat = 0;
        let light = 0;
        for (let i = 0; i < data.length; i += step) {
            const [r, g, b] = step >= 3 ? [data[i], data[i + 1], data[i + 2]] : [data[i], data[i], data[i]];
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            sat += max === 0 ? 0 : (max - min) / max;
            light += max / 255;
        }
        const n = data.length / step;
        return { ratio: info.width / info.height, saturation: sat / n, brightness: light / n };
    } catch (err) {
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'could not measure a picture for its kind; no guess');
        return null;
    }
}
