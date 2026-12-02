import { faNum } from '../../lib/format';
import type { Condition, Graph } from './types';

/**
 * The phrase book of the process builder (decisions/0165): every condition a clinic writes is a
 * short Persian sentence with blanks («مدرک [OPG] در پرونده نیست»), turned into the process
 * language's condition (domain/bpms/graph.ts) and back. Staff never see a fact key, an operator or
 * JSON.
 *
 * Rules:
 * - a phrase maps to exactly one condition shape and back, so a saved condition reopens as the same
 *   sentence;
 * - several phrases join with «همه» (all) or «دست‌کم یکی» (any), one level deep, which is as much as
 *   a clinic's rules need;
 * - a condition no phrase can read (an older hand-written one) is kept untouched and shown as
 *   «شرط پیشرفته»; it can be replaced, never silently changed.
 * Never: import anything but plain helpers, because the server's test suite checks this file
 * (the client has no test runner of its own).
 */

/** One sentence. The fields are the sentence's blanks. */
export type Phrase =
    | { kind: 'doc_has' | 'doc_missing'; doc: string }
    | { kind: 'age_under' | 'age_from'; years: number }
    | { kind: 'medical_yes' | 'medical_no'; item: string }
    | { kind: 'medical_complete' | 'medical_incomplete' }
    | { kind: 'stage_outcome' | 'stage_outcome_not'; stage: string; outcome: string }
    | { kind: 'stage_done' | 'stage_done_less'; stage: string; times: number }
    | { kind: 'stage_not_done'; stage: string }
    | { kind: 'stage_days'; stage: string; days: number }
    | { kind: 'repeat_from'; times: number }
    /** Readiness for bonding (decisions/0174): the last exam's hygiene and referrals still unanswered. */
    | { kind: 'hygiene_not_poor' | 'hygiene_poor' | 'referrals_done' | 'referrals_open' };
export type PhraseKind = Phrase['kind'];

/** A condition as sentences: none (always), one, or several joined by «همه» or «دست‌کم یکی». */
export interface Sentences {
    join: 'all' | 'any';
    items: Phrase[];
}

/** The clinic's words a sentence names: document kinds, medical questions and the process's stages. */
export interface PhraseWords {
    documents: Record<string, string>;
    medical: Record<string, string>;
    stages: Array<{ key: string; label: string; outcomes: Array<{ key: string; label: string }> }>;
}

/** The words of the process being edited, for its stage phrases. */
export function wordsOf(graph: Graph, documents: Record<string, string>, medical: Record<string, string>): PhraseWords {
    return { documents, medical, stages: graph.stages.map((s) => ({ key: s.key, label: s.label, outcomes: s.outcomes.map((o) => ({ key: o.key, label: o.label })) })) };
}

/** The phrases offered when adding a condition, in the order a clinic thinks of them. */
export const PHRASE_MENU: Array<{ kind: PhraseKind; label: string; group: string }> = [
    { kind: 'doc_missing', label: 'مدرکی در پرونده نیست', group: 'مدرک‌ها' },
    { kind: 'doc_has', label: 'مدرکی در پرونده هست', group: 'مدرک‌ها' },
    { kind: 'age_under', label: 'بیمار زیر سنی است', group: 'بیمار' },
    { kind: 'age_from', label: 'بیمار دست‌کم سنی دارد', group: 'بیمار' },
    { kind: 'medical_yes', label: 'در سابقهٔ پزشکی، پاسخ سؤالی «بله» است', group: 'سابقهٔ پزشکی' },
    { kind: 'medical_no', label: 'در سابقهٔ پزشکی، پاسخ سؤالی «بله» نیست', group: 'سابقهٔ پزشکی' },
    { kind: 'medical_complete', label: 'سابقهٔ پزشکی کامل است', group: 'سابقهٔ پزشکی' },
    { kind: 'medical_incomplete', label: 'سابقهٔ پزشکی کامل نیست', group: 'سابقهٔ پزشکی' },
    { kind: 'hygiene_not_poor', label: 'بهداشت دهان ضعیف ثبت نشده', group: 'آماده برای شروع درمان' },
    { kind: 'hygiene_poor', label: 'بهداشت دهان ضعیف است', group: 'آماده برای شروع درمان' },
    { kind: 'referrals_done', label: 'ارجاع پیش از ارتودنسی بی‌پاسخی نمانده', group: 'آماده برای شروع درمان' },
    { kind: 'referrals_open', label: 'ارجاع پیش از ارتودنسی هنوز پاسخ نگرفته', group: 'آماده برای شروع درمان' },
    { kind: 'stage_outcome', label: 'اگر جواب یک مرحله این بود', group: 'مرحله‌های همین مسیر' },
    { kind: 'stage_outcome_not', label: 'اگر جواب یک مرحله این نبود', group: 'مرحله‌های همین مسیر' },
    { kind: 'stage_done', label: 'مرحله‌ای چند بار انجام شده', group: 'مرحله‌های همین مسیر' },
    { kind: 'stage_done_less', label: 'مرحله‌ای کمتر از چند بار انجام شده', group: 'مرحله‌های همین مسیر' },
    { kind: 'stage_not_done', label: 'مرحله‌ای هنوز انجام نشده', group: 'مرحله‌های همین مسیر' },
    { kind: 'stage_days', label: 'چند روز از مرحله‌ای گذشته', group: 'مرحله‌های همین مسیر' },
    { kind: 'repeat_from', label: 'این مرحله برای چندمین بار انجام می‌شود', group: 'مرحله‌های همین مسیر' },
];

