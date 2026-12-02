import { phraseCondition } from './phrases';
import type { Graph, Stage } from './types';

/**
 * Ready-made blocks of the process builder (decisions/0167): a few stages a clinic needs again and
 * again, inserted in one step and wired into the arrow the clinic chose. Each block is built only
 * from the existing process language, so the server checks it like any hand-made stage.
 *
 * Rules:
 * - a block goes in on one arrow: the arrow's stage now leads to the block, and the block leaves
 *   to where the arrow went before (or ends the process, if it ended there);
 * - every key is new and hidden; nothing outside the block changes but that one arrow;
 * - «پیگیری تا انجام» counts its calls with the stage count, which covers the whole treatment: a
 *   block placed inside a repeating loop shares its count across rounds.
 * Never: import anything but plain helpers (the server's test suite checks this file).
 */

/** The blocks on offer, with the blanks each asks for. */
export type BlockSpec =
    | { kind: 'follow_up'; doc: string; docLabel: string; every_days: number; max_times: number; role: string }
    | { kind: 'sign_document'; doc: string; docLabel: string; role: string }
    | { kind: 'prerequisite_referral'; treatment: string; every_days: number; role: string }
    | { kind: 'deposit'; role: string }
    /** One plain stage, or a person's yes/no decision (both answers lead on until the clinic changes one). */
    | { kind: 'step'; role: string }
    | { kind: 'yes_no'; question: string; role: string };

/** One outcome of one stage: where a block or a stage is inserted. */
export interface Arrow {
    from: string;
    outcome: string;
}
export type BlockKind = BlockSpec['kind'];

export const BLOCK_MENU: Array<{ kind: BlockKind; label: string; hint: string }> = [
    { kind: 'follow_up', label: 'پیگیری تا رسیدن مدرک', hint: 'تا مدرک نیامده، هر چند روز یک تماس، حداکثر چند بار، بعد تصمیم مدیر.' },
    { kind: 'sign_document', label: 'امضای سند', hint: 'سند درخواست می‌شود و مرحله با رسیدن سند امضاشده جلو می‌رود.' },
    { kind: 'prerequisite_referral', label: 'ارجاع برای درمان پیش‌نیاز', hint: 'ارجاع، بعد هر ماه پیگیری تا درمان پیش‌نیاز انجام شود.' },
    { kind: 'deposit', label: 'پیش‌دریافت', hint: 'دریافت پیش‌پرداخت پیش از ادامهٔ مسیر.' },
];

/** The first unused key with a prefix, among keys already taken. */
export function freeKey(prefix: string, taken: Iterable<string>): string {
    const used = new Set(taken);
    let n = used.size + 1;
    while (used.has(`${prefix}_${n}`)) n++;
    return `${prefix}_${n}`;
}

const base = (key: string, label: string, kind: string, role: string): Stage => ({ key, label, kind, role, description: '', checklist: [], prerequisites: [], on_enter: [], outcomes: [] });

