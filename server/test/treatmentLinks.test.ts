import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { saveDefaultBrand } from '../src/domain/inventory/brands.js';
import { saveLab, saveLabPrice } from '../src/domain/labwork/labs.js';
import { saveCoverage } from '../src/domain/payments/coverage.js';
import { saveInsurer } from '../src/domain/payments/insurance.js';
import { libraryUse, treatmentLinks } from '../src/domain/services/links.js';
import { publishService, saveServiceDraft, serviceDetail } from '../src/domain/services/store.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { World } from './world.js';

/** A treatment's letters and lab work on its own page, and «استفاده در» on the libraries (decisions/0211). */
describe('treatment links', () => {
    let w: World;
    let owner: AuthUser;
    let serviceId: number;
    let labId: number;
    let priceId: number;

    beforeAll(async () => {
        w = await World.build();
        owner = await w.user(w.owner);
        serviceId = await w.serviceId('ortho_fixed');
        labId = await saveLab(owner, null, { name: 'لابراتوار نمونه' });
        await saveLabPrice(owner, labId, null, { name: 'روکش PFM', price: 30_000_000 });
        priceId = (await db().selectFrom('dental_lab_prices').select('id').where('lab_id', '=', labId).executeTakeFirstOrThrow()).id;
    });

    /** The treatment's lab works (decisions/0290): one work from this lab and line, or none. */
    const oneWork = (lab_id: number | null, price_id: number | null) => (lab_id ? { enabled: true, works: [{ key: 'crown', name: 'روکش', lab_id, price_id }] } : { enabled: false, works: [] });
    const draftWith = async (patch: Record<string, unknown>) => {
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        return saveServiceDraft(owner, serviceId, { ...def, ...patch });
    };

    it('refuses work letters, unknown templates and another lab\'s price line', async () => {
        const otherLab = await saveLab(owner, null, { name: 'لابراتوار دوم' });
        const errors = await draftWith({ letters: ['opinion', 'extraction', 'nope'], lab: oneWork(otherLab, priceId) });
        expect(Object.keys(errors).sort()).toEqual(['lab.works.0.price_id', 'letters.1', 'letters.2']);
    });

    it('keeps the links on the version a treatment started with', async () => {
        expect(await draftWith({ letters: ['opinion'], lab: oneWork(labId, priceId) })).toEqual({});
        await publishService(owner, serviceId);
        const version = (await db().selectFrom('services').select('current_version_id').where('id', '=', serviceId).executeTakeFirstOrThrow()).current_version_id!;
        const patient = await w.patient();
        const t = Number((await db().insertInto('patient_treatments').values({ clinic_id: w.clinicId, patient_id: patient, service_id: serviceId, service_version_id: version, form_data: '{}', started_at: new Date() }).executeTakeFirstOrThrow()).insertId);
        await draftWith({ letters: [], lab: oneWork(null, null) });
        await publishService(owner, serviceId);
        expect((await treatmentLinks(w.clinicId, [t]))[t]).toEqual({ letters: ['opinion'], lab: { lab_id: labId, price_id: priceId } });
    });

    it('lists each library item with the treatments that use it', async () => {
        await draftWith({ letters: ['clearance'], lab: oneWork(labId, null) });
        const use = await libraryUse(w.clinicId);
        const name = (await db().selectFrom('services').select('name').where('id', '=', serviceId).executeTakeFirstOrThrow()).name;
        expect(use.letters.clearance).toEqual([{ id: serviceId, name }]);
        expect(use.letters.opinion).toBeUndefined();
        expect(use.labs[String(labId)]).toEqual([{ id: serviceId, name }]);
        expect(Object.values(use.processes).flat().some((s) => s.id === serviceId)).toBe(true);
    });

    it('lists each action, insurer and material kind with the treatments and categories that use it (owner 2026-11-07)', async () => {
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        expect(await draftWith({ session_templates: [...def.session_templates, { key: 'adjust', name: 'تنظیم', fields: [], actions: [{ code: 'wire', details: {} }] }] })).toEqual({});
        const categoryId = (await db().selectFrom('services').select('category_id').where('id', '=', serviceId).executeTakeFirstOrThrow()).category_id!;
        const insurer = await saveInsurer(owner, { name: 'بیمهٔ نمونه' });
        // The «همهٔ درمان‌ها» row is the clinic's default and never a use.
        await saveCoverage(owner, insurer, { target: 'all', covered: true });
        await saveCoverage(owner, insurer, { target: 'category', target_id: categoryId, covered: true });
        const kind = Number((await db().insertInto('material_kinds').values({ clinic_id: w.clinicId, name: 'باندینگ', usage_unit: 'عدد' }).executeTakeFirstOrThrow()).insertId);
        const item = Number((await db().insertInto('inventory_items').values({ clinic_id: w.clinicId, kind_id: kind, name: 'باندینگ A', category: 'consumable', usage_unit: 'عدد', purchase_unit: 'بسته' }).executeTakeFirstOrThrow()).insertId);
        await saveDefaultBrand(owner, { kind_id: kind, target: 'service', target_id: serviceId, item_id: item });

        const use = await libraryUse(w.clinicId);
        const name = (await db().selectFrom('services').select('name').where('id', '=', serviceId).executeTakeFirstOrThrow()).name;
        const categoryName = (await db().selectFrom('service_categories').select('name').where('id', '=', categoryId).executeTakeFirstOrThrow()).name;
        expect(use.actions.wire).toEqual([{ id: serviceId, name }]);
        expect(use.insurers[String(insurer)]).toEqual([{ id: categoryId, name: categoryName, category: true }]);
        expect(use.kinds[String(kind)]).toEqual([{ id: serviceId, name }]);
        expect((await libraryUse(w.otherClinicId)).kinds[String(kind)]).toBeUndefined();

        const browser = await w.as(w.owner);
        expect(((await browser.page('/settings/insurers')).body.props.used_in as Record<string, unknown>)[String(insurer)]).toBeDefined();
        expect(((await browser.page('/inventory')).body.props.kind_used_in as Record<string, unknown>)[String(kind)]).toBeDefined();
    });

    it('shows «استفاده در» on every library page', async () => {
        const browser = await w.as(w.owner);
        const usedBy = async (url: string) => Object.values((await browser.page(url)).body.props.used_in as Record<string, Array<{ id: number }>>).flat().map((s) => s.id);
        for (const url of ['/settings/letter-templates', '/settings/dental-labs']) expect(await usedBy(url), url).toContain(serviceId);
        // A path is its treatment's own (decisions/0287): the list names the treatment instead of «استفاده در».
        expect(((await browser.page('/processes')).body.props.processes as Array<{ service_id: number | null }>).some((p) => p.service_id !== null)).toBe(true);
        for (const url of ['/settings/document-texts', '/settings/appointment-types']) expect((await browser.page(url)).body.props.used_in, url).toBeTypeOf('object');
    });

    it('never reads another clinic\'s treatments or services', async () => {
        const t = (await db().selectFrom('patient_treatments').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        expect(await treatmentLinks(w.otherClinicId, [t])).toEqual({});
        expect((await libraryUse(w.otherClinicId)).letters.clearance).toBeUndefined();
    });
});
