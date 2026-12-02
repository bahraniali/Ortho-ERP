/**
 * «درخت درمان» (decisions/0207, owner's ask 2026-11-02): the clinic's treatments in a tree of categories,
 * e.g. ترمیمی ← کامپوزیت ← سه سطحی. Each treatment (a service) hangs under one category.
 *
 * Rules it guarantees:
 * - a top-level category carries a branch of dentistry (domain/services/branches.ts); every category and
 *   treatment under it shares that branch, and `services.category` always equals it, so everything
 *   that reads a treatment's branch (the patient page, letters, the calendar) keeps working;
 * - categories nest at most MAX_CATEGORY_DEPTH deep, so a treatment sits at most four levels down;
 * - a category moves only to a place that keeps the tree a tree (never under itself) and within depth;
 * - a category is removed only when it holds nothing; treatments are switched off, never deleted.
 * Changes are audited `service_category.*`.
 * Never: read or change another clinic's tree.
 */
import { clinicBranches } from '../clinic/branches.js';
import { db, transaction, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { BRANCHES, type Branch } from './branches.js';

/** How deep categories go; the treatment itself is one more level (decided by the development team under the owner's go 2026-11-02; to review). */
export const MAX_CATEGORY_DEPTH = 3;

/** One category with where it sits: its depth (1 = top) and the names from the top down. */
export interface CategoryNode { id: number; parent_id: number | null; name: string; branch: Branch; sort: number; depth: number; path: string[]; default_process: string | null }

/** The clinic's categories in tree order (each parent before its children, siblings by sort and name). No side effects. */
export async function categoryTree(clinicId: number, conn: Conn = db()): Promise<CategoryNode[]> {
    const rows = await conn.selectFrom('service_categories').select(['id', 'parent_id', 'name', 'branch', 'sort', 'default_process']).where('clinic_id', '=', clinicId).execute();
    const children = (parent: number | null) => rows.filter((r) => r.parent_id === parent).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'fa'));
    const out: CategoryNode[] = [];
    const walk = (parent: number | null, path: string[]) => {
        for (const r of children(parent)) {
            const node = { id: r.id, parent_id: r.parent_id, name: r.name, branch: r.branch as Branch, sort: r.sort, depth: path.length + 1, path: [...path, r.name], default_process: r.default_process };
            out.push(node);
            walk(r.id, node.path);
        }
    };
    walk(null, []);
    return out;
}

/**
 * A treatment's category and each one above it, nearest first: the order in which a setting made on a
 * category reaches the treatment (insurance coverage, default brands). Throws 404 for another clinic's
 * treatment. No side effects.
 */
