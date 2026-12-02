import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { categoryTree, createCategory, MAX_CATEGORY_DEPTH, removeCategory, updateCategory } from '../src/domain/services/categories.js';
import { updateServiceMeta } from '../src/domain/services/store.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { World } from './world.js';

/** «درخت درمان»: categories, depth, moves and the branch they carry (decisions/0207). */
describe('treatment tree', () => {
    let w: World;
    let owner: AuthUser;
    const branchOf = async (serviceId: number) => (await db().selectFrom('services').select(['category', 'category_id']).where('id', '=', serviceId).executeTakeFirstOrThrow());

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
    });

    it('puts every starter treatment under its branch\'s top category', async () => {
        const tree = await categoryTree(w.clinicId);
        const ortho = tree.find((c) => c.depth === 1 && c.branch === 'ortho')!;
        expect(ortho.name).toBe('ارتودنسی');
        expect((await branchOf(await w.serviceId('ortho_fixed'))).category_id).toBe(ortho.id);
        expect(await db().selectFrom('services').select('id').where('category_id', 'is', null).execute()).toEqual([]);
    });

    it('nests sub-categories that take the parent\'s branch, within the depth limit', async () => {
        const top = await createCategory(owner, { name: 'ترمیمی', branch: 'restorative' });
        const composite = await createCategory(owner, { name: 'کامپوزیت', parent_id: top });
        const third = await createCategory(owner, { name: 'قدامی', parent_id: composite, branch: 'ortho' });
        const tree = await categoryTree(w.clinicId);
        expect(tree.find((c) => c.id === third)).toMatchObject({ branch: 'restorative', depth: MAX_CATEGORY_DEPTH, path: ['ترمیمی', 'کامپوزیت', 'قدامی'] });
        await expect(createCategory(owner, { name: 'خیلی عمیق', parent_id: third })).rejects.toMatchObject({ errors: { parent_id: expect.any(String) } });
        await expect(createCategory(owner, { name: 'بی‌شاخه' })).rejects.toMatchObject({ errors: { branch: expect.any(String) } });
    });

    it('moves a treatment under a category and gives it that branch', async () => {
        const composite = (await categoryTree(w.clinicId)).find((c) => c.name === 'کامپوزیت')!;
        const service = await w.serviceId('ortho_fixed');
        await updateServiceMeta(owner, service, { name: 'ارتودنسی ثابت', category_id: composite.id });
        expect(await branchOf(service)).toEqual({ category: 'restorative', category_id: composite.id });
    });

    it('carries a new branch down to everything beneath, and never moves a category under itself', async () => {
        const tree = await categoryTree(w.clinicId);
        const top = tree.find((c) => c.name === 'ترمیمی')!;
        const composite = tree.find((c) => c.name === 'کامپوزیت')!;
        await expect(updateCategory(owner, top.id, { name: 'ترمیمی', parent_id: composite.id })).rejects.toMatchObject({ errors: { parent_id: expect.any(String) } });
        await updateCategory(owner, top.id, { name: 'زیبایی و ترمیمی', branch: 'cosmetic' });
        expect((await categoryTree(w.clinicId)).filter((c) => c.path[0] === 'زیبایی و ترمیمی').every((c) => c.branch === 'cosmetic')).toBe(true);
        expect((await branchOf(await w.serviceId('ortho_fixed'))).category).toBe('cosmetic');
    });

    it('removes only an empty category, and keeps other clinics out', async () => {
        const tree = await categoryTree(w.clinicId);
        const composite = tree.find((c) => c.name === 'کامپوزیت')!;
        await expect(removeCategory(owner, composite.id)).rejects.toMatchObject({ errors: { category: expect.any(String) } });
        const third = tree.find((c) => c.name === 'قدامی')!;
        await removeCategory(owner, third.id);
        expect((await categoryTree(w.clinicId)).some((c) => c.id === third.id)).toBe(false);
        const other = await w.user(w.otherOwner);
        await expect(updateCategory(other, composite.id, { name: 'دزدی' })).rejects.toMatchObject({ status: 404 });
    });

    it('serves the tree page and its forms', async () => {
        const browser = await w.as(w.owner);
        const page = await browser.page('/services');
        expect(page.status).toBe(200);
        expect(page.body.props.categories.length).toBeGreaterThan(0);
        expect((await browser.post('/services/categories', { name: 'جراحی', branch: 'surgery' })).status).toBe(303);
    });
});
