/**
 * The prices a «ارائهٔ طرح» holds (decisions/0306; review 2026-11-10, sales.md and pm-reply.md: «قیمت ثابت با تاریخ
 * اعتبار»): once a file is proposed, each proposed row keeps the price it was given until the proposal's
 * `valid_until`, whatever the catalogue does meanwhile; the page, the live preview and «شروع» read it from here.
 *
 * Rules it guarantees:
 * - only the file's current proposal (the newest not superseded) holds prices, only until its day, and only for a
 *   row that is still what was proposed (same treatment, teeth, level, units, insurance choice: its fingerprint);
 *   a row changed since is priced from the catalogue again, like a new one;
 * - the insurer's share is never frozen: the insurer sets it, so it is computed on the held price at activation;
 * - after the day, a row whose catalogue price moved cannot start until the file is proposed again
 *   (`repriceProblem`: «a re-price after validity needs a new proposal»).
 * Never: write anything, or read another clinic's proposal.
 */
import type { Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { localDate, type IsoDate } from '../../lib/time.js';
import type { PaymentOption } from './fileTerms.js';

/** What a row is, for telling whether it is still the row that was proposed. */
export interface RowShape {
    service_id: number;
    teeth: number[];
    level: string | null;
    quantity: number;
    insurance: string | null;
    /** The levels offered beside the chosen one and the planned extras (decisions/0307); none when left out. */
    levels?: string[];
    extras?: Array<{ key: string; qty: number }>;
}

/** One proposed row as the proposal froze it. */
export interface ProposedRow {
    row_id: number;
    fingerprint: string;
    service: string;
    teeth: number[];
    clinician: string | null;
    level_label: string | null;
    quantity_label: string;
    unit_price: number;
    amount: number;
    insurer: string | null;
    insurance_share: number;
    insurance_note: string | null;
    patient_share: number;
}

/** The file's current proposal as other modules read it. */
export interface CurrentProposal {
    id: number;
    status: string;
    valid_until: IsoDate;
    /** Its day has passed: its prices no longer hold. */
    expired: boolean;
    proposed_at: string;
    amount: number;
    insurance: number;
    discount: number;
    payable: number;
    rows: ProposedRow[];
    options: PaymentOption[];
    document_id: number | null;
}

/**
 * A row's fingerprint: its treatment, sorted teeth, level, units and insurance choice, then its offered levels and
 * extras (decisions/0307) only when it has any (the chosen level is not counted as offered), so a row without them keeps the fingerprint it was proposed with
 * before 0307. Both are sorted: their order is not part of what the patient was given. Pure.
 */
export function fingerprint(r: RowShape): string {
    const parts: Array<string | number> = [r.service_id, [...r.teeth].sort((a, b) => a - b).join('.'), r.level ?? '', r.quantity, r.insurance ?? ''];
    const levels = (r.levels ?? []).filter((k) => k !== r.level).sort();
    const extras = [...(r.extras ?? [])].sort((a, b) => a.key.localeCompare(b.key)).map((x) => `${x.key}*${x.qty}`);
    if (levels.length || extras.length) parts.push(levels.join('.'), extras.join('.'));
    return parts.join('|');
}

/**
 * The file's newest proposal that was not replaced by a later one, or null when it was never proposed. `expired`
 * against `today`. No side effects.
 */
export async function currentProposal(conn: Conn, clinicId: number, bundleId: number, today: IsoDate = localDate()): Promise<CurrentProposal | null> {
    const p = await conn.selectFrom('plan_proposals').selectAll().where('clinic_id', '=', clinicId).where('bundle_id', '=', bundleId).where('status', '!=', 'superseded').orderBy('id', 'desc').executeTakeFirst();
    if (!p) return null;
    const until = String(p.valid_until).slice(0, 10) as IsoDate;
    return {
        id: p.id,
        status: p.status,
        valid_until: until,
        expired: until < today,
        proposed_at: new Date(p.proposed_at).toISOString(),
        amount: Number(p.amount),
        insurance: Number(p.insurance),
        discount: Number(p.discount),
        payable: Number(p.payable),
        rows: readJson<ProposedRow[]>(p.snapshot, []),
        options: readJson<PaymentOption[]>(p.options, []),
        document_id: p.document_id,
    };
}

/** The held price of each proposed row by row id, while the current proposal is valid; empty otherwise. No side effects. */
export async function frozenPrices(conn: Conn, clinicId: number, bundleId: number, today: IsoDate = localDate()): Promise<Map<number, ProposedRow>> {
    const p = await currentProposal(conn, clinicId, bundleId, today);
    if (!p || p.expired) return new Map();
    return new Map(p.rows.map((r) => [r.row_id, r]));
}

/** The held price of this row when it is still the row proposed; null when it changed or was not proposed. Pure. */
export function heldPrice(frozen: Map<number, ProposedRow>, rowId: number, shape: RowShape): ProposedRow | null {
    const r = frozen.get(rowId);
    return r && r.fingerprint === fingerprint(shape) ? r : null;
}

/**
 * Why rows cannot start at today's prices: the current proposal's day has passed and a row still as proposed now
 * costs something else, so the patient must be given a new proposal first. Null when nothing stops it (never
 * proposed, still valid, or prices unchanged). Pure.
 */
export function repriceProblem(p: CurrentProposal | null, rows: Array<RowShape & { id: number; amount: number; name: string }>): string | null {
    if (!p || !p.expired) return null;
    const moved = rows.filter((r) => {
        const was = p.rows.find((x) => x.row_id === r.id && x.fingerprint === fingerprint(r));
        return was && was.amount !== r.amount;
    });
    if (!moved.length) return null;
    return `اعتبار قیمت‌های طرح ارائه‌شده گذشته و قیمت ${moved.map((r) => `«${r.name}»`).join('، ')} عوض شده است؛ پیش از شروع، طرح را دوباره ارائه کنید.`;
}
