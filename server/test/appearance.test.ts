import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicAppearance, clinicImage, DEFAULT_LAYOUT, readLayout } from '../src/domain/clinic/appearance.js';
import { NO_THEME } from '../../shared/theme.js';
import { readStored } from '../src/domain/files/files.js';
import { createLetter } from '../src/domain/letters/letters.js';
import { issuedData, issuedPage, issueGenerated } from '../src/domain/patients/generated.js';
import { startTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n%fake\n');

/** «ظاهر و سربرگ» (decisions/0282): logo, doctors' stamps and the print layout of letters and issued documents. */
describe('clinic appearance and print layout', () => {
    let w: World;
    let patient: number;
    let treatment: number;
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
    });

    it('prints as before until the clinic sets something, and reads an old or broken layout with the defaults', async () => {
        expect(await clinicAppearance(w.clinicId)).toEqual({ theme: NO_THEME, layout: DEFAULT_LAYOUT, logo_id: null, logo_dark_id: null, stamps: {} });
        expect(readLayout(JSON.stringify({ paper: 'A9', margin_mm: 12, unknown: 1 }))).toEqual({ ...DEFAULT_LAYOUT, margin_mm: 12 });
        const letter = await createLetter(await w.user(w.owner), patient, { template: 'opinion' });
        const page = (await (await w.as(w.owner)).get(`/letters/${letter}/print`)).text;
        expect(page).toContain('@page{size:A4;margin:15mm}');
        expect(page).not.toContain('<img');
    });

    it('takes only images from who manages settings, and shows them only inside the clinic', async () => {
        const owner = await w.as(w.owner);
        expect((await (await w.as(w.assistant)).raw('/settings/appearance/images/logo', PNG, 'image/png')).status).toBe(403);
        expect((await owner.raw('/settings/appearance/images/logo', PDF, 'application/pdf')).status).toBe(422);
        expect((await owner.raw('/settings/appearance/images/logo', Buffer.alloc(600 * 1024, 1), 'image/png')).status).toBe(422);
        expect((await owner.raw('/settings/appearance/images/banner', PNG, 'image/png')).status).toBe(404);
        const r = await owner.raw('/settings/appearance/images/logo', PNG, 'image/png');
        expect(r.status).toBe(200);
        const shown = await (await w.as(w.assistant)).get(`/clinic-images/${r.body.id}`);
        expect([shown.status, shown.headers['content-type']]).toEqual([200, 'image/png']);
        await expect(clinicImage(w.otherClinicId, r.body.id)).rejects.toMatchObject({ status: 404 });
        expect((await (await w.as(w.otherOwner)).get(`/clinic-images/${r.body.id}`)).status).toBe(404);
        expect((await clinicAppearance(w.clinicId)).logo_id).toBe(r.body.id);
    });

    it('prints letters in the saved layout, with the logo inline and the doctor’s stamp under their name', async () => {
        const owner = await w.as(w.owner);
        // A stamp belongs to an active doctor of this clinic only.
        const assistantStaff = (await db().selectFrom('staff').select('id').where('clinic_id', '=', w.clinicId).where('user_id', '=', w.assistant.id).executeTakeFirstOrThrow()).id;
        expect((await owner.raw(`/settings/appearance/images/stamp?staff=${assistantStaff}`, PNG, 'image/png')).status).toBe(422);
        expect((await owner.raw(`/settings/appearance/images/stamp?staff=${w.clinicianStaffId}`, PNG, 'image/png')).status).toBe(200);
        expect((await owner.put('/settings/appearance/print', { ...DEFAULT_LAYOUT, paper: 'A9' })).status).toBe(422);
        expect((await owner.put('/settings/appearance/print', { ...DEFAULT_LAYOUT, paper: 'A5', logo_position: 'center', tagline: 'متخصص <ارتودنسی>', contact_position: 'bottom', accent: '#6d28d9', show_number: false })).status).toBe(303);

        const letter = await createLetter(await w.user(w.owner), patient, { template: 'opinion' });
        const print = await owner.get(`/letters/${letter}/print`);
        expect(print.headers['content-security-policy']).toContain('img-src data:');
        expect(print.text).toContain('@page{size:A5;margin:15mm}');
        expect(print.text).toContain('class="lh lh-center"><img class="logo" src="data:image/png;base64,');
        expect(print.text).toContain('متخصص &lt;ارتودنسی&gt;');
        expect(print.text).toContain('<img class="stamp" src="data:image/png;base64,');
        expect(print.text).not.toContain('شمارهٔ نامه');

        await owner.put('/settings/appearance/print', { ...DEFAULT_LAYOUT, preprinted: true, header_space_mm: 50, show_stamp: false });
        const plain = (await owner.get(`/letters/${letter}/print`)).text;
        expect(plain).toContain('class="space" style="height:50mm"');
        expect(plain).not.toContain('class="lh');
        expect(plain).not.toContain('class="stamp"');
    });

    it('shows a sample letter for any layout without saving it', async () => {
        const owner = await w.as(w.owner);
        const before = await clinicAppearance(w.clinicId);
        const r = await owner.post('/settings/appearance/preview', { ...DEFAULT_LAYOUT, paper: 'A5', footer_text: 'ساعت کاری ۹ تا ۱۷' });
        expect(r.status).toBe(200);
        expect(r.body.html).toContain('نمونهٔ نامه');
        expect(r.body.html).toContain('ساعت کاری ۹ تا ۱۷');
        expect(await clinicAppearance(w.clinicId)).toEqual(before);
    });

    it('keeps the layout and logo an issued document was written with', async () => {
        const owner = await w.as(w.owner);
        await owner.put('/settings/appearance/print', { ...DEFAULT_LAYOUT, tagline: 'سربرگ زمان صدور' });
        const doc = await issueGenerated(await w.user(w.owner), patient, { template: 'treatment_summary', source_id: treatment });
        const data = await issuedData(w.clinicId, doc);
        expect(data.letterhead).toMatchObject({ layout: { tagline: 'سربرگ زمان صدور' }, logo_id: expect.any(Number) });

        await owner.delete('/settings/appearance/images/logo');
        await owner.put('/settings/appearance/print', { ...DEFAULT_LAYOUT, tagline: 'سربرگ تازه' });
        expect((await clinicAppearance(w.clinicId)).logo_id).toBeNull();
        const stored = (await readStored((await db().selectFrom('documents').select('file_path').where('id', '=', doc).executeTakeFirstOrThrow()).file_path!)).toString('utf8');
        const again = await issuedPage(w.clinicId, data);
        for (const html of [stored, again]) {
            expect(html).toContain('سربرگ زمان صدور');
            expect(html).toContain('<img class="logo" src="data:image/png;base64,');
        }
    });

    it('saves the clinic’s colours and sends them with every page, with the night mode chosen before the first paint', async () => {
        const owner = await w.as(w.owner);
        expect((await (await w.as(w.assistant)).put('/settings/appearance/theme', { primary: '#1d4ed8' })).status).toBe(403);
        expect((await owner.put('/settings/appearance/theme', { primary: 'red;}body{display:none' })).status).toBe(422);
        expect((await owner.put('/settings/appearance/theme', { primary: '#1D4ED8', sidebar: '#0f233a', primary_dark: '', sidebar_dark: null })).status).toBe(303);
        expect((await clinicAppearance(w.clinicId)).theme).toEqual({ primary: '#1d4ed8', sidebar: '#0f233a', primary_dark: null, sidebar_dark: null });
        const page = (await (await w.as(w.assistant)).get('/')).text;
        expect(page).toContain('<style id="clinic-theme">:root{--color-brand-50:');
        expect(page).toContain('--color-brand-600:#1d4ed8');
        expect(page).toContain("localStorage.getItem('theme')");
        // The phone's status bar takes the page's colour, day or night, before the first paint.
        expect(page).toContain('<meta name="theme-color" content="#f4f1ea">');
        expect(page).toContain("content='#0c110f'");
        const other = (await (await w.as(w.otherOwner)).get('/')).text;
        expect(other).not.toContain('#1d4ed8');
    });
});
