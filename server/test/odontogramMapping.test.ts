import { describe, expect, it } from 'vitest';
import { applyToothEvents, chartPosition, emptyChart } from '../src/domain/clinical/odontogramMapping.js';

/** The clinic's tooth events in the odontogram's format (decisions/0322). Pure. */
describe('odontogram mapping', () => {
    const ev = (tooth: number, state: string, extra: Partial<{ surfaces: string; material: string; stage: string }> = {}) => ({ tooth, state, surfaces: extra.surfaces ?? null, material: extra.material ?? null, stage: extra.stage ?? null });

    it('draws caries on its surfaces, and a later filling replaces it there with the session\'s material', () => {
        const chart = applyToothEvents(emptyChart(), [ev(36, 'caries', { surfaces: 'MO' }), ev(36, 'filled', { surfaces: 'O', material: 'amalgam' })]);
        expect(chart.teeth['36']).toMatchObject({ caries: ['caries-mesial'], fillingSurfaces: ['occlusal'], fillingSurfaceMaterials: { occlusal: 'amalgam' }, fillingMaterial: 'amalgam' });
    });

    it('maps crowns, root canals, implants and absence; a crown without its material is metal-ceramic', () => {
        const chart = applyToothEvents(emptyChart(), [
            ev(11, 'crown'), ev(21, 'crown', { material: 'zirconia' }), ev(22, 'crown', { stage: 'prep' }),
            ev(46, 'root_canal', { stage: 'shaping' }), ev(47, 'root_canal'),
            ev(36, 'implant', { stage: 'healing' }), ev(38, 'missing'), ev(48, 'impacted'), ev(14, 'to_extract'), ev(15, 'sealant'),
        ]);
        expect(chart.teeth['11']).toMatchObject({ restorationType: 'crown', restorationMaterial: 'metal-ceramic' });
        expect(chart.teeth['21']).toMatchObject({ restorationMaterial: 'zircon' });
        expect(chart.teeth['22']).toMatchObject({ toothSubstrate: 'crownprep', restorationType: 'none' });
        expect([chart.teeth['46'].endo, chart.teeth['47'].endo]).toEqual(['endo-medical-filling', 'endo-filling']);
        expect(chart.teeth['36']).toMatchObject({ toothSelection: 'implant', prosthesis: 'healing-abutment' });
        expect([chart.teeth['38'].toothSelection, chart.teeth['48'].toothSelection]).toEqual(['none', 'tooth-under-gum']);
        expect([chart.teeth['14'].extractionPlan, chart.teeth['15'].fissureSealing]).toEqual([true, true]);
    });

    it('draws a primary tooth on its permanent position, and «سالم» clears a tooth', () => {
        expect(chartPosition(75)).toEqual({ position: 35, primary: true });
        const chart = applyToothEvents(emptyChart(), [ev(75, 'caries', { surfaces: 'D' }), ev(16, 'missing'), ev(16, 'healthy')]);
        expect(chart.teeth['35']).toMatchObject({ toothSelection: 'milktooth', caries: ['caries-distal'] });
        expect(chart.teeth['16']).toEqual({ toothSelection: 'tooth-base', restorationType: 'none', restorationMaterial: 'none' });
    });

    it('leaves the stored chart unchanged and keeps what it already had', () => {
        const stored = { version: '2.22', teeth: { 16: { toothSelection: 'implant', note: 'x' } }, case: { a: 1 } };
        const chart = applyToothEvents(stored, [ev(26, 'caries')]);
        expect(stored.teeth).not.toHaveProperty('26');
        expect(chart).toMatchObject({ case: { a: 1 }, teeth: { 16: { toothSelection: 'implant', note: 'x' }, 26: { caries: ['caries-occlusal'] } } });
    });
});
