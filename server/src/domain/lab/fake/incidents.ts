/** Fake emergency reports: `GET /incidents?status=`, `PUT /incidents/:id`, `GET /incidents/:id/photo`. */
import { LabError } from '../client.js';
import { FakeBinary, fakeEvents } from './events.js';
import { fakeLab } from './instance.js';
import { inboxState } from './inbox.js';

/** Where an emergency report stands in the clinic's handling. */
export type IncidentStatus = 'open' | 'seen' | 'scheduled' | 'closed';
export interface FakeIncident {
    id: number;
    account_id: number;
    patient_name: string;
    kind: string;
    severity: 'low' | 'urgent';
    note: string | null;
    photo_id: number | null;
    created_at: string;
    status: IncidentStatus;
}

interface IncidentState {
    incidents: FakeIncident[];
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

/** A 1×1 PNG; stands in for every fake photo. */
export const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhQGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const seed = (): IncidentState => ({
    incidents: [
        { id: 1, account_id: 101, patient_name: 'مینا کریمی', kind: 'wire_poking', severity: 'urgent', note: 'سیم سمت راست به لپم فرو می‌رود.', photo_id: 901, created_at: hoursAgo(5), status: 'open' },
        { id: 2, account_id: 102, patient_name: 'علی رضایی', kind: 'sore', severity: 'low', note: null, photo_id: null, created_at: hoursAgo(40), status: 'open' },
        { id: 3, account_id: 102, patient_name: 'علی رضایی', kind: 'elastic_lost', severity: 'low', note: 'الاستیک‌ها تمام شد.', photo_id: null, created_at: hoursAgo(300), status: 'closed' },
    ],
});

const incidentState = (clinicId: number) => fakeLab.state<IncidentState>(`incidents:${clinicId}`, seed);

fakeLab.on('GET', '/incidents', ({ actor, query }) => {
    inboxState(actor.clinic.id);
    const all = query.get('status') === 'all';
    return { incidents: incidentState(actor.clinic.id).incidents.filter((i) => all || i.status !== 'closed') };
});

fakeLab.on('PUT', '/incidents/:id', ({ actor, params, body }) => {
    const incident = incidentState(actor.clinic.id).incidents.find((i) => String(i.id) === params.id);
    if (!incident) throw new LabError(404, 'not_found');
    const status = (body as { status?: unknown } | undefined)?.status;
    if (status !== 'open' && status !== 'seen' && status !== 'scheduled' && status !== 'closed') throw new LabError(422, 'validation', { status: 'وضعیت نامعتبر است.' });
    incident.status = status;
    fakeEvents.publish('incident', actor.clinic.id, { account_id: incident.account_id, incident });
    return { incident };
});

fakeLab.on('GET', '/incidents/:id/photo', ({ actor, params }) => {
    const incident = incidentState(actor.clinic.id).incidents.find((i) => String(i.id) === params.id);
    if (!incident?.photo_id) throw new LabError(404, 'not_found');
    return new FakeBinary(PNG_1PX, 'image/png');
});

/** Test helper: a new report from the patient app. */
export function fakeIncidentReport(clinicId: number, accountId: number, kind: string, severity: 'low' | 'urgent', note: string | null = null): FakeIncident {
    const s = incidentState(clinicId);
    const name = inboxState(clinicId).accounts.find((a) => a.account_id === accountId)?.name ?? '';
    const incident: FakeIncident = { id: Math.max(0, ...s.incidents.map((i) => i.id)) + 1, account_id: accountId, patient_name: name, kind, severity, note, photo_id: null, created_at: new Date().toISOString(), status: 'open' };
    s.incidents.push(incident);
    fakeEvents.publish('incident', clinicId, { account_id: accountId, incident });
    return incident;
}