/** A new phrase of a kind, with blanks filled from the clinic's first words. */
export function newPhrase(kind: PhraseKind, w: PhraseWords): Phrase {
    const stage = w.stages[0];
    const firstDoc = 'opg' in w.documents ? 'opg' : Object.keys(w.documents)[0] ?? 'opg';
    switch (kind) {
        case 'doc_has':
        case 'doc_missing':
            return { kind, doc: firstDoc };
        case 'age_under':
        case 'age_from':
            return { kind, years: 18 };
        case 'medical_yes':
        case 'medical_no':
            return { kind, item: Object.keys(w.medical)[0] ?? '' };
        case 'medical_complete':
        case 'medical_incomplete':
        case 'hygiene_not_poor':
        case 'hygiene_poor':
        case 'referrals_done':
        case 'referrals_open':
            return { kind };
        case 'stage_outcome':
        case 'stage_outcome_not':
            return { kind, stage: stage?.key ?? '', outcome: stage?.outcomes[0]?.key ?? '' };
        case 'stage_done':
            return { kind, stage: stage?.key ?? '', times: 1 };
        case 'stage_done_less':
            return { kind, stage: stage?.key ?? '', times: 3 };
        case 'stage_not_done':
            return { kind, stage: stage?.key ?? '' };
        case 'stage_days':
            return { kind, stage: stage?.key ?? '', days: 7 };
        case 'repeat_from':
            return { kind, times: 2 };
    }
}

const fact = (f: string, op: Condition['op'], value?: Condition['value']): Condition => (value === undefined ? { fact: f, op } : { fact: f, op, value });
const not = (c: Condition): Condition => ({ not: c });

/** The process-language condition one phrase stands for. */
export function phraseCondition(p: Phrase): Condition {
    switch (p.kind) {
        case 'doc_has':
            return fact(`document:${p.doc}`, 'exists');
        case 'doc_missing':
            return not(fact(`document:${p.doc}`, 'exists'));
        case 'age_under':
            return fact('patient:age', 'lte', p.years - 1);
        case 'age_from':
            return fact('patient:age', 'gte', p.years);
        case 'medical_yes':
            return fact(`medical:${p.item}`, 'exists');
        case 'medical_no':
            return not(fact(`medical:${p.item}`, 'exists'));
        case 'medical_complete':
            return fact('medical:complete', 'exists');
        case 'medical_incomplete':
            return not(fact('medical:complete', 'exists'));
        case 'stage_outcome':
            return fact(`stage:${p.stage}:outcome`, 'eq', p.outcome);
        case 'stage_outcome_not':
            return fact(`stage:${p.stage}:outcome`, 'neq', p.outcome);
        case 'stage_done':
            return fact(`stage:${p.stage}:count`, 'gte', p.times);
        case 'stage_done_less':
            return fact(`stage:${p.stage}:count`, 'lte', p.times - 1);
        case 'stage_not_done':
            return fact(`stage:${p.stage}:count`, 'lte', 0);
        case 'stage_days':
            return fact(`stage:${p.stage}:days`, 'gte', p.days);
        case 'repeat_from':
            return fact('iteration', 'gte', p.times);
        case 'hygiene_not_poor':
            return fact('clinical:hygiene', 'neq', 'poor');
        case 'hygiene_poor':
            return fact('clinical:hygiene', 'eq', 'poor');
        case 'referrals_done':
            return fact('referral:open', 'lte', 0);
        case 'referrals_open':
            return fact('referral:open', 'gte', 1);
    }
}

