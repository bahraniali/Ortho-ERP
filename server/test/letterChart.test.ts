import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { printFrame } from '../src/domain/clinic/appearance.js';
import { markTeeth } from '../src/domain/clinical/chartMarks.js';
import { saveChart } from '../src/domain/clinical/toothChart.js';
import { createLettersFromWork, letterView, sendLetter, updateDraft } from '../src/domain/letters/letters.js';
import { renderLetter } from '../src/domain/letters/render.js';
import { clinicTemplates, saveTemplate } from '../src/domain/letters/templates.js';
import { open } from '../src/lib/crypto.js';
import { World } from './world.js';

const tooth = (n: number, x: number, view = 'side') => `<svg data-tooth="${n}" data-view="${view}" x="${x}" y="40" width="30" height="120" viewBox="0 0 40 70"><path d="M0 0h5"/></svg>`;
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="664" height="524" viewBox="0 0 664 524">${tooth(14, 100)}${tooth(14, 100, 'occl')}${tooth(24, 400)}${tooth(15, 60)}</svg>`;
const PERIO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 300"><rect class="perio-row-stripe" fill="#f1f5f9" width="10" height="10"/></svg>';

/** The odontogram on letters (decisions/0322): the template's view, the requested teeth framed, frozen at sending. */
describe('the chart on letters', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('frames each requested tooth over its views, a primary tooth on its permanent place', () => {
        const marked = markTeeth(PICTURE, [14, 55, 47]);
        const frames = [...marked.matchAll(/<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/g)].map((m) => m.slice(1).map(Number));
        expect(frames).toEqual([[98, 38, 34, 124], [58, 38, 34, 124]]);
        expect(marked.endsWith('</g></svg>')).toBe(true);
        expect(markTeeth(PICTURE, [])).toBe(PICTURE);
    });

    it('shows a draft the patient\'s current chart, freezes it at sending and prints it in place of the arch', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const [id] = await createLettersFromWork(owner, patient, { items: [{ code: 'extraction', details: { teeth: [14, 24] } }] });
        expect((await letterView(owner, id)).chart).toBeNull(); // no saved chart yet: the print falls back to the arch
        await saveChart(owner, patient, { payload: { version: '2.22', teeth: {} }, picture: PICTURE });
        const draft = await letterView(owner, id);
        expect(draft.chart_view).toBe('normal');
        expect(draft.chart?.picture.match(/<rect /g)).toHaveLength(2);

        const view = await letterView(owner, id);
        await updateDraft(owner, id, { recipient_name: 'دکتر سارا امینی', subject: view.frame!.subject, body: view.frame!.body });
        await sendLetter(owner, id, { method: 'print', picture: PICTURE.replace('x="400"', 'x="420"') });
        expect(open((await db().selectFrom('letters').select('chart_picture').where('id', '=', id).executeTakeFirstOrThrow()).chart_picture)).toContain('x="420"');
        await saveChart(owner, patient, { payload: { version: '2.22', teeth: {} }, picture: PICTURE.replace('x="400"', 'x="500"') });
        const sent = await letterView(owner, id);
        expect(sent.chart?.picture).toContain('x="420"');
        const page = renderLetter(sent, await printFrame(w.clinicId, { doctor: sent.clinician?.id }));
        expect(page).toContain('class="chart"');
        expect(page).not.toContain('class="arch"');
    });

    it('shows the perio chart for a template that asks for it, with or without teeth', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const starter = (await clinicTemplates(w.clinicId)).find((t) => t.code === 'extraction')!;
        expect(starter.chart_view).toBe('normal');
        await saveTemplate(owner, 'extraction', { ...starter, chart_view: 'perio' });
        await saveChart(owner, patient, { payload: { version: '2.22', teeth: {} }, picture: PICTURE, perio_picture: PERIO });
        const [id] = await createLettersFromWork(owner, patient, { items: [{ code: 'extraction', details: { teeth: [14] } }] });
        const l = await letterView(owner, id);
        expect(l.chart).toMatchObject({ view: 'perio' });
        expect(l.chart?.picture).toContain('perio-row-stripe');
        expect(l.chart?.picture).not.toContain('<rect x="98"');
    });
});