export async function categoryChain(conn: Conn, clinicId: number, serviceId: number): Promise<number[]> {
    const s = await conn.selectFrom('services').select('category_id').where('id', '=', serviceId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    return chainFrom(await categoryTree(clinicId, conn), s.category_id);
}

/** A category and each one above it, nearest first, in an already read tree. Pure. */
export function chainFrom(tree: Array<Pick<CategoryNode, 'id' | 'parent_id'>>, categoryId: number | null): number[] {
    const chain: number[] = [];
    for (let id = categoryId; id !== null; id = tree.find((c) => c.id === id)?.parent_id ?? null) chain.push(id);
    return chain;
}

/**
 * The top-level category of a branch, made when the clinic has none yet (named as the branch is shown).
 * Used wherever a treatment is added without a place in the tree. Side effect: may insert a category.
 */
export async function rootCategoryFor(conn: Conn, clinicId: number, branch: Branch): Promise<number> {
    const found = await conn.selectFrom('service_categories').select('id').where('clinic_id', '=', clinicId).where('parent_id', 'is', null).where('branch', '=', branch).orderBy('id').executeTakeFirst();
    if (found) return found.id;
    const r = await conn.insertInto('service_categories').values({ clinic_id: clinicId, parent_id: null, name: BRANCHES[branch].label, branch, sort: Object.keys(BRANCHES).indexOf(branch) + 1 }).executeTakeFirstOrThrow();
    return Number(r.insertId);
}

const branch = z.enum(Object.keys(BRANCHES) as [Branch, ...Branch[]]);
const categorySchema = z.object({
    name: z.string().trim().min(2, 'نام را بنویسید.').max(80),
    parent_id: z.coerce.number().int().positive().nullable().optional(),
    branch: branch.optional(),
});

/**
 * Add a category. A top-level one needs its branch; a sub-category takes its parent's. Throws 404 for
 * another clinic's parent, 422 for a missing branch or a tree too deep. Side effect: audit `service_category.created`.
 */
export async function createCategory(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(categorySchema, input);
    return transaction(async (tx) => {
        const tree = await categoryTree(clinicId, tx);
        const parent = v.parent_id ? nodeOf(tree, v.parent_id) : null;
        if (!parent && !v.branch) throw ValidationError.of('branch', 'شاخهٔ درمان را انتخاب کنید.');
        // A new top category opens only in a branch the practice works in (decisions/0280).
        if (!parent && !(await clinicBranches(tx, clinicId)).includes(v.branch!)) throw ValidationError.of('branch', `«${BRANCHES[v.branch!].label}» در «بخش‌های درمانی مطب» خاموش است؛ اول آن را در مشخصات مطب روشن کنید.`);
        if (parent && parent.depth >= MAX_CATEGORY_DEPTH) throw ValidationError.of('parent_id', `دسته‌ها بیش از ${MAX_CATEGORY_DEPTH} سطح نمی‌شوند.`);
        const sort = Math.max(0, ...tree.filter((n) => n.parent_id === (parent?.id ?? null)).map((n) => n.sort)) + 1;
        const r = await tx.insertInto('service_categories').values({ clinic_id: clinicId, parent_id: parent?.id ?? null, name: v.name, branch: parent?.branch ?? v.branch!, sort }).executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await audit('service_category.created', { type: 'clinic', id: clinicId }, { category: id, name: v.name }, tx);
        return id;
    });
}

/**
 * Rename a category, move it under another parent (or to the top), or change a top-level one's branch.
 * Moving or re-branching carries the branch down to every category and treatment beneath. Throws 404
 * for another clinic's category, 422 when the move would put it under itself or too deep, or a top-level
 * one has no branch. Side effect: audit `service_category.updated`.
 */
export async function updateCategory(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const tree = await categoryTree(clinicId, tx);
        const node = nodeOf(tree, id);
        // Another clinic's category is 404 before its form is read, so nothing about it leaks.
        const v = parse(categorySchema, input);
        const parentId = v.parent_id === undefined ? node.parent_id : v.parent_id;
        const parent = parentId ? nodeOf(tree, parentId) : null;
        const subtree = subtreeOf(tree, id);
        if (parent && subtree.some((n) => n.id === parent.id)) throw ValidationError.of('parent_id', 'دسته را نمی‌شود زیر خودش برد.');
        const height = Math.max(...subtree.map((n) => n.depth)) - node.depth + 1;
        if ((parent?.depth ?? 0) + height > MAX_CATEGORY_DEPTH) throw ValidationError.of('parent_id', `دسته‌ها بیش از ${MAX_CATEGORY_DEPTH} سطح نمی‌شوند.`);
        const newBranch = parent?.branch ?? v.branch ?? node.branch;
        await tx.updateTable('service_categories').set({ name: v.name, parent_id: parent?.id ?? null }).where('id', '=', id).execute();
        if (newBranch !== node.branch) await carryBranch(tx, clinicId, subtree.map((n) => n.id), newBranch);
        await audit('service_category.updated', { type: 'clinic', id: clinicId }, { category: id, name: v.name, parent: parent?.id ?? null, branch: newBranch }, tx);
    });
}

/**
 * The path a treatment newly made in a category starts from (decisions/0231): the category's default, else
 * the nearest one above, else null, and the new treatment then gets a fresh path of one visit of its own
 * (decisions/0287: it used to run the consultation's path, so an implant offered orthodontic visits). Pure
 * over an already read tree.
 */