/** The phrase a condition reads as, or null when no phrase says it. */
export function readPhrase(c: Condition): Phrase | null {
    const negated = !!c.not && !c.not.not && !c.not.all && !c.not.any;
    const f = negated ? c.not! : c;
    if (!f.fact || (c.not && !negated)) return null;
    const exists = f.op === 'exists';
    const num = typeof f.value === 'number' ? f.value : null;
    let m: RegExpExecArray | null;
    if ((m = /^document:([a-z_]+)$/.exec(f.fact)) && exists) return { kind: negated ? 'doc_missing' : 'doc_has', doc: m[1] };
    if (f.fact === 'medical:complete' && exists) return { kind: negated ? 'medical_incomplete' : 'medical_complete' };
    if ((m = /^medical:([a-z][a-z0-9_]*)$/.exec(f.fact)) && m[1] !== 'reviewed_days' && exists) return { kind: negated ? 'medical_no' : 'medical_yes', item: m[1] };
    if (negated) return null;
    if (f.fact === 'clinical:hygiene' && f.op === 'neq' && f.value === 'poor') return { kind: 'hygiene_not_poor' };
    if (f.fact === 'clinical:hygiene' && f.op === 'eq' && f.value === 'poor') return { kind: 'hygiene_poor' };
    if (f.fact === 'referral:open' && f.op === 'lte' && num === 0) return { kind: 'referrals_done' };
    if (f.fact === 'referral:open' && f.op === 'gte' && num === 1) return { kind: 'referrals_open' };
    if (f.fact === 'patient:age' && num !== null) {
        if (f.op === 'lte') return { kind: 'age_under', years: num + 1 };
        if (f.op === 'gte') return { kind: 'age_from', years: num };
    }
    if (f.fact === 'iteration' && f.op === 'gte' && num !== null) return { kind: 'repeat_from', times: num };
    if ((m = /^stage:([a-z][a-z0-9_]*):(outcome|count|days)$/.exec(f.fact))) {
        const stage = m[1];
        if (m[2] === 'outcome' && typeof f.value === 'string' && (f.op === 'eq' || f.op === 'neq')) return { kind: f.op === 'eq' ? 'stage_outcome' : 'stage_outcome_not', stage, outcome: f.value };
        if (m[2] === 'count' && f.op === 'lte' && num === 0) return { kind: 'stage_not_done', stage };
        if (m[2] === 'count' && f.op === 'lte' && num !== null) return { kind: 'stage_done_less', stage, times: num + 1 };
        if (m[2] === 'count' && f.op === 'gte' && num !== null) return { kind: 'stage_done', stage, times: num };
        if (m[2] === 'days' && f.op === 'gte' && num !== null) return { kind: 'stage_days', stage, days: num };
    }
    return null;
}

/** A condition from sentences: none for an empty list, one phrase alone, or an all/any of them. */
export function sentencesCondition(s: Sentences): Condition | undefined {
    if (!s.items.length) return undefined;
    if (s.items.length === 1) return phraseCondition(s.items[0]);
    return { [s.join]: s.items.map(phraseCondition) };
}

/** The sentences a condition reads as; null when any part of it is not a phrase (kept as «شرط پیشرفته»). */
export function readSentences(c: Condition | undefined): Sentences | null {
    if (!c) return { join: 'all', items: [] };
    const list = c.all ?? c.any;
    if (list) {
        const items = list.map(readPhrase);
        return items.every((p): p is Phrase => p !== null) ? { join: c.any ? 'any' : 'all', items } : null;
    }
    const one = readPhrase(c);
    return one ? { join: 'all', items: [one] } : null;
}

