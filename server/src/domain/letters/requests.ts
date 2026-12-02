/**
 * The request block of a letter (phase 6.2, decisions/0087): what the recipient is asked to do, as
 * actions picked like the chair's clinical actions (same field kinds, same arch chart), so «کشیدن
 * دندان ۱۴» is a tooth tapped on the chart, not a number typed in a sentence.
 *
 * Rules (owner's design 2026-10-27, «۴۱ به‌جای ۱۴»): every tooth is shown three ways, its FDI number,
 * its place in words (jaw, side, name) and on the arch picture, so a reader who misreads one sees the
 * other two; the actions here are the referral set below, not the chair's catalogue, because a letter
 * asks for another clinic's work (extraction, restoration, surgery) the orthodontist does not record.
 * Never: accept a tooth outside FDI numbering, or an action this set does not hold.
 */
import { ValidationError } from '../../lib/errors.js';
import { actionDefSchema, cleanDetails, describeAction, NOTE, type ActionDef, type DetailValue } from '../clinical/catalogue.js';
import { SPECIALTIES, type Specialty } from '../scheduling/doctorProfiles.js';

const opts = (pairs: Record<string, string>) => Object.entries(pairs).map(([value, label]) => ({ value, label }));

/**
 * The referral set (written by the development team under the owner's go 2026-10-31; to review with the
 * reference clinic): the work an orthodontist most often asks of a colleague.
 */
export const REQUEST_ACTIONS: ActionDef[] = [
    { code: 'extraction', label: 'کشیدن دندان', fields: [{ key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true }] },
    { code: 'restoration', label: 'ترمیم', fields: [{ key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true }] },
    { code: 'endodontic', label: 'درمان ریشه', fields: [{ key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true }] },
    { code: 'scaling', label: 'جرم‌گیری و بهداشت', fields: [{ key: 'jaw', label: 'فک', type: 'jaw', required: true }] },
    { code: 'exposure', label: 'جراحی اکسپوز دندان نهفته', fields: [{ key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true }, { key: 'bracket', label: 'چسباندن براکت هنگام جراحی', type: 'choice', options: opts({ yes: 'بله', no: 'خیر' }) }] },
    { code: 'tad', label: 'گذاشتن مینی‌اسکرو', fields: [{ key: 'teeth', label: 'محل (بین دندان‌ها)', type: 'teeth', required: true, max: 2 }] },
    { code: 'frenectomy', label: 'فرنکتومی', fields: [{ key: 'site', label: 'محل', type: 'choice', required: true, options: opts({ upper_labial: 'لبی بالا', lower_labial: 'لبی پایین', lingual: 'زبانی' }) }] },
    { code: 'evaluation', label: 'ارزیابی و نظر', fields: [{ key: 'teeth', label: 'دندان‌ها (اختیاری)', type: 'teeth' }] },
    { code: NOTE, label: 'شرح', fields: [{ key: 'text', label: 'شرح', type: 'textarea', required: true }] },
].map((a) => actionDefSchema.parse(a));

/** One requested action, cleaned. */
export interface RequestItem { code: string; details: Record<string, DetailValue> }

const QUADRANTS: Record<number, string> = { 1: 'بالا راست', 2: 'بالا چپ', 3: 'پایین چپ', 4: 'پایین راست', 5: 'بالا راست', 6: 'بالا چپ', 7: 'پایین چپ', 8: 'پایین راست' };
const PERMANENT_NAMES = ['', 'پیشین میانی', 'پیشین کناری', 'نیش', 'پرمولر اول', 'پرمولر دوم', 'مولر اول', 'مولر دوم', 'مولر سوم (عقل)'];
const PRIMARY_NAMES = ['', 'پیشین میانی شیری', 'پیشین کناری شیری', 'نیش شیری', 'مولر اول شیری', 'مولر دوم شیری'];

/** A tooth in words: «۱۴: بالا راست، پرمولر اول» (patient's right, as dental letters write it). */
export function toothWords(fdi: number): string {
    const q = Math.floor(fdi / 10);
    const n = fdi % 10;
    const name = (q >= 5 ? PRIMARY_NAMES : PERMANENT_NAMES)[n] ?? '';
    return `${fdi.toLocaleString('fa-IR')}: ${QUADRANTS[q] ?? ''}، ${name}`;
}

/** The teeth a request names, in FDI order, for the arch picture. */
export function requestTeeth(items: RequestItem[]): number[] {
    return [...new Set(items.flatMap((i) => Object.values(i.details).flatMap((v) => (Array.isArray(v) && typeof v[0] === 'number' ? (v as number[]) : []))))].sort((a, b) => a - b);
}

