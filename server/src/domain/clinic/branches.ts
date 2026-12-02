/**
 * «بخش‌های درمانی مطب» (decisions/0280, owner 2026-11-08): the branches of dentistry a practice works in,
 * read from `clinics.branches`. Every orthodontic screen, visit type, action and rule follows `ortho` here, so
 * orthodontics is on only when the practice chose it.
 *
 * Rules it guarantees:
 * - `general` is always on: the consultation, emergencies and the clinic's own treatments belong to it;
 * - a stored list is read back in the order of BRANCHES, unknown codes dropped;
 * - no row value (a clinic made before migration 0220 ran, or by a path that does not choose) reads as
 *   general + orthodontics, which is what every clinic had before this switch.
 * Never: write here (branchSwitch.ts changes the list and what follows from it).
 */
import type { Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { z } from '../../lib/validate.js';
import { BRANCHES, type Branch } from '../services/branches.js';

/** The branch that is always on. */
export const ALWAYS_ON: Branch = 'general';

/** What a clinic works in when nothing was chosen: what every clinic had before decisions/0280. */
export const DEFAULT_BRANCHES: readonly Branch[] = ['general', 'ortho'];

const ORDER = Object.keys(BRANCHES) as Branch[];

/** Known codes only, `general` added, in the order of BRANCHES, each once. Pure. */
export function normalizeBranches(codes: readonly string[]): Branch[] {
    const chosen = new Set<string>([...codes, ALWAYS_ON]);
    return ORDER.filter((b) => chosen.has(b));
}

/** The branches stored in `clinics.branches`; no value reads as DEFAULT_BRANCHES. Pure. */
export function parseBranches(raw: string | null | undefined): Branch[] {
    if (raw === null || raw === undefined) return normalizeBranches(DEFAULT_BRANCHES);
    const list = readJson<unknown>(raw, null);
    return normalizeBranches(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : DEFAULT_BRANCHES);
}

/** The input shape of a branch list (a form's checkboxes); `general` need not be sent. */
export const branchListSchema = z.array(z.enum(ORDER as [Branch, ...Branch[]])).max(ORDER.length);

/** The clinic's branches. No side effects. */
export async function clinicBranches(conn: Conn, clinicId: number): Promise<Branch[]> {
    const r = await conn.selectFrom('clinics').select('branches').where('id', '=', clinicId).executeTakeFirst();
    return parseBranches(r?.branches);
}

/** Whether the clinic works in orthodontics. No side effects. */
export async function orthoOn(conn: Conn, clinicId: number): Promise<boolean> {
    return (await clinicBranches(conn, clinicId)).includes('ortho');
}
