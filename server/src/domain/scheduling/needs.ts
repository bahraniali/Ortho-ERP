/**
 * What an appointment type needs ready (phase 1.6, decisions/0054): people (a role, such as an
 * assistant), devices (a resource kind, such as the scanner) and items (a bracket kit, two
 * elastics), each with a quantity.
 *
 * Rules: at most 20 needs a type; an item is named in free text until the inventory's catalogue
 * (phase 7) gives it an id; the list only says what to prepare. Booking keeps reserving the clinician
 * and the one resource kind set on the type itself.
 * Never: name a role or resource kind the app does not know.
 */
import { readJson } from '../../db/json.js';
import { z } from '../../lib/validate.js';
import { RESOURCE_KINDS } from '../clinic/resourceKinds.js';
import { ROLES, STAFF_ROLE_KEYS, type Role } from '../identity/roles.js';

export const NEED_KINDS = { staff: 'فرد', device: 'دستگاه', item: 'اقلام' } as const;

/** One need of a type. `ref` is a role key (staff), a resource kind (device) or the item's name. */
export interface Need {
    kind: keyof typeof NEED_KINDS;
    ref: string;
    qty: number;
}

const resourceKinds = Object.keys(RESOURCE_KINDS) as [string, ...string[]];

/** The form's list, checked: unknown roles or kinds, empty names and silly quantities are refused. */
export const needsSchema = z
    .array(
        z.discriminatedUnion('kind', [
            z.object({ kind: z.literal('staff'), ref: z.enum(STAFF_ROLE_KEYS as [Role, ...Role[]]), qty: z.coerce.number().int().min(1).max(9).default(1) }),
            z.object({ kind: z.literal('device'), ref: z.enum(resourceKinds), qty: z.coerce.number().int().min(1).max(9).default(1) }),
            z.object({ kind: z.literal('item'), ref: z.string().trim().min(2, 'نام قلم را بنویسید.').max(80), qty: z.coerce.number().int().min(1).max(99).default(1) }),
        ]),
    )
    .max(20, 'حداکثر ۲۰ نیازمندی.')
    .default([]);

/** A stored list, read back; anything unreadable is an empty list. */
export function readNeeds(v: unknown): Need[] {
    const parsed = needsSchema.safeParse(readJson<unknown>(v, []));
    return parsed.success ? parsed.data : [];
}

/** A need in words: «دستیار»، «اسکنر»، «کیت براکت ×۲». */
export function needLabel(n: Need): string {
    const name = n.kind === 'staff' ? ROLES[n.ref as Role]?.label ?? n.ref : n.kind === 'device' ? RESOURCE_KINDS[n.ref as keyof typeof RESOURCE_KINDS] ?? n.ref : n.ref;
    return n.qty > 1 ? `${name} ×${n.qty.toLocaleString('fa-IR')}` : name;
}