/** One requested action in words, each tooth followed by its place, e.g. «کشیدن دندان: دندان‌ها ۱۴ (بالا راست، پرمولر اول)». */
export function requestSentence(item: RequestItem): string {
    const def = REQUEST_ACTIONS.find((a) => a.code === item.code);
    const base = describeAction(def, item.code, item.details);
    const teeth = requestTeeth([item]);
    return teeth.length ? `${base} — ${teeth.map(toothWords).join(' · ')}` : base;
}

/**
 * Check a request block: known actions, their fields by the same rules as the chair's. Result: the
 * cleaned items. Throws ValidationError keyed `request.<n>.<field>` (or `request`) for the first problem.
 */
export function cleanRequest(input: unknown): RequestItem[] {
    if (!Array.isArray(input)) throw ValidationError.of('request', 'درخواست درست نیست.');
    if (input.length > 20) throw ValidationError.of('request', 'درخواست بیش از حد بلند است.');
    return input.map((raw, n) => {
        const r = (raw ?? {}) as { code?: unknown; details?: unknown };
        const def = REQUEST_ACTIONS.find((a) => a.code === r.code);
        if (!def) throw ValidationError.of(`request.${n}`, 'کار درخواستی را انتخاب کنید.');
        const { data, errors } = cleanDetails(def, (r.details ?? {}) as Record<string, unknown>);
        const first = Object.entries(errors)[0];
        if (first) throw ValidationError.of(`request.${n}.${first[0].replace(/^details\./, '')}`, first[1]);
        return { code: def.code, details: data };
    });
}

/**
 * Who does each requested action and which template frames its letter (decisions/0201). Written by the
 * development team under the owner's go 2026-11-01; to review: a mini-screw and a frenectomy go to the
 * surgeon, an endodontic treatment to the endodontist, a restoration and scaling to the general
 * dentist; «ارزیابی و نظر» is an opinion request with no fixed specialty.
 */
const ROUTING: Record<string, { specialty: Specialty | null; template: string }> = {
    extraction: { specialty: 'surgery', template: 'extraction' },
    exposure: { specialty: 'surgery', template: 'surgery' },
    tad: { specialty: 'surgery', template: 'surgery' },
    frenectomy: { specialty: 'surgery', template: 'surgery' },
    endodontic: { specialty: 'endo', template: 'restorative' },
    restoration: { specialty: 'general', template: 'restorative' },
    scaling: { specialty: 'general', template: 'restorative' },
    evaluation: { specialty: null, template: 'opinion' },
};

/** The templates that frame requested work; the «نامه» sheet offers them through the work, not by name. */
export const WORK_TEMPLATES = ['extraction', 'surgery', 'restorative'];

/** The specialty each action goes to, for the page's preview of how a request splits. */
export const REQUEST_SPECIALTIES: Record<string, string | null> = Object.fromEntries(Object.entries(ROUTING).map(([code, r]) => [code, r.specialty ? SPECIALTIES[r.specialty] : null]));

/** One letter of a split request: its template, the recipient's specialty and the items it asks for. */
export interface RequestLetter { template: string; specialty: string | null; items: RequestItem[] }

/**
 * Split a request into one letter per specialty, in the order the actions were picked (owner's design
 * 2026-11-01: a restoration and an extraction asked together are two letters to two colleagues). A
 * free note joins every letter, since it was written about the whole request. Extraction alone keeps
 * its own template (read-back on by default); any other surgery uses the surgery template.
 */
export function splitRequest(items: RequestItem[]): RequestLetter[] {
    const notes = items.filter((i) => i.code === NOTE);
    const groups = new Map<string, RequestItem[]>();
    for (const item of items) {
        const r = ROUTING[item.code];
        if (!r) continue;
        const key = r.specialty ?? r.template;
        groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    if (!groups.size && notes.length) return [{ template: 'opinion', specialty: null, items: notes }];
    return [...groups.values()].map((own) => {
        const r = ROUTING[own[0].code];
        const template = r.specialty === 'surgery' ? (own.every((i) => i.code === 'extraction') ? 'extraction' : 'surgery') : r.template;
        return { template, specialty: r.specialty ? SPECIALTIES[r.specialty] : null, items: [...own, ...notes] };
    });
}

/** The word in a template's subject and body that becomes the requested work: «{کار}». */
export const WORK = '{کار}';

/**
 * Put the requested work into a letter's text: «{کار}» becomes the actions' names, e.g. «کشیدن دندان و
 * ترمیم» (decisions/0201), so the text can never name other work than the request. Filled when shown
 * and once more, for good, when the letter is sent.
 */
export function fillWork(text: string, items: RequestItem[]): string {
    if (!text.includes(WORK)) return text;
    const names = [...new Set(items.filter((i) => i.code !== NOTE).map((i) => REQUEST_ACTIONS.find((a) => a.code === i.code)?.label ?? i.code))];
    const words = names.length ? (names.length === 1 ? names[0] : `${names.slice(0, -1).join('، ')} و ${names[names.length - 1]}`) : 'کار درخواستی';
    return text.split(WORK).join(words);
}
