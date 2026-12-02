/**
 * «باشگاه بیماران» (decisions/0335): the clinic's settings (on/off, points per event, levels), its rewards, a patient's
 * balance and level, and spending points on a reward at the desk.
 * Rules it guarantees:
 * - off until the clinic switches it on; while off nothing is earned and nothing is shown to the patient;
 * - the balance is the sum of the points ledger; a reward is spent only from a balance that covers it, under the
 *   patient's row lock, so two desks cannot spend the same points;
 * - a discount reward never writes to the ledger itself: it becomes a reward suggestion in «تشویق و جریمه» that finance
 *   approves (decisions/0080); a dismissed one gives the points back (incentives.ts calls refundClubReward);
 * - the level follows points earned (spending never lowers it).
 * Never: read or change another clinic's club, or give points for events before the club was switched on.
 */
import { randomUUID } from 'node:crypto';
import { db, transaction, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { CLUB_EVENTS, CLUB_LEVELS, CLUB_REWARD_KINDS, type ClubEvent, type ClubLevel, type ClubRewardKind } from '../../../../shared/club.js';

const EVENT_KEYS = Object.keys(CLUB_EVENTS) as ClubEvent[];

/** The club's settings as the clinic set them, or the starting ones (off). */
export interface ClubSettingsView { enabled: boolean; enabled_at: Date | null; points: Record<ClubEvent, number>; levels: ClubLevel[] }

const startingPoints = () => Object.fromEntries(EVENT_KEYS.map((k) => [k, CLUB_EVENTS[k].points])) as Record<ClubEvent, number>;

/** The clinic's club settings; the starting ones (off) when it never saved any. */
export async function clubSettings(clinicId: number, conn: Tx | ReturnType<typeof db> = db()): Promise<ClubSettingsView> {
    const row = await conn.selectFrom('club_settings').selectAll().where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) return { enabled: false, enabled_at: null, points: startingPoints(), levels: CLUB_LEVELS };
    return { enabled: row.enabled === 1, enabled_at: row.enabled_at, points: { ...startingPoints(), ...readJson<Partial<Record<ClubEvent, number>>>(row.points, {}) }, levels: readJson<ClubLevel[]>(row.levels, CLUB_LEVELS) };
}

const settingsSchema = z.object({
    enabled: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
    points: z.object(Object.fromEntries(EVENT_KEYS.map((k) => [k, z.coerce.number({ invalid_type_error: 'عدد بنویسید.' }).int('عدد درست بنویسید.').min(0, 'امتیاز منفی نمی‌شود.').max(100_000)]))),
    levels: z
        .array(z.object({ name: z.string().trim().min(2, 'نام سطح را بنویسید.').max(40), min: z.coerce.number().int().min(0).max(10_000_000) }))
        .min(1, 'دست‌کم یک سطح بگذارید.')
        .max(8)
        .transform((ls) => [...ls].sort((a, b) => a.min - b.min))
        .refine((ls) => ls[0]!.min === 0, { message: 'سطح اول از امتیاز صفر شروع می‌شود.' })
        .refine((ls) => new Set(ls.map((l) => l.min)).size === ls.length, { message: 'دو سطح با یک امتیاز شروع نمی‌شوند.' }),
});

/**
 * Save the club's settings. Switching it on stamps `enabled_at`: only what happens from then earns points. Errors: 422.
 * Side effect: audit `club.settings`.
 */
export async function saveClubSettings(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(settingsSchema, input);
    const before = await clubSettings(clinicId);
    const enabledAt = v.enabled ? (before.enabled ? before.enabled_at : new Date()) : null;
    const values = { enabled: v.enabled ? 1 : 0, enabled_at: enabledAt, points: toJson(v.points), levels: toJson(v.levels), updated_by: user.id, updated_at: new Date() };
    await db().insertInto('club_settings').values({ clinic_id: clinicId, ...values }).onDuplicateKeyUpdate(values).execute();
    await audit('club.settings', { type: 'clinic', id: clinicId }, { enabled: v.enabled, points: v.points, levels: v.levels.length });
}

/** The `rule_id` of a suggestion made by spending club points rather than by a rule of «تشویق و جریمه». */
export const CLUB_RULE_ID = 0;

