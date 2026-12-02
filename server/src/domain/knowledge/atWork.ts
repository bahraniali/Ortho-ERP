/**
 * «دانشنامه» where the work happens (decisions/0340, owner's go 2026-11-14: the card is not seen once at the start and
 * forgotten): the «باید و نباید» card of each doctor who has visits on the day the assistant prepares, and on each visit
 * the notes about its treatment, from the doctor's book and the clinic's.
 *
 * Rules: a doctor's card and notes are shown only to whoever may read that doctor's book (books.ts), because a «نباید»
 * line can be private and the preparation list is open to the desk too; the clinic's notes are shown to everyone. Read
 * only.
 * Never: show a book's lines to someone who may not open it.
 */
import { db } from '../../db/index.js';
import type { AuthUser } from '../identity/users.js';
import { canSeeBook } from './books.js';

/** A doctor's card, as the day's list shows it. */
export interface DayCard {
    doctor: { id: number; name: string };
    must: Array<{ title: string; why: string | null }>;
    must_not: Array<{ title: string; why: string | null }>;
}

/** A note about a visit's treatment, linked to its book. */
export interface VisitNote {
    id: number;
    title: string;
    /** The doctor whose book it is; null for the clinic's. */
    doctor_id: number | null;
    has_video: boolean;
}

/**
 * The cards of the day's doctors and the notes of each treatment. Input: the day's visits (their doctor's staff id and
 * their type's treatment). Result: the cards the person may read, and the notes by `${doctorId}:${serviceId}`.
 */
export async function dayKnowledge(user: AuthUser, visits: Array<{ clinician_id: number | null; service_id: number | null }>): Promise<{ cards: DayCard[]; notes: Record<string, VisitNote[]> }> {
    const clinicId = user.clinic!.clinicId;
    const doctorIds = [...new Set(visits.map((v) => v.clinician_id).filter((d): d is number => d !== null))];
    const readable: number[] = [];
    for (const d of doctorIds) if (await canSeeBook(user, { doctorId: d })) readable.push(d);
    const serviceIds = [...new Set(visits.map((v) => v.service_id).filter((s): s is number => s !== null))];

    const lines = readable.length
        ? await db()
              .selectFrom('knowledge_items as k')
              .innerJoin('staff as s', 's.id', 'k.doctor_id')
              .innerJoin('users as u', 'u.id', 's.user_id')
              .select(['k.doctor_id', 'u.name', 'k.kind', 'k.title', 'k.why'])
              .where('k.clinic_id', '=', clinicId)
              .where('k.is_active', '=', 1)
              .where('k.kind', 'in', ['must', 'must_not'])
              .where('k.doctor_id', 'in', readable)
              .orderBy('k.id')
              .execute()
        : [];
    const cards = new Map<number, DayCard>();
    for (const l of lines) {
        const card = cards.get(l.doctor_id!) ?? { doctor: { id: l.doctor_id!, name: l.name }, must: [], must_not: [] };
        card[l.kind === 'must' ? 'must' : 'must_not'].push({ title: l.title, why: l.why });
        cards.set(l.doctor_id!, card);
    }

    const notes: Record<string, VisitNote[]> = {};
    if (serviceIds.length) {
        const rows = await db()
            .selectFrom('knowledge_items')
            .select(['id', 'title', 'doctor_id', 'service_id', 'link_url'])
            .where('clinic_id', '=', clinicId)
            .where('is_active', '=', 1)
            .where('kind', '=', 'note')
            .where('service_id', 'in', serviceIds)
            .where((eb) => eb.or([eb('doctor_id', 'is', null), ...(readable.length ? [eb('doctor_id', 'in', readable)] : [])]))
            .orderBy('is_essential', 'desc')
            .orderBy('id')
            .execute();
        for (const v of visits) {
            if (!v.service_id) continue;
            const key = `${v.clinician_id ?? 0}:${v.service_id}`;
            if (notes[key]) continue;
            const mine = rows.filter((r) => r.service_id === v.service_id && (r.doctor_id === null || r.doctor_id === v.clinician_id));
            if (mine.length) notes[key] = mine.map((r) => ({ id: r.id, title: r.title, doctor_id: r.doctor_id, has_video: !!r.link_url }));
        }
    }
    return { cards: [...cards.values()], notes };
}
