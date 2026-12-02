import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { saveDefaultBrand } from '../src/domain/inventory/brands.js';
import { itemOf, saveItem } from '../src/domain/inventory/items.js';
import { saveCoverage } from '../src/domain/payments/coverage.js';
import { saveInsurer } from '../src/domain/payments/insurance.js';
import { treatmentReadiness, type ReadinessRow } from '../src/domain/services/readiness.js';
import { publishService, readDefinition, saveServiceDraft, serviceDetail } from '../src/domain/services/store.js';
import { treatmentDoctors } from '../src/domain/services/treatmentDoctors.js';
import { World } from './world.js';

/** «آمادگی درمان‌ها» (decisions/0241): one row per treatment, a dot per section, bulk doctors and «کپی از درمان دیگر». */
describe('treatment readiness', () => {
    let w: World;
    let owner: AuthUser;
    let fixed: number;
    let aligner: number;
    const rowOf = async (id: number): Promise<ReadinessRow> => (await treatmentReadiness(w.clinicId)).find((r) => r.id === id)!;
    const ownType = (service: number, code: string) => db().insertInto('appointment_types').values({ clinic_id: w.clinicId, service_id: service, code, name: code, duration_min: 20 }).execute();

    beforeAll(async () => {
        w = await World.build();
        owner = await w.user(w.owner);
        fixed = await w.serviceId('ortho_fixed');
        aligner = await w.serviceId('ortho_aligner');
        // A complete treatment: a published price, its own visit type, a covering insurer and a default brand.
        const d = (await serviceDetail(w.clinicId, fixed)).definition;
        await saveServiceDraft(owner, fixed, { ...d, pricing: { ...d.pricing, base: 50_000_000 } });
        await publishService(owner, fixed);
        await ownType(fixed, 'fixed_own');
        const insurer = await saveInsurer(owner, { name: 'بیمهٔ قراردادی' });
        await saveCoverage(owner, insurer, { target: 'all', covered: true, ceiling_percent: 50 });
        const item = await saveItem(owner, null, { name: 'باندینگ الف', category: 'bonding', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 1 });
        await saveDefaultBrand(owner, { kind_id: (await itemOf(w.clinicId, item)).kind.id, item_id: item, staff_id: 0, target: 'service', target_id: fixed });
    });

    it('shows a complete treatment ready, with its optional notes apart', async () => {
        const row = await rowOf(fixed);
        expect(row.category_path.length).toBeGreaterThan(0);
        expect(row.cells).toEqual({ price: 'ok', visits: 'ok', doctors: 'ok', fee: 'none', process: 'ok', contract: 'ok', insurance: 'ok', materials: 'ok', lab: 'na', conditions: 'ok', advice: 'none' });
        // One check for the page and the list (decisions/0301): nothing required is missing, the rest are notes.
        expect(row.ready).toBe(true);
        expect(row.gaps.filter((g) => g.required)).toEqual([]);
        expect(row.gaps.map((g) => g.section).sort()).toEqual(['advice', 'fee']);
    });

    it('shows a treatment without a price or a default brand as missing them', async () => {
        const row = await rowOf(aligner);
        expect(row.cells.price).toBe('none');
        expect(row.cells.materials).toBe('none');
        // The starter's general visit types and published process count.
        expect(row.cells.visits).toBe('ok');
        expect(row.cells.process).toBe('ok');
    });

    it('warns when a draft would change a section on publish', async () => {
        const d = (await serviceDetail(w.clinicId, fixed)).definition;
        await saveServiceDraft(owner, fixed, { ...d, pricing: { ...d.pricing, base: 0 } });
        expect((await rowOf(fixed)).cells.price).toBe('warn');
        await saveServiceDraft(owner, fixed, d);
        expect((await rowOf(fixed)).cells.price).toBe('ok');
    });

    it('serves the table with the tree page and as JSON for refresh', async () => {
        const browser = await w.as(w.owner);
        const page = (await browser.page('/services')).body.props.readiness as ReadinessRow[];
        expect(page.some((r) => r.id === fixed)).toBe(true);
        const json = await browser.json('/services/readiness.json');
        expect(json.status).toBe(200);
        expect((json.body.rows as ReadinessRow[]).map((r) => r.id)).toEqual(page.map((r) => r.id));
    });

    it('applies one doctor to many treatments at once and skips those without an own type', async () => {
        const browser = await w.as(w.owner);
        await db().deleteFrom('clinician_types').where('staff_id', '=', w.clinicianStaffId).execute();
        const standing = async (id: number) => (await treatmentDoctors(w.clinicId, id)).doctors.find((d) => d.id === w.clinicianStaffId)!.allowed;
        const r = await browser.put('/services/doctors/bulk', { service_ids: [fixed, aligner], staff_id: w.clinicianStaffId, allowed: false });
        expect(r.status).toBe(303);
        expect(await standing(fixed)).toBe('no');
        // The aligner has no own type: left as it was, named in the flash, not a 422 for the whole batch.
        expect(await standing(aligner)).toBe('no');
        await ownType(aligner, 'aligner_own');
        expect(await standing(aligner)).toBe('no');
        await browser.put('/services/doctors/bulk', { service_ids: [fixed, aligner], staff_id: w.clinicianStaffId, allowed: true });
        expect(await standing(fixed)).toBe('yes');
        expect(await standing(aligner)).toBe('yes');
        expect((await rowOf(fixed)).cells.doctors).toBe('ok');
        const audits = await db().selectFrom('audit_logs').select('data').where('action', '=', 'doctor.updated').execute();
        expect(audits.some((a) => readJson<{ from?: string; bulk?: boolean }>(a.data, {}).bulk)).toBe(true);
        expect((await browser.put('/services/doctors/bulk', { service_ids: [], staff_id: w.clinicianStaffId, allowed: true })).status).toBe(422);
    });

    it('copies a published definition into a new treatment\'s draft, with sessions on visits of its own', async () => {
        const browser = await w.as(w.owner);
        const source = readDefinition((await db().selectFrom('services as s').innerJoin('service_versions as v', 'v.id', 's.current_version_id').select('v.definition').where('s.id', '=', fixed).executeTakeFirstOrThrow()).definition);
        const category = (await db().selectFrom('services').select('category_id').where('id', '=', fixed).executeTakeFirstOrThrow()).category_id;
        const r = await browser.post('/services', { code: 'fixed_copy', name: 'ارتودنسی ثابت ۲', category_id: category, copy_from: fixed });
        expect(r.status).toBe(303);
        const copy = await w.serviceId('fixed_copy');
        const draft = (await serviceDetail(w.clinicId, copy)).definition;
        // The starter's bonding, adjustment and debond are the source's own types (decisions/0209): the copy gets visits of its own in their place (decisions/0296).
        const own = (await db().selectFrom('appointment_types').select('code').where('service_id', '=', fixed).execute()).map((t) => t.code);
        expect(own).toContain('bonding');
        const copied = (await db().selectFrom('appointment_types').select('code').where('service_id', '=', copy).execute()).map((t) => t.code);
        const sessions = source.sessions ?? [];
        expect(copied.length).toBe(sessions.filter((s) => own.includes(s.visit)).length);
        expect(copied.some((c) => own.includes(c))).toBe(false);
        // It runs a copy of the source's path of its own.
        const path = await db().selectFrom('process_definitions').select(['code', 'service_id']).where('clinic_id', '=', w.clinicId).where('code', '=', draft.process).executeTakeFirstOrThrow();
        expect(path.service_id).toBe(copy);
        expect(draft.shape).toBe(source.shape);
        expect((draft.sessions ?? []).map(({ visit: _v, ...s }) => s)).toEqual(sessions.map(({ visit: _v, ...s }) => s));
        for (const [i, s] of (draft.sessions ?? []).entries()) expect(own.includes(sessions[i].visit) ? copied.includes(s.visit) : s.visit === sessions[i].visit).toBe(true);
        expect(draft.appointment_types.some((c) => own.includes(c))).toBe(false);
        // It owns a copy of the source's actions, same codes (decisions/0288).
        expect(draft.own_actions).toEqual(source.own_actions);
        expect(draft.pricing).toEqual(source.pricing);
        expect(draft.pricing.base).toBe(50_000_000);
        // Nothing else outside the definition follows: no layers, coverage rows or brands.
        expect(await db().selectFrom('material_defaults').select('id').where('target', '=', 'service').where('target_id', '=', copy).execute()).toEqual([]);
        const other = await w.as(w.otherOwner);
        expect((await other.post('/services', { code: 'stolen', name: 'کپی از مطب دیگر', copy_from: fixed })).status).toBe(422);
    });
});
