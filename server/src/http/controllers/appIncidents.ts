import type { Request, Response } from 'express';
import { audit } from '../../domain/audit/audit.js';
import { lab } from '../../domain/lab/client.js';
import { labBinary } from '../../domain/lab/stream.js';
import { ValidationError } from '../../lib/errors.js';
import { back, expectsJson, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body } from '../support.js';
import { appActor, INCIDENT_KINDS, labCall, labPatients } from './appSupport.js';

/** The emergency queue: what patients reported from the app, urgent first. */

interface Incident {
    id: number;
    account_id: number;
    patient_name: string;
    kind: string;
    severity: 'low' | 'urgent';
    note: string | null;
    photo_id: number | null;
    created_at: string;
    status: 'open' | 'seen' | 'scheduled' | 'closed';
}

const STATUSES = ['open', 'seen', 'scheduled', 'closed'] as const;

export async function index(req: Request, res: Response) {
    const a = await appActor(req);
    const [{ incidents }, patients] = await Promise.all([labCall(() => lab(a).get<{ incidents: Incident[] }>('/incidents?status=open')), labPatients(a)]);
    const byAccount = new Map(patients.map((p) => [p.account_id, p]));
    const rank = (i: Incident) => (i.severity === 'urgent' ? 0 : 1);
    const rows = incidents
        .filter((i) => i.status !== 'closed')
        .sort((x, y) => rank(x) - rank(y) || y.created_at.localeCompare(x.created_at))
        .map((i) => ({
            ...i,
            kind_label: INCIDENT_KINDS[i.kind] ?? i.kind,
            patient_name: i.patient_name || byAccount.get(i.account_id)?.name || '—',
            clinic_patient_id: byAccount.get(i.account_id)?.clinic_patient_id ?? null,
            has_photo: !!i.photo_id,
        }));
    await render(req, res, 'App/Incidents', { incidents: rows, kinds: INCIDENT_KINDS });
}

export async function update(req: Request, res: Response) {
    const id = idParam(req, 'id');
    const status = body(req).status;
    if (typeof status !== 'string' || !(STATUSES as readonly string[]).includes(status)) throw ValidationError.of('status', 'وضعیت نامعتبر است.');
    const a = await appActor(req);
    const out = await labCall(() => lab(a).put(`/incidents/${id}`, { status }));
    if (expectsJson(req)) return void res.json(out);
    flash(req, { success: { seen: 'به‌عنوان دیده‌شده ثبت شد.', scheduled: 'نوبت‌دهی ثبت شد.', closed: 'مورد بسته شد.', open: 'دوباره باز شد.' }[status] ?? 'ثبت شد.' });
    back(req, res);
}

export async function photo(req: Request, res: Response) {
    const id = idParam(req, 'id');
    const file = await labCall(async () => labBinary(await appActor(req), `/incidents/${id}/photo`));
    await audit('app.photo.viewed', { type: 'app_incident', id });
    res.set({ 'content-type': file.contentType, 'cache-control': 'private, max-age=300', 'content-disposition': 'inline' }).send(file.body);
}
