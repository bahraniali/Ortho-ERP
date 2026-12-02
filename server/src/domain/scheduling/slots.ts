/**
 * The slot engine: given one day's hours, blocks, bookings and capacity rules, which start times
 * can take a visit of a given type. Pure and synchronous, so the same function answers the
 * calendar, the patient's choices and the re-check inside the booking transaction.
 * Times are minutes from the clinic's midnight.
 */

export interface Interval {
    start: number;
    end: number;
}

export interface SlotType {
    id: number;
    duration: number;
    buffer: number;
    needsClinician: boolean;
    resourceKind: string | null;
    isHeavy: boolean;
}

export interface Booked {
    id: number;
    typeId: number;
    clinicianId: number | null;
    resourceId: number | null;
    start: number;
    end: number;
    buffer: number;
    isHeavy: boolean;
}

export interface CapacityRule {
    kind: 'max_per_day' | 'max_per_session' | 'max_consecutive_heavy';
    typeId: number | null;
    clinicianId: number | null;
    max: number;
}

export interface DayInput {
    type: SlotType;
    /** Working intervals per clinician (key = staff id). */
    clinicians: Map<number, Interval[]>;
    /** Resources of the needed kind with their hours; null hours = whenever the clinic works. */
    resources: Array<{ id: number; hours: Interval[] | null }>;
    /** Closed periods: whole clinic (ownerId null with type 'clinic') or one clinician / resource. */
    blocks: Array<{ ownerType: 'clinic' | 'staff' | 'resource'; ownerId: number | null } & Interval>;
    booked: Booked[];
    rules: CapacityRule[];
    /** Earliest start allowed (lead time on today); 0 for other days. */
    earliest: number;
    step: number;
    /** Afternoon starts here (minutes); used by per-session caps. */
    sessionSplit?: number;
    /** Ignore this booking (the one being moved). */
    excludeId?: number | null;
}

export interface Slot {
    start: number;
    end: number;
    clinicianId: number | null;
    resourceId: number | null;
}

export type Reason = 'no_hours' | 'lead_time' | 'blocked' | 'busy' | 'no_resource' | 'day_cap' | 'session_cap' | 'heavy_chain';

export const REASON_LABELS: Record<Reason, string> = {
    no_hours: 'ساعت کاری برای این روز تعریف نشده است',
    lead_time: 'زمان‌های باقی‌مانده امروز از حداقل فاصله رزرو نزدیک‌ترند',
    blocked: 'مطب یا پزشک در این زمان تعطیل یا در مرخصی است',
    busy: 'همه زمان‌ها رزرو شده‌اند',
    no_resource: 'صندلی یا تجهیزات آزاد نیست',
    day_cap: 'سقف روزانه این نوع نوبت پر شده است',
    session_cap: 'سقف این نوبت کاری پر شده است',
    heavy_chain: 'تعداد کارهای سنگین پشت‌سرهم به سقف رسیده است',
};

/** Capacity reasons a person with the right role may bypass; the others are physical. */
export const CAPACITY_REASONS: Reason[] = ['day_cap', 'session_cap', 'heavy_chain'];

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;
const within = (x: Interval, list: Interval[]) => list.some((h) => h.start <= x.start && x.end <= h.end);
/** Visits closer than this count as back to back for the heavy-work rule. */
const CHAIN_GAP = 15;

export interface DayResult {
    slots: Slot[];
    /** Why candidate times were refused, quotas first, then most frequent (only filled when there are no slots). */
    reasons: Reason[];
}

interface CheckOptions {
    ignoreCapacity?: boolean;
}