export function defaultProcessFrom(tree: Array<Pick<CategoryNode, 'id' | 'parent_id' | 'default_process'>>, categoryId: number | null): string | null {
    for (const id of chainFrom(tree, categoryId)) {
        const p = tree.find((c) => c.id === id)?.default_process;
        if (p) return p;
    }
    return null;
}

/**
 * Set or clear a category's default process (decisions/0231). Only new treatments take it: a treatment's
 * process is part of its published version and its care team's stages, so nothing existing changes. Inputs:
 * `{ process: code | null }`. Errors: 404 for another clinic's category, 422 on `process` for a process the
 * clinic does not have. Side effect: audit `service_category.process`.
 */
export async function setCategoryProcess(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    nodeOf(await categoryTree(clinicId), id);
    const v = parse(z.object({ process: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).nullable() }), input);
    if (v.process) {
        const found = await db().selectFrom('process_definitions').select('id').where('clinic_id', '=', clinicId).where('code', '=', v.process).executeTakeFirst();
        if (!found) throw ValidationError.of('process', 'این مسیر درمان در مطب نیست.');
    }
    await db().updateTable('service_categories').set({ default_process: v.process }).where('id', '=', id).where('clinic_id', '=', clinicId).execute();
    await audit('service_category.process', { type: 'clinic', id: clinicId }, { category: id, process: v.process });
}

/**
 * Remove an empty category. Throws 404 for another clinic's, 422 while it holds a category or a
 * treatment. Side effect: audit `service_category.removed`.
 */
export async function removeCategory(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const tree = await categoryTree(clinicId, tx);
        nodeOf(tree, id);
        const services = await tx.selectFrom('services').select('id').where('clinic_id', '=', clinicId).where('category_id', '=', id).executeTakeFirst();
        if (tree.some((n) => n.parent_id === id) || services) throw ValidationError.of('category', 'این دسته خالی نیست؛ اول درمان‌ها و زیردسته‌هایش را جابه‌جا کنید.');
        // Its contract layers (decisions/0230) belong to nothing once it is gone.
        await tx.deleteFrom('contract_layers').where('clinic_id', '=', clinicId).where('scope', '=', 'category').where('target_id', '=', id).execute();
        await tx.deleteFrom('service_categories').where('id', '=', id).execute();
        await audit('service_category.removed', { type: 'clinic', id: clinicId }, { category: id }, tx);
    });
}

/**
 * Put a treatment under a category; it takes that category's branch. Throws 404 for another clinic's
 * category. No audit of its own: the caller audits the service change.
 */
export async function placeService(conn: Conn, clinicId: number, serviceId: number, categoryId: number): Promise<void> {
    const node = nodeOf(await categoryTree(clinicId, conn), categoryId);
    await conn.updateTable('services').set({ category_id: node.id, category: node.branch, updated_at: new Date() }).where('id', '=', serviceId).where('clinic_id', '=', clinicId).execute();
}

/** A category of the tree, or 404 (another clinic's or gone). */
function nodeOf(tree: CategoryNode[], id: number): CategoryNode {
    const node = tree.find((n) => n.id === id);
    if (!node) throw new HttpError(404);
    return node;
}

/** A category and everything beneath it. */
function subtreeOf(tree: CategoryNode[], id: number): CategoryNode[] {
    const out = tree.filter((n) => n.id === id);
    for (let i = 0; i < out.length; i++) out.push(...tree.filter((n) => n.parent_id === out[i].id));
    return out;
}

/** Give a set of categories, and the treatments in them, a new branch. */
async function carryBranch(conn: Conn, clinicId: number, ids: number[], to: Branch): Promise<void> {
    await conn.updateTable('service_categories').set({ branch: to }).where('clinic_id', '=', clinicId).where('id', 'in', ids).execute();
    await conn.updateTable('services').set({ category: to, updated_at: new Date() }).where('clinic_id', '=', clinicId).where('category_id', 'in', ids).execute();
}
