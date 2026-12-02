import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { prefillOrder } from '../src/domain/labwork/jobOrders.js';
import { unpublishedChanges } from '../src/domain/services/draftChanges.js';
import { treatmentReadiness, type ReadinessRow } from '../src/domain/services/readiness.js';
import { codeStem, serviceCodeFor } from '../src/domain/services/serviceCode.js';
import { publishService, saveServiceDraft, serviceDetail } from '../src/domain/services/store.js';
import { World } from './world.js';

/**
 * The treatment settings page (decisions/0301): codes made from names, one readiness check for the page and the
 * list, «N تغییر منتشرنشده» and lab order fields linked by a pick (the starter's drafts: clinicBranches.test.ts).
 */
describe('treatment settings page', () => {
    let w: World;
    let owner: AuthUser;

    beforeAll(async () => {
        w = await World.build();
        owner = await w.user(w.owner);
    });

    it('makes a treatment code from the name, never one the clinic has', () => {
        expect(codeStem('ترمیم کامپوزیت')).toBe('trmim_kampvzit');
        expect(codeStem('Crown 2')).toBe('crown_2');
        expect(codeStem('۱۲')).toBe('treatment');
        expect(serviceCodeFor('ترمیم', new Set(['trmim', 'trmim_2']))).toBe('trmim_3');
        expect(codeStem('ارتودنسی ثابت دو فک با براکت سرامیکی').length).toBeLessThanOrEqual(20);
    });

    it('creates «درمان جدید» from a name alone and lands on a draft', async () => {
        const browser = await w.as(w.owner);
        const r = await browser.post('/services', { name: 'ترمیم ساده', category_id: null });
        expect(r.status).toBe(303);
        const s = await db().selectFrom('services').select(['id', 'code', 'current_version_id']).where('clinic_id', '=', w.clinicId).where('name', '=', 'ترمیم ساده').executeTakeFirstOrThrow();
        expect(s.code).toMatch(/^[a-z][a-z0-9_]+$/);
        expect(s.current_version_id).toBeNull();
        // A second treatment of the same name gets a code of its own.
        await browser.post('/services', { name: 'ترمیم ساده', category_id: null });
        const codes = (await db().selectFrom('services').select('code').where('clinic_id', '=', w.clinicId).where('name', '=', 'ترمیم ساده').execute()).map((x) => x.code);
        expect(new Set(codes).size).toBe(2);
    });

    it('gives the page the same row as «آمادگی درمان‌ها», with every gap the price, publish and lab leave', async () => {
        const id = (await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).where('name', '=', 'ترمیم ساده').orderBy('id').executeTakeFirstOrThrow()).id;
        const browser = await w.as(w.owner);
        const page = (await browser.page(`/services/${id}`)).body.props;
        const list = (await treatmentReadiness(w.clinicId, { serviceId: id }))[0];
        expect(page.readiness).toEqual(JSON.parse(JSON.stringify(list)));
        const required = (list.gaps as ReadinessRow['gaps']).filter((g) => g.required).map((g) => g.section);
        expect(required).toEqual(expect.arrayContaining(['publish', 'price']));
        expect(list.ready).toBe(false);
        expect(page.changes).toBeNull();

        const d = (await serviceDetail(w.clinicId, id)).definition;
        await saveServiceDraft(owner, id, { ...d, pricing: { ...d.pricing, base: 12_000_000 }, lab: { enabled: true, works: [{ key: 'work_1', name: 'روکش', lab_id: null, price_id: null, steps: [], final_days: null, answers: {}, order_after: [], order_fields: [] }] } });
        const lab = (await treatmentReadiness(w.clinicId, { serviceId: id }))[0].gaps.filter((g) => g.section === 'lab').map((g) => g.text);
        expect(lab).toEqual(['کار «روکش» لابراتوار ندارد؛ خودکار ساخته نمی‌شود.', 'کار «روکش» بعد از هیچ جلسه‌ای سفارش داده نمی‌شود.']);
        await saveServiceDraft(owner, id, { ...d, pricing: { ...d.pricing, base: 12_000_000 } });
        await publishService(owner, id);
        const after = (await treatmentReadiness(w.clinicId, { serviceId: id }))[0];
        expect(after.gaps.filter((g) => g.required)).toEqual([]);
        expect(after.ready).toBe(true);
    });

    it('names the parts a draft changes against the published version', async () => {
        const id = (await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).where('name', '=', 'ترمیم ساده').orderBy('id').executeTakeFirstOrThrow()).id;
        const d = (await serviceDetail(w.clinicId, id)).definition;
        expect(unpublishedChanges(d, d)).toEqual([]);
        expect(unpublishedChanges(null, d)).toBeNull();
        await saveServiceDraft(owner, id, { ...d, pricing: { ...d.pricing, base: 15_000_000 }, documents: [{ kind: 'opg', required: true }] });
        expect((await serviceDetail(w.clinicId, id)).changes).toEqual(['قیمت', 'مدارک لازم']);
        // Saved again without a change, nothing more counts.
        const again = (await serviceDetail(w.clinicId, id)).definition;
        await saveServiceDraft(owner, id, again);
        expect((await serviceDetail(w.clinicId, id)).changes).toEqual(['قیمت', 'مدارک لازم']);
    });

    it('prefills a linked lab order field from its question or action, before the old same-key match', () => {
        const fields = [
            { key: 'field_1', label: 'جنس', type: 'choice' as const, required: false, options: [{ value: 'zr', label: 'زیرکونیا' }, { value: 'pfm', label: 'متال' }], from: { source: 'start' as const, key: 'question_2' } },
            { key: 'field_2', label: 'رنگ', type: 'text' as const, required: false, options: [], from: { source: 'action' as const, action: 'a_3', key: 'field_1' } },
            { key: 'jaw', label: 'فک', type: 'jaw' as const, required: false, options: [] },
        ];
        const links = { start: { question_2: 'zr', field_1: 'pfm' }, actions: { a_3: { field_1: 'A2' } } };
        expect(prefillOrder(fields, [{ field_1: 'pfm', jaw: 'lower' }], links)).toEqual({ field_1: 'zr', field_2: 'A2', jaw: 'lower' });
        // A link with no value yet falls back to the same key, as fields made before links do.
        expect(prefillOrder(fields, [{ field_1: 'pfm' }], { start: {}, actions: {} })).toEqual({ field_1: 'pfm' });
    });
});
