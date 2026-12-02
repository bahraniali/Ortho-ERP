import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { catalogueSchema, cleanDetails, describeAction, GENERAL_DENTISTRY_ACTIONS, NOTE } from '../src/domain/clinical/catalogue.js';
import { chartPicture, chartViewOf, keepDrawnPicture, saveChart, toothChart } from '../src/domain/clinical/toothChart.js';
import { seal } from '../src/lib/crypto.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** «چارت دندان»: the odontogram's versions (decisions/0322), the old findings and the general-dentistry action set (decisions/0118). */
describe('tooth chart', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const signedAction = async (patient: number, code: string, details: object, status = 'signed') => {
        const v = await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'scheduled', status: 'done', day: '2026-10-01', clinician_id: w.clinicianStaffId, arrived_at: new Date() }).executeTakeFirstOrThrow();
        const s = await db().insertInto('clinical_sessions').values({ clinic_id: w.clinicId, visit_id: Number(v.insertId), patient_id: patient, clinician_id: w.clinicianStaffId, status, signed_at: new Date(Date.now() + 1000) }).executeTakeFirstOrThrow();
        await db().insertInto('clinical_actions').values({ clinic_id: w.clinicId, session_id: Number(s.insertId), code, details: seal(JSON.stringify(details)) }).execute();
    };

    /** A finding as the old chart recorded it (decisions/0118); nothing writes these any more. */
    const oldFinding = async (patient: number, teeth: number[], state: string, surfaces: string | null = null, note: string | null = null) => {
        for (const tooth of teeth) await db().insertInto('tooth_findings').values({ clinic_id: w.clinicId, patient_id: patient, tooth, state, surfaces, note: seal(note), recorded_by: null }).execute();
    };

    const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><g data-tooth="16"><path d="M0 0h5" onclick="x()" style="fill:url(#g)"/></g></svg>';

    it('saves each chart as a new version, sealed, with its picture rebuilt by the cleaner', async () => {
        const doctor = await w.user(w.owner);
        const patient = await w.patient();
        await saveChart(doctor, patient, { payload: { version: '2.22', teeth: { 16: { toothSelection: 'implant' } } }, picture: PICTURE });
        await saveChart(doctor, patient, { payload: { version: '2.22', teeth: { 16: { toothSelection: 'none' } } }, picture: PICTURE });
        const rows = await db().selectFrom('tooth_charts').select(['payload', 'picture']).where('patient_id', '=', patient).execute();
        expect(rows).toHaveLength(2);
        expect(rows[1].payload).not.toContain('toothSelection');
        const chart = await toothChart(w.clinicId, patient);
        expect(chart.payload.teeth['16']).toEqual({ toothSelection: 'none' });
        expect(chart.picture).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g data-tooth="16"><path d="M0 0h5" style="fill:url(#g)"/></g></svg>');
        expect(chart.savedBy).toBeTruthy();
    });

    it('draws findings and signed sessions after the last save on top of it, and drops the stale picture', async () => {
        const doctor = await w.user(w.owner);
        const patient = await w.patient();
        await oldFinding(patient, [26], 'caries', 'O');
        let chart = await toothChart(w.clinicId, patient);
        expect(chart.payload.teeth['26']).toMatchObject({ caries: ['caries-occlusal'] });
        expect(chart.savedAt).toBeNull();
        await saveChart(doctor, patient, { payload: chart.payload, picture: PICTURE });
        expect((await toothChart(w.clinicId, patient)).picture).not.toBeNull();
        await signedAction(patient, 'crown', { teeth: [26], material: 'zirconia', stage: 'delivery' });
        chart = await toothChart(w.clinicId, patient);
        expect(chart.payload.teeth['26']).toMatchObject({ caries: ['caries-occlusal'], restorationType: 'crown', restorationMaterial: 'zircon' });
        expect(chart.picture).toBeNull();
    });

    it('refuses a broken chart, a picture that is not an SVG and another clinic\'s patient', async () => {
        const doctor = await w.user(w.owner);
        const patient = await w.patient();
        const e = await saveChart(doctor, patient, { payload: { teeth: { 99: {} } } }).then(() => null, (x: unknown) => x);
        expect(e).toBeInstanceOf(ValidationError);
        await expect(saveChart(doctor, patient, { payload: { version: '2.22', teeth: {} }, picture: '<html><body>x</body></html>' })).rejects.toBeInstanceOf(ValidationError);
        await expect(saveChart(await w.user(w.otherOwner), patient, { payload: { version: '2.22', teeth: {} } })).rejects.toBeInstanceOf(HttpError);
    });

    it('keeps a browser\'s drawing of the current chart until the chart changes, for one view at a time', async () => {
        const doctor = await w.user(w.owner);
        const patient = await w.patient();
        await oldFinding(patient, [26], 'caries', 'O');
        const { stamp } = await chartPicture(doctor, patient);
        expect(await keepDrawnPicture(doctor, patient, { view: 'normal', stamp: 'f'.repeat(64), picture: PICTURE })).toBe(false);
        expect(await keepDrawnPicture(doctor, patient, { view: 'normal', stamp, picture: PICTURE })).toBe(true);
        let chart = await toothChart(w.clinicId, patient);
        expect(chart.picture).toContain('data-tooth="16"');
        expect(chart.picture).not.toContain('script');
        expect(chart.perioPicture).toBeNull();
        await signedAction(patient, 'crown', { teeth: [26], material: 'zirconia', stage: 'delivery' });
        chart = await toothChart(w.clinicId, patient);
        expect(chart.stamp).not.toBe(stamp);
        expect(chart.picture).toBeNull();
        await expect(keepDrawnPicture(await w.user(w.otherOwner), patient, { view: 'normal', stamp: chart.stamp, picture: PICTURE })).rejects.toBeInstanceOf(HttpError);
    });

    it('hands the pickers the saved picture, or only the chart once it is stale; never another clinic\'s', async () => {
        const doctor = await w.user(w.owner);
        const patient = await w.patient();
        expect(await chartPicture(doctor, patient)).toMatchObject({ picture: null, payload: { version: '2.22' } });
        await saveChart(doctor, patient, { payload: { version: '2.22', teeth: {} }, picture: PICTURE });
        expect((await chartPicture(doctor, patient)).picture).toContain('data-tooth="16"');
        await expect(chartPicture(await w.user(w.otherOwner), patient)).rejects.toBeInstanceOf(HttpError);
    });

    it('opens with the treatment\'s chart view, «معمولی» unless it says «پریو»', () => {
        expect(chartViewOf({})).toBe('normal');
        expect(chartViewOf({ chart_view: 'perio' })).toBe('perio');
        expect(chartViewOf({ chart_view: 'x' })).toBe('normal');
    });

    it('keeps each finding as history and shows the latest state per tooth, with a sealed note', async () => {
        const patient = await w.patient();
        await oldFinding(patient, [16, 26], 'caries', 'MO', 'حفرهٔ عمیق');
        await oldFinding(patient, [26], 'healthy');
        const chart = await toothChart(w.clinicId, patient);
        expect(chart.teeth).toEqual({ 16: 'caries', 26: 'healthy' });
        expect(chart.history.filter((e) => e.tooth === 26).map((e) => e.state)).toEqual(['healthy', 'caries']);
        expect(chart.history.find((e) => e.tooth === 16)).toMatchObject({ surfaces: 'MO', note: 'حفرهٔ عمیق', source: 'chart' });
        const stored = await db().selectFrom('tooth_findings').select('note').where('patient_id', '=', patient).where('tooth', '=', 16).executeTakeFirstOrThrow();
        expect(stored.note).not.toContain('عمیق');
    });

    it('reads signed sessions\' general-dentistry actions onto their teeth, never drafts', async () => {
        const patient = await w.patient();
        await oldFinding(patient, [36], 'caries');
        await signedAction(patient, 'filling', { teeth: [36], surfaces: ['o'], material: 'composite' });
        await signedAction(patient, 'extraction', { teeth: [48], kind: 'surgical' }, 'draft');
        const chart = await toothChart(w.clinicId, patient);
        expect(chart.teeth[36]).toBe('filled');
        expect(chart.history[0]).toMatchObject({ tooth: 36, state: 'filled', surfaces: 'O', source: 'session' });
        expect(chart.teeth[48]).toBeUndefined();
    });

    it('offers a general-dentistry set that a catalogue accepts as it is', () => {
        const codes = GENERAL_DENTISTRY_ACTIONS.map((a) => a.code);
        expect(codes).toEqual(['filling', 'root_canal', 'extraction', 'scaling', 'crown', 'implant', 'sealant', 'fluoride']);
        expect(() => catalogueSchema.parse({ actions: [{ code: NOTE, label: 'یادداشت', fields: [{ key: 'text', label: 'شرح', type: 'textarea', required: true }] }, ...GENERAL_DENTISTRY_ACTIONS] })).not.toThrow();
    });

    it('reads surfaces per tooth, and a session\'s shared letters apply to every tooth', async () => {
        const patient = await w.patient();
        await oldFinding(patient, [16], 'caries', 'MO');
        await oldFinding(patient, [26], 'caries', 'DO');
        await signedAction(patient, 'filling', { teeth: [36, 46], surfaces: ['36:MO', '46:DOB'], material: 'composite' });
        await signedAction(patient, 'filling', { teeth: [14, 15], surfaces: ['m'], material: 'amalgam' });
        const chart = await toothChart(w.clinicId, patient);
        const surfacesOf = (t: number) => chart.history.find((e) => e.tooth === t)?.surfaces;
        expect([surfacesOf(16), surfacesOf(26), surfacesOf(11)]).toEqual(['MO', 'DO', undefined]);
        expect([surfacesOf(36), surfacesOf(46)]).toEqual(['MO', 'DOB']);
        expect([surfacesOf(14), surfacesOf(15)]).toEqual(['M', 'M']);
    });

    it('cleans a filling\'s surfaces: only its own teeth, letters in order, words per tooth', () => {
        const filling = GENERAL_DENTISTRY_ACTIONS.find((a) => a.code === 'filling')!;
        expect(filling.fields.find((f) => f.key === 'surfaces')?.type).toBe('surfaces');
        const ok = cleanDetails(filling, { teeth: [16, 26], surfaces: ['26:od', '16:LBM', '36:O'], material: 'composite' });
        expect(ok.errors).toEqual({});
        expect(ok.data.surfaces).toEqual(['16:MBL', '26:DO']);
        expect(describeAction(filling, 'filling', ok.data)).toContain('16 MBL، 26 DO');
        expect(cleanDetails(filling, { teeth: [16], surfaces: ['16:X'], material: 'composite' }).errors).toHaveProperty('details.surfaces');
    });
});
