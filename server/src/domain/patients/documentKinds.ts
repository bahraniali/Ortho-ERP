/**
 * Each clinic's list of document kinds (phase 3.1, decisions/0064): the base catalogue
 * (documentCatalogue.ts) with the clinic's own kinds on top and the base kinds it hid left out of
 * new files.
 *
 * Rules:
 * - a clinic only adds its own kinds or hides base ones (the per-clinic policy pattern; owner's needs
 *   analysis 2026-10-27). A hidden kind is no longer offered for new files; documents already filed
 *   under it keep their label;
 * - a clinic's own kinds are for filing only: prerequisites and process steps name base kinds, so a
 *   service definition never depends on one clinic's list (decided by the development team 2026-10-30; to review).
 * Never: delete a kind (documents point at it), or let one clinic see another's kinds.
 */
import { randomBytes } from 'node:crypto';
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { BASE, BASE_GROUP, GROUPS, PHASES, type Group, type Validity } from './documentCatalogue.js';
import { parseValidity } from './documentValidity.js';

/** One kind as a clinic sees it. */
export interface Kind {
    code: string;
    group: Group;
    label: string;
    hidden: boolean;
    custom: boolean;
    /** How long a document of this kind serves a new treatment (decisions/0197). */
    validity: Validity;
}

/** The clinic's whole list: the base kinds (hidden or not) and its own, in offering order. */
export async function clinicKinds(clinicId: number): Promise<Kind[]> {
    const rows = await db().selectFrom('document_kinds').select(['code', 'group_key', 'label', 'hidden', 'validity']).where('clinic_id', '=', clinicId).orderBy('id').execute();
    const own = new Map(rows.map((r) => [r.code, r]));
    const base = BASE.map((k) => ({ ...k, hidden: !!own.get(k.code)?.hidden, custom: false, validity: parseValidity(own.get(k.code)?.validity, k.code) }));
    const custom = rows.filter((r) => !BASE_GROUP[r.code]).map((r) => ({ code: r.code, group: r.group_key as Group, label: r.label ?? r.code, hidden: !!r.hidden, custom: true, validity: parseValidity(r.validity, r.code) }));
    // A clinic's own kinds sit at the end of their group.
    return (Object.keys(GROUPS) as Group[]).flatMap((g) => [...base.filter((k) => k.group === g), ...custom.filter((k) => k.group === g)]);
}

/** Labels of every kind the clinic has ever had, hidden ones included: for showing filed documents. */
export async function kindLabels(clinicId: number): Promise<Record<string, string>> {
    return Object.fromEntries((await clinicKinds(clinicId)).map((k) => [k.code, k.label]));
}

const addSchema = z.object({
    group: z.enum(Object.keys(GROUPS) as [Group, ...Group[]]),
    label: z.string().trim().min(2, 'نام نوع را بنویسید.').max(80),
});

/**
 * Add a clinic's own kind to a group. Throws ValidationError('label') when the clinic already has a
 * kind with that name. Side effects: audit `document_kind.added`.
 */
export async function addKind(user: AuthUser, input: unknown): Promise<string> {
    const k = parse(addSchema, input);
    const clinicId = user.clinic!.clinicId;
    if ((await clinicKinds(clinicId)).some((x) => x.label === k.label)) throw ValidationError.of('label', 'نوعی با همین نام هست.');
    // A code nobody types: base codes are plain words, so the prefix keeps the two apart for good.
    const code = `c_${randomBytes(4).toString('hex')}`;
    await db().insertInto('document_kinds').values({ clinic_id: clinicId, code, group_key: k.group, label: k.label, hidden: 0, created_by: user.id }).execute();
    await audit('document_kind.added', { type: 'clinic', id: clinicId }, { code, group: k.group });
    return code;
}

/**
 * Hide a kind from new files, or offer it again. Throws 404 for a code the clinic does not have.
 * Side effects: audit `document_kind.hidden` / `document_kind.shown`.
 */
export async function setKindHidden(user: AuthUser, code: string, hidden: boolean): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const kind = (await clinicKinds(clinicId)).find((k) => k.code === code);
    if (!kind) throw new HttpError(404);
    // A base kind gets its row only when a clinic first hides it.
    await db()
        .insertInto('document_kinds')
        .values({ clinic_id: clinicId, code, group_key: kind.group, label: kind.custom ? kind.label : null, hidden: hidden ? 1 : 0, created_by: user.id })
        .onDuplicateKeyUpdate({ hidden: hidden ? 1 : 0 })
        .execute();
    await audit(hidden ? 'document_kind.hidden' : 'document_kind.shown', { type: 'clinic', id: clinicId }, { code });
}

const validitySchema = z.union([z.literal('always'), z.literal('treatment'), z.coerce.number().int().min(1, 'دست‌کم یک ماه.').max(120, 'حداکثر ۱۲۰ ماه.')]);

/**
 * Set how long a kind's documents serve a new treatment (decisions/0197): 'always', 'treatment' or
 * months. Throws 404 for a code the clinic does not have, ValidationError('validity') for a bad value.
 * Side effects: audit `document_kind.validity`.
 */
export async function setKindValidity(user: AuthUser, code: string, input: unknown): Promise<void> {
    const parsed = validitySchema.safeParse(input);
    if (!parsed.success) throw ValidationError.of('validity', 'اعتبار معتبر نیست.');
    const clinicId = user.clinic!.clinicId;
    const kind = (await clinicKinds(clinicId)).find((k) => k.code === code);
    if (!kind) throw new HttpError(404);
    const validity = String(parsed.data);
    await db()
        .insertInto('document_kinds')
        .values({ clinic_id: clinicId, code, group_key: kind.group, label: kind.custom ? kind.label : null, hidden: kind.hidden ? 1 : 0, validity, created_by: user.id })
        .onDuplicateKeyUpdate({ validity })
        .execute();
    await audit('document_kind.validity', { type: 'clinic', id: clinicId }, { code, validity });
}

/** One group of kinds offered for a new document, with the phases its documents can take. */
export interface PickerGroup {
    key: Group;
    label: string;
    phases: Array<{ value: string; label: string }>;
    kinds: Array<{ code: string; label: string }>;
}

/** The kinds a new document may take in this clinic, by group (hidden ones left out). */
export async function kindPicker(clinicId: number): Promise<PickerGroup[]> {
    const kinds = (await clinicKinds(clinicId)).filter((k) => !k.hidden);
    return (Object.keys(GROUPS) as Group[])
        .map((g) => ({ key: g, label: GROUPS[g].label, phases: GROUPS[g].phases.map((p) => ({ value: p, label: PHASES[p] })), kinds: kinds.filter((k) => k.group === g).map(({ code, label }) => ({ code, label })) }))
        .filter((g) => g.kinds.length > 0);
}