/** One reward of the clinic. */
export interface ClubReward { id: number; title: string; cost: number; kind: ClubRewardKind; amount: number | null; is_active: boolean }

/** The clinic's rewards, cheapest first; active ones only when asked. */
export async function clubRewards(clinicId: number, activeOnly = false): Promise<ClubReward[]> {
    let q = db().selectFrom('club_rewards').select(['id', 'title', 'cost', 'kind', 'amount', 'is_active']).where('clinic_id', '=', clinicId);
    if (activeOnly) q = q.where('is_active', '=', 1);
    return (await q.orderBy('cost').orderBy('id').execute()).map((r) => ({ ...r, kind: r.kind as ClubRewardKind, amount: r.amount === null ? null : Number(r.amount), is_active: r.is_active === 1 }));
}

const rewardSchema = z
    .object({
        title: z.string().trim().min(2, 'نام جایزه را بنویسید.').max(120),
        cost: z.coerce.number({ invalid_type_error: 'امتیاز لازم را بنویسید.' }).int().min(1, 'دست‌کم یک امتیاز.').max(10_000_000),
        kind: z.enum(Object.keys(CLUB_REWARD_KINDS) as [ClubRewardKind, ...ClubRewardKind[]]),
        // 0 or blank is «no amount»: a free service has none.
        amount: z.preprocess((v) => (v === '' || v === null || v === undefined || Number(v) === 0 ? null : v), z.coerce.number().int().positive('مبلغ تخفیف را بنویسید.').max(MAX_AMOUNT_RIALS).nullable()),
        is_active: z.preprocess((v) => v === undefined || v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
    })
    .refine((r) => r.kind !== 'discount' || r.amount !== null, { path: ['amount'], message: 'مبلغ تخفیف را بنویسید.' });

/**
 * Add a reward (`id` null) or change one. Input: title, cost (points), kind, amount (rials, for a discount), is_active.
 * Result: its id. Errors: 404 another clinic's reward; 422. Side effect: audit `club.reward_saved`.
 */
export async function saveClubReward(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    if (id && !(await db().selectFrom('club_rewards').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(rewardSchema, input);
    const values = { title: v.title, cost: v.cost, kind: v.kind, amount: v.kind === 'discount' ? v.amount : null, is_active: v.is_active ? 1 : 0 };
    let saved = id;
    if (saved) await db().updateTable('club_rewards').set(values).where('id', '=', saved).execute();
    else saved = Number((await db().insertInto('club_rewards').values({ ...values, clinic_id: clinicId }).executeTakeFirstOrThrow()).insertId);
    await audit('club.reward_saved', { type: 'clinic', id: clinicId }, { reward: saved, cost: v.cost, kind: v.kind });
    return saved;
}

/** A level and the next one, from points earned. */
function levelOf(levels: ClubLevel[], earned: number) {
    const sorted = [...levels].sort((a, b) => a.min - b.min);
    const at = sorted.filter((l) => l.min <= earned).at(-1) ?? sorted[0]!;
    const next = sorted.find((l) => l.min > earned) ?? null;
    return { level: at.name, next: next ? { name: next.name, needs: next.min - earned } : null };
}

/**
 * A patient's club: on or off, balance, points earned, level and the next one, the last entries and the active
 * rewards. Errors: none (another clinic's patient simply has nothing). No side effects.
 */
export async function patientClub(clinicId: number, patientId: number) {
    const settings = await clubSettings(clinicId);
    if (!settings.enabled) return { enabled: false as const };
    const sums = await db()
        .selectFrom('club_points')
        .select((eb) => [
            eb.fn.coalesce(eb.fn.sum<number>('delta'), eb.lit(0)).as('balance'),
            // Earned: what events gave; a refund only returns spent points, so it does not raise the level.
            eb.fn.coalesce(eb.fn.sum<number>(eb.case().when(eb.and([eb('delta', '>', 0), eb('subject', 'not like', 'refund:%')])).then(eb.ref('delta')).else(0).end()), eb.lit(0)).as('earned'),
        ])
        .where('clinic_id', '=', clinicId)
        .where('patient_id', '=', patientId)
        .executeTakeFirstOrThrow();
    const earned = Number(sums.earned);
    const balance = Number(sums.balance);
    const history = await db().selectFrom('club_points').select(['id', 'delta', 'detail', 'created_at']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).orderBy('id', 'desc').limit(20).execute();
    return { enabled: true as const, balance, earned, ...levelOf(settings.levels, earned), history, rewards: await clubRewards(clinicId, true) };
}

/** The balance under the patient's row lock, for spending. */
async function lockedBalance(tx: Tx, clinicId: number, patientId: number): Promise<number> {
    const p = await tx.selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
    if (!p) throw new HttpError(404);
    const r = await tx.selectFrom('club_points').select((eb) => eb.fn.coalesce(eb.fn.sum<number>('delta'), eb.lit(0)).as('n')).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).executeTakeFirstOrThrow();
    return Number(r.n);
}

/**
 * Spend points on a reward at the desk. Input: reward_id. Result: what happens next (`finance` for a discount waiting
 * for finance's approval, `desk` for a service the desk gives now). Errors: 404 another clinic's patient; 422 the club
 * off, an unknown or inactive reward, or a balance that does not cover it. Side effects: the points spent; a discount
 * becomes a reward suggestion in «تشویق و جریمه»; audit `club.redeemed`.
 */
export async function redeemReward(user: AuthUser, patientId: number, input: unknown): Promise<'finance' | 'desk'> {
    const clinicId = user.clinic!.clinicId;
    if (!(await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    if (!(await clubSettings(clinicId)).enabled) throw ValidationError.of('reward_id', 'باشگاه بیماران خاموش است.');
    const { reward_id } = parse(z.object({ reward_id: z.coerce.number({ invalid_type_error: 'جایزه را انتخاب کنید.' }).int().positive('جایزه را انتخاب کنید.') }), input);
    const reward = (await clubRewards(clinicId, true)).find((r) => r.id === reward_id);
    if (!reward) throw ValidationError.of('reward_id', 'جایزه را از جایزه‌های فعال انتخاب کنید.');
    return transaction(async (tx) => {
        const balance = await lockedBalance(tx, clinicId, patientId);
        if (balance < reward.cost) throw ValidationError.of('reward_id', `امتیاز کافی نیست: ${balance.toLocaleString('fa-IR')} از ${reward.cost.toLocaleString('fa-IR')}.`);
        const spent = await tx.insertInto('club_points').values({ clinic_id: clinicId, patient_id: patientId, delta: -reward.cost, subject: `redeem:${randomUUID()}`, detail: `جایزه: ${reward.title}`, reward_id: reward.id, created_by: user.id }).executeTakeFirstOrThrow();
        const entryId = Number(spent.insertId);
        if (reward.kind === 'discount') {
            // No rule of «تشویق و جریمه» made it; finance sees it beside them and decides it the same way.
            await tx.insertInto('incentive_suggestions').values({ clinic_id: clinicId, patient_id: patientId, rule_id: CLUB_RULE_ID, subject: `club:${entryId}`, kind: 'reward', amount: reward.amount!, detail: `جایزهٔ باشگاه: ${reward.title}` }).execute();
        }
        await audit('club.redeemed', { type: 'patient', id: patientId }, { reward: reward.id, cost: reward.cost, kind: reward.kind, entry: entryId }, tx);
        return reward.kind === 'discount' ? 'finance' : 'desk';
    });
}

/**
 * Give back the points of a club discount finance dismissed (called by incentives.ts in the same transaction). Safe to
 * repeat: one refund per suggestion.
 */
export async function refundClubReward(tx: Tx, s: { id: number; clinic_id: number; patient_id: number; subject: string; detail: string }): Promise<void> {
    const entryId = Number(s.subject.slice('club:'.length));
    const spent = await tx.selectFrom('club_points').select(['delta', 'reward_id']).where('id', '=', entryId).where('clinic_id', '=', s.clinic_id).executeTakeFirst();
    if (!spent) return;
    await tx.insertInto('club_points').ignore().values({ clinic_id: s.clinic_id, patient_id: s.patient_id, delta: -spent.delta, subject: `refund:${s.id}`, detail: `بازگشت امتیاز: ${s.detail}`, reward_id: spent.reward_id }).execute();
}
