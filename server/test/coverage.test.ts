import fs from 'node:fs';
import { sql } from 'kysely';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { coverageForService, removeCoverage, saveCoverage, splitPrice, type CoverageTerms } from '../src/domain/payments/coverage.js';
import { saveInsurer } from '../src/domain/payments/insurance.js';
import { createCategory, placeService } from '../src/domain/services/categories.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { World } from './world.js';

const terms = (t: Partial<CoverageTerms>): CoverageTerms => ({ covered: true, ceiling_percent: null, ceiling_rials: null, franchise_percent: 0, free_remainder: true, yearly_limit: null, needs_approval: false, ...t });

/** «پوشش بیمه»: how a price splits, and the nearest row of the tree winning (decisions/0212). */
describe('insurance coverage', () => {
    it('splits a price into insurer, franchise, free remainder and what the clinic waives', () => {
        expect(splitPrice(10_000_000, null)).toEqual({ insurer: 0, franchise: 0, remainder: 10_000_000, waived: 0 });
        expect(splitPrice(10_000_000, terms({ covered: false }))).toEqual({ insurer: 0, franchise: 0, remainder: 10_000_000, waived: 0 });
        expect(splitPrice(10_000_000, terms({ ceiling_percent: 70 }))).toEqual({ insurer: 7_000_000, franchise: 0, remainder: 3_000_000, waived: 0 });
        // The lesser of the percent and the rials ceiling, then the patient's franchise of that.
        expect(splitPrice(10_000_000, terms({ ceiling_percent: 70, ceiling_rials: 5_000_000, franchise_percent: 10 }))).toEqual({ insurer: 4_500_000, franchise: 500_000, remainder: 5_000_000, waived: 0 });
        // No free remainder: the clinic works at the insurer's tariff and waives the rest.
        expect(splitPrice(10_000_000, terms({ ceiling_rials: 6_000_000, free_remainder: false }))).toEqual({ insurer: 6_000_000, franchise: 0, remainder: 0, waived: 4_000_000 });
        expect(splitPrice(0, terms({ ceiling_percent: 70 }))).toEqual({ insurer: 0, franchise: 0, remainder: 0, waived: 0 });
        const odd = splitPrice(333, terms({ ceiling_percent: 50, franchise_percent: 33 }));
        expect(odd.insurer + odd.franchise + odd.remainder + odd.waived).toBe(333);
    });

    describe('rows', () => {
        let w: World;
        let owner: AuthUser;
        let insurer: number;
        let service: number;
        let child: number;
        const effective = async () => (await coverageForService(w.clinicId, service)).get(insurer);

        beforeAll(async () => {
            w = await World.build();
            owner = await w.user(w.owner);
            insurer = await saveInsurer(owner, { name: 'بیمهٔ قراردادی' });
            service = await w.serviceId('ortho_fixed');
            const root = (await db().selectFrom('services').select('category_id').where('id', '=', service).executeTakeFirstOrThrow()).category_id!;
            child = await createCategory(owner, { name: 'ثابت', parent_id: root });
            await placeService(db(), w.clinicId, service, child);
        });

        it('covers nothing until a row applies, then the nearest row wins', async () => {
            expect(await effective()).toBeNull();
            await saveCoverage(owner, insurer, { target: 'all', covered: true, ceiling_percent: 50 });
            expect((await effective())!.from.target).toBe('all');
            const root = (await db().selectFrom('service_categories').select('parent_id').where('id', '=', child).executeTakeFirstOrThrow()).parent_id!;
            await saveCoverage(owner, insurer, { target: 'category', target_id: root, covered: true, ceiling_percent: 60 });
            expect((await effective())!.terms.ceiling_percent).toBe(60);
            await saveCoverage(owner, insurer, { target: 'service', target_id: service, covered: false });
            expect((await effective())!.terms.covered).toBe(false);
            const own = (await effective())!.from.id;
            await removeCoverage(owner, insurer, own);
            expect((await effective())!.from).toMatchObject({ target: 'category', target_id: root });
        });

        it('replaces a target\'s row on save and keeps other clinics out', async () => {
            await saveCoverage(owner, insurer, { target: 'service', target_id: service, covered: true, ceiling_rials: 3_000_000 });
            await saveCoverage(owner, insurer, { target: 'service', target_id: service, covered: true, ceiling_rials: 4_000_000 });
            expect((await effective())!.terms.ceiling_rials).toBe(4_000_000);
            const other = await w.user(w.otherOwner);
            await expect(saveCoverage(other, insurer, { target: 'all', covered: true })).rejects.toMatchObject({ status: 404 });
            const theirs = await saveInsurer(other, { name: 'بیمهٔ مطب دیگر' });
            await expect(saveCoverage(other, theirs, { target: 'service', target_id: service, covered: true })).rejects.toMatchObject({ errors: { target_id: expect.any(String) } });
            await expect(coverageForService(w.otherClinicId, service)).rejects.toMatchObject({ status: 404 });
        });

        it('shows the same rows on the insurer\'s page and the treatment\'s «بیمه» tab', async () => {
            const browser = await w.as(w.owner);
            const page = (await browser.page('/settings/insurers')).body.props;
            const mine = (page.coverage as Array<{ insurer_id: number; target: string }>).filter((r) => r.insurer_id === insurer);
            const tab = ((await browser.page(`/services/${service}`)).body.props.insurance as Array<{ insurer: { id: number }; coverage: { from: { target: string } } | null }>).find((c) => c.insurer.id === insurer)!;
            expect(mine.map((r) => r.target)).toContain(tab.coverage!.from.target);
            expect((await browser.put(`/settings/insurers/${insurer}/coverage`, { target: 'service', target_id: service, covered: true, ceiling_percent: 101 })).status).toBe(422);
        });

        it('turns an insurer\'s old percent and ceiling into its «all» row (migration 0176)', async () => {
            const old = Number((await db().insertInto('insurers').values({ clinic_id: w.clinicId, name: 'بیمهٔ قدیمی', share_percent: 40, ceiling_rials: 2_000_000 }).executeTakeFirstOrThrow()).insertId);
            const sqlText = fs.readFileSync(new URL('../migrations/0176_insurance_coverage.sql', import.meta.url), 'utf8');
            await sql.raw(sqlText.slice(sqlText.lastIndexOf('INSERT IGNORE'))).execute(db());
            const c = (await coverageForService(w.clinicId, service)).get(old)!;
            expect(c.from.target).toBe('all');
            expect(splitPrice(10_000_000, c.terms)).toEqual({ insurer: 2_000_000, franchise: 0, remainder: 8_000_000, waived: 0 });
        });
    });
});