/** A sentence's pieces: plain words, and blanks (by field name) with the words they show now. */
export type Piece = string | { blank: 'doc' | 'years' | 'item' | 'stage' | 'outcome' | 'times' | 'days'; text: string };

const stageWords = (w: PhraseWords, key: string) => w.stages.find((s) => s.key === key);

/** The pieces of one phrase, in reading order. */
export function phrasePieces(p: Phrase, w: PhraseWords): Piece[] {
    const doc = (k: string) => ({ blank: 'doc' as const, text: w.documents[k] ?? k });
    const stage = (k: string) => ({ blank: 'stage' as const, text: stageWords(w, k)?.label ?? 'مرحلهٔ حذف‌شده' });
    switch (p.kind) {
        case 'doc_has':
            return ['مدرک', doc(p.doc), 'در پرونده هست'];
        case 'doc_missing':
            return ['مدرک', doc(p.doc), 'در پرونده نیست'];
        case 'age_under':
            return ['بیمار زیر', { blank: 'years', text: `${faNum(p.years)} سال` }, 'است'];
        case 'age_from':
            return ['بیمار', { blank: 'years', text: `${faNum(p.years)} سال` }, 'یا بیشتر دارد'];
        case 'medical_yes':
            return ['در سابقهٔ پزشکی،', { blank: 'item', text: w.medical[p.item] ?? (p.item || 'سؤال') }, '«بله» است'];
        case 'medical_no':
            return ['در سابقهٔ پزشکی،', { blank: 'item', text: w.medical[p.item] ?? (p.item || 'سؤال') }, '«بله» نیست'];
        case 'medical_complete':
            return ['سابقهٔ پزشکی کامل است'];
        case 'medical_incomplete':
            return ['سابقهٔ پزشکی کامل نیست'];
        case 'stage_outcome':
        case 'stage_outcome_not': {
            const out = stageWords(w, p.stage)?.outcomes.find((o) => o.key === p.outcome)?.label ?? 'نتیجهٔ حذف‌شده';
            return ['نتیجهٔ', stage(p.stage), p.kind === 'stage_outcome' ? 'بود' : 'نبود', { blank: 'outcome', text: `«${out}»` }];
        }
        case 'stage_done':
            return [stage(p.stage), { blank: 'times', text: `${faNum(p.times)} بار` }, 'یا بیشتر انجام شده'];
        case 'stage_done_less':
            return [stage(p.stage), 'کمتر از', { blank: 'times', text: `${faNum(p.times)} بار` }, 'انجام شده'];
        case 'stage_not_done':
            return [stage(p.stage), 'هنوز انجام نشده'];
        case 'stage_days':
            return [{ blank: 'days', text: `${faNum(p.days)} روز` }, 'یا بیشتر از', stage(p.stage), 'گذشته'];
        case 'repeat_from':
            return ['این مرحله برای بار', { blank: 'times', text: faNum(p.times) }, 'یا بیشتر انجام می‌شود'];
        case 'hygiene_not_poor':
            return ['بهداشت دهان در آخرین معاینه ضعیف ثبت نشده'];
        case 'hygiene_poor':
            return ['بهداشت دهان در آخرین معاینه ضعیف است'];
        case 'referrals_done':
            return ['ارجاع پیش از ارتودنسی بی‌پاسخی نمانده'];
        case 'referrals_open':
            return ['ارجاع پیش از ارتودنسی هنوز پاسخ نگرفته'];
    }
}

/** One phrase as plain text. */
export const sayPhrase = (p: Phrase, w: PhraseWords) => phrasePieces(p, w).map((x) => (typeof x === 'string' ? x : x.text)).join(' ');

/** A whole condition as plain text, for the diagram and the summaries; empty for «همیشه». */
export function sayCondition(c: Condition | undefined, w: PhraseWords): string {
    const s = readSentences(c);
    if (!s) return 'شرط پیشرفته';
    return s.items.map((p) => sayPhrase(p, w)).join(s.join === 'all' ? ' و ' : ' یا ');
}
