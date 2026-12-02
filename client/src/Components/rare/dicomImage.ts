/**
 * Reading a DICOM radiograph for the scan viewer (phase 11.4, decisions/0119): its size, pixel
 * spacing, default window and the pixels of its first frame, and drawing them at a window/level.
 *
 * Rules: only uncompressed little-endian files are drawn (implicit or explicit VR), which is what
 * panoramic and cephalometric machines export by default; a compressed file is refused with a reason,
 * so the viewer offers the download instead of a wrong picture. Nothing here changes the file.
 * Never: send the file anywhere, or guess a spacing the file does not state (no spacing, no mm).
 */
import type { DataSet } from 'dicom-parser';

/** Transfer syntaxes drawn here: implicit and explicit VR little endian. */
const UNCOMPRESSED = new Set(['1.2.840.10008.1.2', '1.2.840.10008.1.2.1']);

/** A frame ready to draw. */
export interface DicomImage {
    rows: number;
    columns: number;
    /** Millimetres per pixel, [row, column], or null when the file does not say. */
    spacing: [number, number] | null;
    /** The file's window, or one spanning its values. */
    center: number;
    width: number;
    /** MONOCHROME1 shows high values dark. */
    inverted: boolean;
    /** Grey values after rescale, or RGB triplets when `rgb`. */
    pixels: Float32Array | Uint8Array;
    rgb: boolean;
    /** The lowest and highest grey value, for the window's sliders. */
    min: number;
    max: number;
}

/** Why a file cannot be drawn, in words for the person. */
export class DicomRefusal extends Error {}

const num = (ds: DataSet, tag: string, i = 0): number | undefined => {
    const v = ds.string(tag)?.split('\\')[i];
    const n = v === undefined || v.trim() === '' ? NaN : Number(v);
    return Number.isFinite(n) ? n : undefined;
};

/** Parse a DICOM file's first frame. Throws DicomRefusal for a compressed or unsupported one. */
export async function readDicom(bytes: ArrayBuffer): Promise<DicomImage> {
    // A UMD package: the build may hand its exports as `default` or by name.
    const mod: typeof import('dicom-parser') & { default?: typeof import('dicom-parser') } = await import('dicom-parser');
    const { parseDicom } = mod.default ?? mod;
    const data = new Uint8Array(bytes);
    const ds = parseDicom(data);
    const syntax = ds.string('x00020010')?.trim() ?? '1.2.840.10008.1.2';
    if (!UNCOMPRESSED.has(syntax)) throw new DicomRefusal('این فایل DICOM فشرده است و در مرورگر نمایش داده نمی‌شود؛ آن را دانلود کنید و در نرم‌افزار دستگاه ببینید.');
    const element = ds.elements.x7fe00010;
    if (!element) throw new DicomRefusal('این فایل DICOM تصویر ندارد.');
    const rows = ds.uint16('x00280010') ?? 0;
    const columns = ds.uint16('x00280011') ?? 0;
    const bits = ds.uint16('x00280100') ?? 16;
    const samples = ds.uint16('x00280002') ?? 1;
    const signed = ds.uint16('x00280103') === 1;
    const photometric = ds.string('x00280004')?.trim() ?? 'MONOCHROME2';
    if (!rows || !columns) throw new DicomRefusal('اندازهٔ تصویر در فایل نیست.');
    const count = rows * columns * samples;
    const offset = data.byteOffset + element.dataOffset;
    if (samples === 3 && bits === 8) {
        if (ds.uint16('x00280006') === 1) throw new DicomRefusal('این چیدمان رنگی DICOM پشتیبانی نمی‌شود.');
        return { rows, columns, spacing: spacingOf(ds), center: 128, width: 256, inverted: false, pixels: new Uint8Array(data.buffer, offset, count), rgb: true, min: 0, max: 255 };
    }
    if (samples !== 1 || (bits !== 8 && bits !== 16)) throw new DicomRefusal('این نوع تصویر DICOM پشتیبانی نمی‌شود.');
    const raw = bits === 8
        ? new Uint8Array(data.buffer, offset, count)
        // A copy keeps the 16-bit view aligned whatever the element's offset.
        : signed ? new Int16Array(data.buffer.slice(offset, offset + count * 2)) : new Uint16Array(data.buffer.slice(offset, offset + count * 2));
    const slope = num(ds, 'x00281053') ?? 1;
    const intercept = num(ds, 'x00281052') ?? 0;
    const pixels = new Float32Array(count);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < count; i++) {
        const v = raw[i] * slope + intercept;
        pixels[i] = v;
        if (v < min) min = v;
        if (v > max) max = v;
    }
    const width = num(ds, 'x00281051') ?? Math.max(max - min, 1);
    const center = num(ds, 'x00281050') ?? (min + max) / 2;
    return { rows, columns, spacing: spacingOf(ds), center, width, inverted: photometric === 'MONOCHROME1', pixels, rgb: false, min, max };
}

/** PixelSpacing, else the detector's ImagerPixelSpacing (radiographs often carry only that one). */
function spacingOf(ds: DataSet): [number, number] | null {
    for (const tag of ['x00280030', 'x00181164']) {
        const r = num(ds, tag, 0);
        const c = num(ds, tag, 1);
        if (r && c) return [r, c];
    }
    return null;
}

/** Draw the frame at a window (center, width) into RGBA pixels; `invert` flips it once more. */
export function paint(img: DicomImage, center: number, width: number, invert: boolean): ImageData {
    const out = new ImageData(img.columns, img.rows);
    const px = out.data;
    if (img.rgb) {
        for (let i = 0, j = 0; j < px.length; i += 3, j += 4) {
            px[j] = img.pixels[i];
            px[j + 1] = img.pixels[i + 1];
            px[j + 2] = img.pixels[i + 2];
            px[j + 3] = 255;
        }
        return out;
    }
    const low = center - width / 2;
    const flip = img.inverted !== invert;
    for (let i = 0, j = 0; i < img.pixels.length; i++, j += 4) {
        let g = ((img.pixels[i] - low) / width) * 255;
        g = g < 0 ? 0 : g > 255 ? 255 : g;
        if (flip) g = 255 - g;
        px[j] = px[j + 1] = px[j + 2] = g;
        px[j + 3] = 255;
    }
    return out;
}

/** A ruler's length in mm from two pixel points, or null when the file states no spacing. */
export function lengthMm(a: number[], b: number[], spacing: [number, number] | null): number | null {
    if (!spacing) return null;
    const dy = (b[1] - a[1]) * spacing[0];
    const dx = (b[0] - a[0]) * spacing[1];
    return Math.round(Math.hypot(dx, dy) * 10) / 10;
}
