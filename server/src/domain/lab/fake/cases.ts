/**
 * The in-process fake of the lab's `/cases`, for tests and development: aligner case drafts made from a clinic's
 * patient record.
 * Never: used with LAB_DRIVER=http.
 */
import { LabError } from '../client.js';
import { fakeLab } from './instance.js';

/** The fake lab's /cases: aligner case drafts created from a clinic's patient record. */
export interface FakeDocument { name: string; mime: string; base64?: string; url?: string }
export interface FakeCase {
    id: number;
    code: string;
    clinic_id: number;
    clinic_patient_id: number;
    doctor_mobile: string;
    patient: { name: string; mobile: string; birth_date?: string | null; sex?: string | null };
    service: string;
    notes: string | null;
    status: string;
    step: string | null;
    missing: string[];
    documents: FakeDocument[];
    updated_at: string;
}

const REQUIRED = ['scan_upper', 'scan_lower', 'photos'];

/** Which required items a document satisfies, by its name (`<kind>-<id>.<ext>`). */
function satisfies(doc: FakeDocument): string[] {
    const kind = doc.name.split('-')[0];
    if (kind === 'scan') return ['scan_upper', 'scan_lower'];
    if (kind === 'photos') return ['photos'];
    return [];
}

export const fakeCases = () => fakeLab.state<{ seq: number; rows: FakeCase[] }>('cases', () => ({ seq: 0, rows: [] }));

const view = (c: FakeCase) => ({ id: c.id, code: c.code, status: c.status, step: c.step, missing: c.missing, updated_at: c.updated_at, documents: c.documents.length, clinic_patient_id: c.clinic_patient_id, patient_name: c.patient.name, service: c.service, waiting_doctor: c.status === 'planning', unread: false });

function find(clinicId: number, id: string): FakeCase {
    const c = fakeCases().rows.find((r) => r.clinic_id === clinicId && r.id === Number(id));
    if (!c) throw new LabError(404, 'not_found');
    return c;
}

function recompute(c: FakeCase) {
    const have = new Set(c.documents.flatMap(satisfies));
    c.missing = REQUIRED.filter((k) => !have.has(k));
    c.updated_at = new Date().toISOString();
}

fakeLab.on('POST', '/cases', ({ actor, body }) => {
    const b = (body ?? {}) as Partial<FakeCase> & { documents?: FakeDocument[] };
    if (!b.clinic_patient_id || !b.patient?.name) throw new LabError(422, 'validation', { patient: 'required' });
    const s = fakeCases();
    let c = s.rows.find((r) => r.clinic_id === actor.clinic.id && r.clinic_patient_id === b.clinic_patient_id && r.status !== 'cancelled');
    if (!c) {
        c = { id: ++s.seq, code: `AL-${String(s.seq).padStart(4, '0')}`, clinic_id: actor.clinic.id, clinic_patient_id: b.clinic_patient_id, doctor_mobile: actor.doctor.mobile, patient: b.patient, service: b.service ?? 'aligner', notes: b.notes ?? null, status: 'draft', step: 'draft', missing: [], documents: [...(b.documents ?? [])], updated_at: '' };
        recompute(c);
        s.rows.push(c);
    }
    return { case_id: c.id, code: c.code, status: c.status, missing: c.missing };
});

fakeLab.on('GET', '/cases', ({ actor, query }) => {
    const pid = query.get('clinic_patient_id');
    return { cases: fakeCases().rows.filter((r) => r.clinic_id === actor.clinic.id && r.doctor_mobile === actor.doctor.mobile && (!pid || r.clinic_patient_id === Number(pid))).map(view) };
});

fakeLab.on('GET', '/cases/:id', ({ actor, params }) => view(find(actor.clinic.id, params.id)));

fakeLab.on('POST', '/cases/:id/documents', ({ actor, params, body }) => {
    const c = find(actor.clinic.id, params.id);
    const docs = ((body ?? {}) as { documents?: FakeDocument[] }).documents ?? [];
    c.documents.push(...docs);
    recompute(c);
    return { ok: true, missing: c.missing };
});

fakeLab.on('POST', '/cases/:id/submit', ({ actor, params }) => {
    const c = find(actor.clinic.id, params.id);
    if (c.missing.length) throw new LabError(422, 'validation', { documents: 'missing' });
    c.status = 'submitted';
    c.step = 'review';
    c.updated_at = new Date().toISOString();
    return view(c);
});
