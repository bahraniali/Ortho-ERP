/**
 * An action as one Persian sentence (phase 2.4, decisions/0060), like the lab's midline sentence: what
 * the session list, the timeline, referral letters and the end-of-treatment report show. The
 * structured details stay beside it; the sentence is only their reading.
 *
 * Rules: words come from the action's own catalogue version (its labels when it was written), so a
 * renamed option still reads as it was chosen; a field left empty is left out of the sentence rather
 * than written as a blank; an action the starting catalogue does not know (a clinic's own) reads as
 * «label: values».
 * Never: invent a value that is not in the details.
 */
import { JAWS, NOTE, describeAction, surfaceWords, type ActionDef } from './catalogue.js';
import { isTemplateCode } from './templateShape.js';

/** A field's value in the words of its own catalogue version; empty when the field is not filled. */
export type Words = (key: string) => string;

const SENTENCES: Record<string, (w: Words, d: Record<string, unknown>, label: string) => string> = {
    bond: (w) => `براکت ${w('bracket')}${pre(' ', w('system'))}${pre(' اسلات ', w('slot'))}${pre(' برند ', w('brand'))}${w('teeth') ? ` روی ${w('teeth')}` : pre(' در ', w('jaw'))}${pre(' به روش ', w('method'))} باند شد.`,
    rebond: (w) => `${w('teeth')} دوباره باند شد${pre(' (', w('reason'), ')')}.`,
    band: (w) => `${w('kind')} روی ${w('teeth')} سمان شد${pre('، اندازهٔ ', w('size'))}.`,
    wire: (w) => `سیم ${w('size')} ${w('material')} برای ${w('jaw')} گذاشته شد${pre('، قوس ', w('arch_form'))}${pre('؛ خم‌ها: ', w('bends'))}.`,
    // The elastic keeps the clinic's own word for it («کش»), as the clinic named it.
    elastic: (w, _d, label) => `${label} ${w('pattern')}${pre(' سمت ', w('side'))}${pre(' روی ', w('teeth'))}${pre(' اندازهٔ ', w('size'))}${pre(' با نیروی ', w('force'))} داده شد${pre('، ', w('hours'), ' ساعت در روز')}.`,
    chain: (w, d) => `${w('kind')}${span(d.teeth)} گذاشته شد.`,
    ipr: (w) => `IPR به اندازهٔ ${w('amount')} میلی‌متر بین ${w('teeth')} انجام شد.`,
    tad: (w) => `مینی‌اسکرو${pre(' ', w('size'))} بین ${w('teeth')} گذاشته شد${pre('، بارگذاری ', w('loading'))}.`,
    aligner: (w, d) => `الاینر ست ${w('set')}${Number(d.sets_given) > 1 ? ` تا ${Number(d.set) + Number(d.sets_given) - 1}` : ''} تحویل شد${pre('، تعویض هر ', w('change_days'), ' روز')}${pre('، نشست ', w('fit'))}${pre('، اتچمنت روی ', w('attachments'))}.`,
    debond: (w, d) => `${w('jaw')} دباند شد${d.retainer === 'none' ? '، بدون نگهدارنده' : pre('، نگهدارندهٔ ', w('retainer'))}${pre(' روی ', w('teeth'))}${pre(' (', w('wear'), ')')}.`,
    exam: (w) => `معاینه: بهداشت ${w('hygiene')}${pre('، همکاری ', w('cooperation'))}${pre('، میدلاین ', w('midline'), ' میلی‌متر')}${pre('، اورجت ', w('overjet'), ' میلی‌متر')}${pre('، اوربایت ', w('overbite'), ' میلی‌متر')}.`,
};

/**
 * The action in one sentence. Inputs: its definition in the version it was written with (undefined when
 * that version no longer names it), its code and its details. No side effects.
 */
export function actionSentence(action: ActionDef | undefined, code: string, details: Record<string, unknown>): string {
    if (!action) return code;
    if (code === NOTE) return String(details.text ?? '');
    if (isTemplateCode(code)) return templateSentence(action, details);
    const sentence = SENTENCES[code];
    // A clinic may reuse a starting code only for that action (codes keep their meaning, decisions/0058),
    // but a field it removed would leave a hole: then the plain form reads better.
    if (!sentence || !action.fields.every((f) => !f.required || hasValue(details[f.key]))) return describeAction(action, code, details);
    return sentence(wordsOf(action, details), details, action.label);
}

/** The words of one action's fields (choice labels, jaws, teeth), for sentences and patient texts. No side effects. */
export function wordsOf(action: ActionDef, details: Record<string, unknown>): Words {
    return (key) => {
        const f = action.fields.find((x) => x.key === key);
        const v = details[key];
        if (!f || !hasValue(v)) return '';
        switch (f.type) {
            case 'choice':
                return f.options.find((o) => o.value === v)?.label ?? String(v);
            case 'multi':
                return (v as unknown[]).map((x) => f.options.find((o) => o.value === x)?.label ?? String(x)).join(' و ');
            case 'jaw':
                return JAWS[v as keyof typeof JAWS] ?? String(v);
            case 'teeth':
                return teethWords(v as number[]);
            case 'surfaces':
                return surfaceWords(v);
            default:
                return String(v);
        }
    };
}

/**
 * A treatment template's form (decisions/0227): «کنترل دستگاه: بهداشت خوب، چرخش پیچ 3، باز شدن 2 میلی‌متر».
 * Its fields are the clinic's own, so each value is named by its field's label.
 */
function templateSentence(action: ActionDef, details: Record<string, unknown>): string {
    const w = wordsOf(action, details);
    const parts = action.fields.filter((f) => hasValue(details[f.key])).map((f) => `${f.label} ${w(f.key)}${f.type === 'number' && f.unit ? ` ${f.unit}` : ''}`);
    return parts.length ? `${action.label}: ${parts.join('، ')}` : action.label;
}

function teethWords(teeth: number[]): string {
    return teeth.length === 1 ? `دندان ${teeth[0]}` : `دندان‌های ${teeth.join('، ')}`;
}

/** «از دندان ۱۳ تا ۲۳» for a run named by its ends, «روی دندان ۱۳» for one tooth. */
function span(teeth: unknown): string {
    if (!Array.isArray(teeth) || !teeth.length) return '';
    return teeth.length === 1 ? ` روی دندان ${teeth[0]}` : ` از دندان ${teeth[0]} تا ${teeth[teeth.length - 1]}`;
}

function pre(before: string, value: string, after = ''): string {
    return value ? `${before}${value}${after}` : '';
}

function hasValue(v: unknown): boolean {
    return v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);
}