/** A block's stages, wired to leave to `exit`. The first stage is the block's entry. */
export function blockStages(spec: BlockSpec, taken: Iterable<string>, exit: string | null): Stage[] {
    const keys = new Set(taken);
    const key = (prefix: string) => {
        const k = freeKey(prefix, keys);
        keys.add(k);
        return k;
    };
    switch (spec.kind) {
        case 'follow_up': {
            const check = key('check');
            const call = key('call');
            const wait = key('wait');
            const decide = key('decide');
            return [
                {
                    ...base(check, `رسیدن ${spec.docLabel}`, 'auto', 'any'),
                    outcomes: [
                        { key: 'arrived', label: 'رسید', next: exit, when: phraseCondition({ kind: 'doc_has', doc: spec.doc }), actions: [] },
                        { key: 'call', label: 'هنوز نرسیده', next: call, when: phraseCondition({ kind: 'stage_done_less', stage: call, times: spec.max_times }), actions: [] },
                        { key: 'gave_up', label: 'پیگیری‌ها تمام شد', next: decide, actions: [] },
                    ],
                },
                { ...base(call, `تماس برای ${spec.docLabel}`, 'task', spec.role), outcomes: [{ key: 'called', label: 'تماس گرفته شد', next: wait, actions: [] }] },
                { ...base(wait, `صبر برای ${spec.docLabel}`, 'wait', 'any'), wait_days: spec.every_days, outcomes: [{ key: 'done', label: 'گذشت', next: check, actions: [] }] },
                {
                    ...base(decide, `تصمیم: ${spec.docLabel} نیامد`, 'decision', 'owner'),
                    outcomes: [
                        { key: 'go_on', label: 'ادامهٔ مسیر', next: exit, actions: [] },
                        { key: 'stop', label: 'پایان پیگیری', next: null, actions: [] },
                    ],
                },
            ];
        }
        case 'sign_document': {
            const sign = key('sign');
            return [
                {
                    ...base(sign, `امضای ${spec.docLabel}`, 'task', spec.role),
                    prerequisites: [],
                    on_enter: [{ type: 'request_document', kind: spec.doc, role: spec.role }],
                    outcomes: [{ key: 'signed', label: 'امضا شد', next: exit, when: phraseCondition({ kind: 'doc_has', doc: spec.doc }), actions: [] }],
                },
            ];
        }
        case 'prerequisite_referral': {
            const refer = key('refer');
            const wait = key('wait');
            const check = key('check');
            return [
                { ...base(refer, `ارجاع برای ${spec.treatment}`, 'task', spec.role), outcomes: [{ key: 'referred', label: 'ارجاع داده شد', next: wait, actions: [] }] },
                { ...base(wait, `صبر برای ${spec.treatment}`, 'wait', 'any'), wait_days: spec.every_days, outcomes: [{ key: 'done', label: 'گذشت', next: check, actions: [] }] },
                {
                    ...base(check, `${spec.treatment} انجام شد؟`, 'task', spec.role),
                    outcomes: [
                        { key: 'done', label: 'انجام شد', next: exit, actions: [] },
                        { key: 'not_yet', label: 'هنوز نه', next: wait, actions: [] },
                    ],
                },
            ];
        }
        case 'step': {
            const k = key('stage');
            return [{ ...base(k, 'مرحلهٔ تازه', 'task', spec.role), outcomes: [{ key: 'done', label: 'انجام شد', next: exit, actions: [] }] }];
        }
        case 'yes_no': {
            const k = key('ask');
            return [
                {
                    ...base(k, spec.question, 'decision', spec.role),
                    outcomes: [
                        { key: 'yes', label: 'بله', next: exit, actions: [] },
                        { key: 'no', label: 'خیر', next: exit, actions: [] },
                    ],
                },
            ];
        }
        case 'deposit': {
            const pay = key('deposit');
            return [{ ...base(pay, 'دریافت پیش‌دریافت', 'task', spec.role), outcomes: [{ key: 'paid', label: 'دریافت شد', next: exit, actions: [] }] }];
        }
    }
}

/**
 * The graph with a block on one arrow: stage `from`'s outcome `outcome` now leads into the block,
 * which leaves to where that outcome led before. Returns the new graph and the block's entry key.
 */
export function insertBlock(g: Graph, from: string, outcome: string, spec: BlockSpec): { graph: Graph; entry: string } {
    const source = g.stages.find((s) => s.key === from);
    const arrow = source?.outcomes.find((o) => o.key === outcome);
    if (!source || !arrow) throw new Error('arrow not found');
    const added = blockStages(spec, g.stages.map((s) => s.key), arrow.next);
    const entry = added[0].key;
    const stages = g.stages.map((s) => (s.key === from ? { ...s, outcomes: s.outcomes.map((o) => (o.key === outcome ? { ...o, next: entry } : o)) } : s));
    return { graph: { ...g, stages: [...stages, ...added] }, entry };
}
