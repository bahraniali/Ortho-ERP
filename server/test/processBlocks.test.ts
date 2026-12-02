import { describe, expect, it } from 'vitest';
// The client's block builder is plain TypeScript, checked here with the server's own graph checks
// and dry run, which is what the clinic's publish goes through (decisions/0167).
import { BLOCK_MENU, insertBlock, type BlockSpec } from '../../client/src/Components/process/blocks.js';
import { checkGraph, graphSchema, type Graph } from '../src/domain/bpms/graph.js';
import { simulate } from '../src/domain/bpms/store.js';
import { DEFAULT_TYPES, STARTER_PROCESSES, starterGraph } from '../src/domain/system/starter.js';

const specs: Partial<Record<BlockSpec['kind'], BlockSpec>> = {
    follow_up: { kind: 'follow_up', doc: 'opg', docLabel: 'OPG', every_days: 7, max_times: 2, role: 'reception' },
    sign_document: { kind: 'sign_document', doc: 'consent', docLabel: 'رضایت‌نامه', role: 'reception' },
    prerequisite_referral: { kind: 'prerequisite_referral', treatment: 'جرم‌گیری', every_days: 30, role: 'reception' },
    deposit: { kind: 'deposit', role: 'finance' },
};
const ctx = { appointmentTypes: new Set(DEFAULT_TYPES.map((t) => t.code)), processes: new Set(STARTER_PROCESSES.map((p) => p.code)) };
const consultation = () => starterGraph(STARTER_PROCESSES.find((p) => p.code === 'consultation')!);

describe('process builder blocks', () => {
    it('inserts every block on an arrow as a graph the server publishes', () => {
        for (const { kind } of BLOCK_MENU) {
            const { graph } = insertBlock(consultation() as never, 'consult_visit', 'records', specs[kind]!);
            const parsed: Graph = graphSchema.parse(graph);
            expect(checkGraph(parsed, ctx), kind).toEqual({});
        }
    });

    it('puts a plain stage or a yes/no question on an arrow from the diagram\'s «+» (decisions/0170)', () => {
        for (const spec of [{ kind: 'step', role: 'reception' }, { kind: 'yes_no', question: 'بهداشت خوب است؟', role: 'clinician' }] as BlockSpec[]) {
            const { graph, entry } = insertBlock(consultation() as never, 'consult_visit', 'not_yet', spec);
            expect(checkGraph(graphSchema.parse(graph), ctx), spec.kind).toEqual({});
            expect(graph.stages.find((s) => s.key === entry)!.outcomes.every((o) => o.next === null)).toBe(true);
        }
    });

    it('leaves to where the arrow went, and only that arrow changes', () => {
        const before = consultation();
        const { graph, entry } = insertBlock(before as never, 'consult_visit', 'records', specs.deposit!);
        const consult = graph.stages.find((s) => s.key === 'consult_visit')!;
        expect(consult.outcomes.find((o) => o.key === 'records')!.next).toBe(entry);
        expect(graph.stages.find((s) => s.key === entry)!.outcomes[0].next).toBe('file_and_advance');
        expect(graph.stages.length).toBe(before.stages.length + 1);
    });

    it('follows up until the document comes, at most N calls, then asks the manager', () => {
        const { graph } = insertBlock(consultation() as never, 'consult_visit', 'records', specs.follow_up!);
        const g = graphSchema.parse(graph);
        const missing = simulate(g, { repeat: 5 }).map((s) => s.label);
        expect(missing.filter((l) => l === 'تماس برای OPG').length).toBe(2);
        expect(missing).toContain('تصمیم: OPG نیامد');
        const present = simulate(g, { documents: ['opg'] }).map((s) => s.label);
        expect(present).not.toContain('تماس برای OPG');
        expect(present).toContain('تشکیل پرونده و پیش‌دریافت');
    });
});
