/**
 * Fake progress photos: `GET /photos/sets[?account=]`, `PUT /photos/sets/:set/review`, `GET /photos/:photo/file`,
 * `GET /photos/:photo/thumb`, `GET /photos/sets/:set/zip`. Each set holds the five standard views.
 */
import { LabError } from '../client.js';
import { FakeBinary } from './events.js';
import { fakeLab } from './instance.js';
import { inboxState } from './inbox.js';
import { PNG_1PX } from './incidents.js';

/** The five standard progress-photo views, in the order a set shows them. */
export const VIEWS = ['frontal', 'right', 'left', 'upper', 'lower'] as const;
export type View = (typeof VIEWS)[number];

export interface FakePhoto {
    id: number;
    view: View;
}
export interface FakeSet {
    id: number;
    account_id: number;
    patient_name: string;
    taken_at: string;
    review: 'ok' | 'retake' | null;
    review_note: string | null;
    reviewed_at: string | null;
    reviewed_by: string | null;
    photos: FakePhoto[];
}

interface PhotoState {
    sets: FakeSet[];
}

const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
const five = (from: number): FakePhoto[] => VIEWS.map((view, i) => ({ id: from + i, view }));

const seed = (): PhotoState => ({
    sets: [
        { id: 1, account_id: 101, patient_name: 'مینا کریمی', taken_at: daysAgo(15), review: 'ok', review_note: null, reviewed_at: daysAgo(14), reviewed_by: 'دکتر سارا احمدی', photos: five(1) },
        { id: 2, account_id: 101, patient_name: 'مینا کریمی', taken_at: daysAgo(1), review: null, review_note: null, reviewed_at: null, reviewed_by: null, photos: five(6) },
        { id: 3, account_id: 102, patient_name: 'علی رضایی', taken_at: daysAgo(8), review: null, review_note: null, reviewed_at: null, reviewed_by: null, photos: five(11) },
    ],
});

const photoState = (clinicId: number) => fakeLab.state<PhotoState>(`photos:${clinicId}`, seed);

/** The empty ZIP archive: an end-of-central-directory record alone. */
const EMPTY_ZIP = Buffer.from('504b0506000000000000000000000000000000000000', 'hex');

fakeLab.on('GET', '/photos/sets', ({ actor, query }) => {
    inboxState(actor.clinic.id);
    const account = query.get('account');
    return { sets: photoState(actor.clinic.id).sets.filter((s) => !account || String(s.account_id) === account) };
});

fakeLab.on('PUT', '/photos/sets/:set/review', ({ actor, params, body }) => {
    const set = photoState(actor.clinic.id).sets.find((s) => String(s.id) === params.set);
    if (!set) throw new LabError(404, 'not_found');
    const b = (body ?? {}) as { review?: unknown; note?: unknown };
    if (b.review !== 'ok' && b.review !== 'retake') throw new LabError(422, 'validation', { review: 'نتیجه‌ی بازبینی نامعتبر است.' });
    set.review = b.review;
    set.review_note = typeof b.note === 'string' && b.note.trim() ? b.note.trim() : null;
    set.reviewed_at = new Date().toISOString();
    set.reviewed_by = actor.actorName;
    return { set };
});

const photoOf = (clinicId: number, id: string) => photoState(clinicId).sets.some((s) => s.photos.some((p) => String(p.id) === id));

fakeLab.on('GET', '/photos/:photo/file', ({ actor, params }) => {
    if (!photoOf(actor.clinic.id, params.photo)) throw new LabError(404, 'not_found');
    return new FakeBinary(PNG_1PX, 'image/png');
});
fakeLab.on('GET', '/photos/:photo/thumb', ({ actor, params }) => {
    if (!photoOf(actor.clinic.id, params.photo)) throw new LabError(404, 'not_found');
    return new FakeBinary(PNG_1PX, 'image/png');
});
fakeLab.on('GET', '/photos/sets/:set/zip', ({ actor, params }) => {
    const set = photoState(actor.clinic.id).sets.find((s) => String(s.id) === params.set);
    if (!set) throw new LabError(404, 'not_found');
    return new FakeBinary(EMPTY_ZIP, 'application/zip', `photos-${set.id}.zip`);
});
