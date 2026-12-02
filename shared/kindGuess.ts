/**
 * The first guess of a document's kind (decisions/0065, and for «مدارک بی‌پرونده» decisions/0120):
 * from the file name, then from simple traits of the picture (shape, colour, brightness). Used by the
 * browser's multi-file upload (client/src/lib/guessKind.ts) and by the server for files that reach the
 * inbox without a person (the bridge's folder, a ZIP), so both guess alike.
 *
 * Rules: a guess is only a pre-filled choice a person confirms or changes; nothing is filed on it
 * (owner's decision 2026-10-27). Pure functions: no I/O.
 * Never: send the file anywhere to guess.
 */

/** Words in a file name, Persian or English, and the kind each points at. First match wins. */
const NAME_RULES: Array<[RegExp, string]> = [
    [/opg|pano|پانو|او ?پی ?جی/i, 'opg'],
    [/cbct|سی ?بی ?سی ?تی/i, 'cbct'],
    [/ceph.?pa|pa.?ceph/i, 'ceph_pa'],
    [/ceph|(^|[^a-z])lat([^a-z]|$)|سفالو|لترال/i, 'ceph'],
    [/hand|wrist|مچ/i, 'hand_wrist'],
    [/peri|bitewing|پری ?اپیکال|بایت/i, 'periapical'],
    // Not a bare "scan": document scanners name every page Scan_0001 (decisions/0120).
    [/\.stl$|intra.?oral.?scan|itero|trios|اسکن ?(داخل ?)?دهان/i, 'scan'],
    [/consent|رضایت/i, 'consent'],
    [/contract|قرارداد/i, 'contract'],
    [/referr|ارجاع|نامه/i, 'referral_in'],
    [/invoice|فاکتور|صورت‌حساب/i, 'invoice'],
    [/receipt|رسید|فیش/i, 'payment_receipt'],
    [/id.?card|کارت ?ملی/i, 'id_card'],
    [/plan|طرح ?درمان/i, 'treatment_plan'],
    [/intra|داخل ?دهان/i, 'photo_intraoral'],
    [/extra|خارج ?دهان|smile|لبخند/i, 'photo_extraoral'],
];

/** Traits of a picture, measured on a small copy of it. */
export interface PictureTraits {
    /** Width over height. */
    ratio: number;
    /** Mean colour saturation, 0–1: a radiograph or a scanned page is close to 0. */
    saturation: number;
    /** Mean brightness, 0–1: a page is bright, a radiograph mostly dark. */
    brightness: number;
}

/** The kind a file name points at, or null. */
export function kindFromName(name: string): string | null {
    return NAME_RULES.find(([re]) => re.test(name))?.[1] ?? null;
}

/**
 * The kind a picture's traits point at: grey and dark is a radiograph (wide: OPG, near square:
 * lateral ceph, else periapical); grey and bright is a paper; colour is a photo.
 */
export function kindFromTraits(t: PictureTraits): string {
    if (t.saturation >= 0.12) return 'photos';
    if (t.brightness >= 0.65) return 'referral_in';
    if (t.ratio >= 1.6) return 'opg';
    if (t.ratio >= 0.75 && t.ratio <= 1.4) return 'ceph';
    return 'periapical';
}

/**
 * The guessed kind among the kinds the clinic offers (`offered`), or null when nothing fits. A PDF
 * without a telling name is taken for a letter; an STL is a scan; a DICOM is read by its shape like a
 * radiograph picture.
 */
export function pickKind(offered: string[], file: { name: string; mime: string }, traits: PictureTraits | null): string | null {
    const pick = (k: string | null) => (k && offered.includes(k) ? k : null);
    const byName = pick(kindFromName(file.name));
    if (byName) return byName;
    if (file.mime === 'model/stl') return pick('scan');
    if (file.mime === 'application/pdf') return pick('referral_in');
    return traits ? pick(kindFromTraits(traits)) : null;
}
