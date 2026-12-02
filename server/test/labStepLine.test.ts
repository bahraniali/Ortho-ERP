import { describe, expect, it } from 'vitest';
import { labStepLine, openLabCases } from '../../client/src/Components/rare/labSteps.js';

/** The patient summary's step line for work at ORTHO Lab (owner 2026-11-15): only the states lab_orders stores. */
describe('lab step line', () => {
    const order = (id: number, status: string) => ({ id, status });

    it('keeps only the cases sent and not yet delivered, newest first as given', () => {
        const orders = [order(7, 'production'), order(6, 'draft'), order(5, 'delivered'), order(4, 'cancelled'), order(3, 'submitted'), order(2, 'shipped'), order(1, 'something_new')];
        expect(openLabCases(orders).map((o) => o.id)).toEqual([7, 3, 2]);
    });

    it('marks the steps before the current one done and the rest to come', () => {
        const line = labStepLine('planning');
        expect(line.map((s) => s.status)).toEqual(['submitted', 'review', 'planning', 'approved', 'production', 'shipped', 'delivered']);
        expect(line.map((s) => s.state)).toEqual(['done', 'done', 'current', 'todo', 'todo', 'todo', 'todo']);
    });

    it('starts at «ارسال» and ends one before «تحویل» for an open case', () => {
        expect(labStepLine('submitted')[0].state).toBe('current');
        expect(labStepLine('shipped').filter((s) => s.state === 'done')).toHaveLength(5);
        expect(labStepLine('shipped').at(-1)!.state).toBe('todo');
    });

    it('dates the done and current steps the clinic recorded, never a step still to come', () => {
        const line = labStepLine('planning', { submitted: '2026-11-01T08:00:00.000Z', planning: '2026-11-05T08:00:00.000Z', production: '2026-10-01T08:00:00.000Z' });
        expect(line.map((s) => s.at ?? null)).toEqual(['2026-11-01T08:00:00.000Z', null, '2026-11-05T08:00:00.000Z', null, null, null, null]);
    });
});