/** Why one exact placement is refused, or null when it fits. */
export function checkPlacement(input: DayInput, slot: Slot, opts: CheckOptions = {}): Reason | null {
    const { type } = input;
    const booked = input.booked.filter((b) => b.id !== input.excludeId);
    const span: Interval = { start: slot.start, end: slot.end };
    const padded: Interval = { start: slot.start, end: slot.end + type.buffer };
    if (slot.start < input.earliest) return 'lead_time';
    if (type.needsClinician) {
        const hours = slot.clinicianId === null ? undefined : input.clinicians.get(slot.clinicianId);
        if (!hours || !within(span, hours)) return 'no_hours';
    } else if (![...input.clinicians.values()].some((h) => within(span, h))) return 'no_hours';
    if (input.blocks.some((b) => overlaps(b, span) && (b.ownerType === 'clinic' || (b.ownerType === 'staff' && b.ownerId === slot.clinicianId) || (b.ownerType === 'resource' && b.ownerId === slot.resourceId)))) return 'blocked';
    if (slot.clinicianId !== null && booked.some((b) => b.clinicianId === slot.clinicianId && overlaps({ start: b.start, end: b.end + b.buffer }, padded))) return 'busy';
    if (type.resourceKind) {
        const r = input.resources.find((x) => x.id === slot.resourceId);
        if (!r || (r.hours && !within(span, r.hours))) return 'no_resource';
        if (booked.some((b) => b.resourceId === slot.resourceId && overlaps({ start: b.start, end: b.end + b.buffer }, padded))) return 'no_resource';
    }
    if (opts.ignoreCapacity) return null;
    const split = input.sessionSplit ?? 13 * 60;
    for (const rule of input.rules) {
        if (rule.kind !== 'max_consecutive_heavy' && rule.typeId !== null && rule.typeId !== type.id) continue;
        if (rule.clinicianId !== null && rule.clinicianId !== slot.clinicianId) continue;
        const scope = booked.filter((b) => (rule.typeId === null || b.typeId === rule.typeId) && (rule.clinicianId === null || b.clinicianId === rule.clinicianId));
        if (rule.kind === 'max_per_day' && scope.length + 1 > rule.max) return 'day_cap';
        if (rule.kind === 'max_per_session') {
            const morning = slot.start < split;
            if (scope.filter((b) => b.start < split === morning).length + 1 > rule.max) return 'session_cap';
        }
        if (rule.kind === 'max_consecutive_heavy' && type.isHeavy) {
            const mine = booked.filter((b) => b.isHeavy && b.clinicianId === slot.clinicianId).concat([{ id: -1, typeId: type.id, clinicianId: slot.clinicianId, resourceId: slot.resourceId, start: slot.start, end: slot.end, buffer: type.buffer, isHeavy: true }]);
            mine.sort((a, b) => a.start - b.start);
            const at = mine.findIndex((b) => b.id === -1);
            let len = 1;
            for (let i = at; i > 0 && mine[i].start - (mine[i - 1].end + mine[i - 1].buffer) <= CHAIN_GAP; i--) len++;
            for (let i = at; i < mine.length - 1 && mine[i + 1].start - (mine[i].end + mine[i].buffer) <= CHAIN_GAP; i++) len++;
            if (len > rule.max) return 'heavy_chain';
        }
    }
    return null;
}

/** Every start time (on the step grid) where the visit fits, with a clinician and a resource. */
export function daySlots(input: DayInput, opts: CheckOptions = {}): DayResult {
    const { type } = input;
    const slots: Slot[] = [];
    const counts = new Map<Reason, number>();
    const clinicianIds: Array<number | null> = type.needsClinician ? [...input.clinicians.keys()] : [null];
    const resourceIds: Array<number | null> = type.resourceKind ? input.resources.map((r) => r.id) : [null];
    if (!clinicianIds.length || !input.clinicians.size) return { slots: [], reasons: ['no_hours'] };
    const starts = new Set<number>();
    for (const [cid, hours] of input.clinicians) {
        if (type.needsClinician || cid === [...input.clinicians.keys()][0]) {
            for (const h of hours) for (let t = Math.ceil(h.start / input.step) * input.step; t + type.duration <= h.end; t += input.step) starts.add(t);
        }
    }
    if (!type.needsClinician) for (const hours of input.clinicians.values()) for (const h of hours) for (let t = Math.ceil(h.start / input.step) * input.step; t + type.duration <= h.end; t += input.step) starts.add(t);
    for (const t of [...starts].sort((a, b) => a - b)) {
        let found: Slot | null = null;
        let reason: Reason | null = null;
        for (const cid of clinicianIds) {
            for (const rid of resourceIds) {
                const s: Slot = { start: t, end: t + type.duration, clinicianId: cid, resourceId: rid };
                const why = checkPlacement(input, s, opts);
                if (!why) {
                    found = s;
                    break;
                }
                // Keep the most specific refusal (a capacity reason over plain hours).
                if (!reason || reason === 'no_hours') reason = why;
            }
            if (found) break;
        }
        if (found) slots.push(found);
        else if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
    // A quota that closes free time explains the day best (and can be overridden), so it leads.
    const rank = (r: Reason) => (CAPACITY_REASONS.includes(r) ? 1 : 0);
    const reasons = slots.length ? [] : ([...counts.entries()].sort((a, b) => rank(b[0]) - rank(a[0]) || b[1] - a[1]).map(([r]) => r) as Reason[]);
    return { slots, reasons: reasons.length || slots.length ? reasons : ['no_hours'] };
}
