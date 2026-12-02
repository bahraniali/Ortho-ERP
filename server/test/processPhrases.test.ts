import { describe, expect, it } from 'vitest';
// The client has no test runner; its phrase book is plain TypeScript and is checked here against the
// server's own condition schema and evaluator, which is what really runs (decisions/0165).
import { PHRASE_MENU, newPhrase, phraseCondition, readPhrase, readSentences, sayCondition, sentencesCondition, type PhraseWords } from '../../client/src/Components/process/phrases.js';
import { conditionSchema } from '../src/domain/bpms/graph.js';
import { evaluate, type FactSnapshot } from '../src/domain/bpms/facts.js';

const words: PhraseWords = {
    documents: { opg: 'OPG', ceph: 'سفالومتری' },
    medical: { diabetes: 'دیابت' },
    stages: [{ key: 'records', label: 'جمع‌آوری مدارک', outcomes: [{ key: 'ready', label: 'کامل شد' }, { key: 'late', label: 'ناقص' }] }],
};

const snapshot = (over: Partial<FactSnapshot> = {}): FactSnapshot => ({ documents: new Set(), form: {}, history: [], iteration: 1, birthDate: '2012-01-01', today: '2026-11-01', medical: {}, ...over });

describe('process builder phrase book', () => {
    it('turns every phrase on the menu into a condition the server accepts, and reads it back the same', () => {
        for (const { kind } of PHRASE_MENU) {
            const p = newPhrase(kind, words);
            const c = phraseCondition(p);
            expect(() => conditionSchema.parse(c), kind).not.toThrow();
            expect(readPhrase(c), kind).toEqual(p);
        }
    });

    it('means what it says when the server evaluates it', () => {
        const run = (kind: Parameters<typeof newPhrase>[0], f: FactSnapshot) => evaluate(phraseCondition(newPhrase(kind, words)), f);
        expect(run('doc_missing', snapshot())).toBe(true);
        expect(run('doc_missing', snapshot({ documents: new Set(['opg']) }))).toBe(false);
        // Born 2012, so 14: under 18, not 18 or more.
        expect(run('age_under', snapshot())).toBe(true);
        expect(run('age_from', snapshot())).toBe(false);
        expect(run('medical_yes', snapshot({ medical: { 'medical:diabetes': true } }))).toBe(true);
        expect(run('medical_no', snapshot({ medical: { 'medical:diabetes': false } }))).toBe(true);
        const done = { key: 'records', outcome: 'ready', completedAt: new Date('2026-10-20T08:00:00Z') };
        expect(run('stage_outcome', snapshot({ history: [done] }))).toBe(true);
        expect(run('stage_not_done', snapshot())).toBe(true);
        expect(run('stage_days', snapshot({ history: [done] }))).toBe(true);
        expect(run('repeat_from', snapshot({ iteration: 2 }))).toBe(true);
    });

    it('joins sentences with «همه» or «دست‌کم یکی» and reads plain words back', () => {
        const s = { join: 'any' as const, items: [newPhrase('doc_missing', words), newPhrase('age_under', words)] };
        const c = sentencesCondition(s)!;
        expect(Object.keys(c)).toEqual(['any']);
        expect(readSentences(c)).toEqual(s);
        expect(sayCondition(c, words)).toBe('مدرک OPG در پرونده نیست یا بیمار زیر ۱۸ سال است');
        expect(sentencesCondition({ join: 'all', items: [] })).toBeUndefined();
        expect(readSentences(undefined)).toEqual({ join: 'all', items: [] });
    });

    it('keeps a condition no phrase can say as «شرط پیشرفته» instead of changing it', () => {
        const odd = { all: [{ fact: 'form:bracket', op: 'eq' as const, value: 'ceramic' }] };
        expect(readSentences(odd)).toBeNull();
        expect(sayCondition(odd, words)).toBe('شرط پیشرفته');
        expect(readPhrase({ not: { all: [] } })).toBeNull();
    });
});
