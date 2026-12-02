/**
 * The consultation's own file (decisions/0235, owner's card 2026-11-03 «صفحهٔ مشاوره در CRM»): everything
 * a consultation left on the person's record, gathered for the lead page so the consultation is worked
 * there and not in the patient file. The calls and notes are the lead's own (leads.ts); this adds:
 * - its visits: those booked for the lead (`appointments.lead_id`, decisions/0233);
 * - its work: the open steps of the consultation treatment («مشاوره و تشکیل پرونده»: OPG before the
 *   visit, the advance after it), run by the same process engine as before, only shown here;
 * - its documents, offers and payments since the consultation was opened.
 *
 * Rules: read-only; offers and payments only for those who see them on the record (`offers.manage` or
 * `payments.record`, `payments.record`), as the record's sections do; a lead without a record has none.
 * Never: write anything, or read another clinic's or another person's rows.
 */
import { db } from '../../db/index.js';
import { hhmm, localMinutes } from '../../lib/time.js';
import { instanceView } from '../bpms/engine.js';
import type { AuthUser } from '../identity/users.js';
import { listDocuments } from '../patients/documents.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';
import { patientPayments } from '../payments/payments.js';
import { STATUSES, UPCOMING, type Status } from '../scheduling/types.js';
import { patientOffers } from '../services/offers.js';

/** The lead fields the file is read from. */
export interface ConsultationLead {
    id: number;
    clinic_id: number;
    patient_id: number | null;
    created_at: Date;
}

/** What the lead page shows of the consultation's trail on the record. */
export type ConsultationFile = Awaited<ReturnType<typeof consultationFile>>;

/**
 * The consultation's trail on the person's record, or null when the lead has no record yet.
 * Inputs: the viewer (for the rights above) and the lead. No side effects; opening the trail is not
 * `patient.viewed`, since it shows no medical record.
 */
export async function consultationFile(user: AuthUser, lead: ConsultationLead) {
    if (!lead.patient_id) return null;
    const clinicId = lead.clinic_id;
    const patientId = lead.patient_id;
    const seeOffers = user.can('offers.manage') || user.can('payments.record');
    const [visits, work, documents, offers, payments] = await Promise.all([
        consultationVisits(clinicId, lead.id),
        consultationWork(user, clinicId, patientId),
        listDocuments(clinicId, patientId),
        seeOffers ? patientOffers(user, patientId) : Promise.resolve([]),
        user.can('payments.record') ? patientPayments(clinicId, patientId) : Promise.resolve(null),
    ]);
    const since = lead.created_at.getTime();
    return {
        visits,
        work,
        documents: documents.filter((d) => d.created_at.getTime() >= since).slice(0, 20).map((d) => ({ id: d.id, title: d.title, kind_label: d.kind_label, taken_on: d.taken_on, created_at: d.created_at })),
        // Offers made for this consultation: still open, or decided since it was opened.
        offers: offers
            .filter((o) => o.status === 'open' || o.valid_until >= lead.created_at.toISOString().slice(0, 10))
            .map((o) => ({ id: o.id, service: o.service.name, status_label: o.status_label, valid_until: o.valid_until, total: (o.options.find((x) => x.chosen) ?? o.options[0])?.quote.total ?? 0 })),
        payments: payments?.filter((p) => p.created_at.getTime() >= since).map((p) => ({ id: p.id, amount: p.amount, method_label: p.method_label, status_label: p.status_label, at: p.paid_at ?? p.created_at })) ?? null,
        types: await db().selectFrom('appointment_types').select(['id', 'code', 'name', 'duration_min']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('sort').execute(),
    };
}

/** The visits booked for the lead, newest first, with their status in words. */
async function consultationVisits(clinicId: number, leadId: number) {
    const rows = await db()
        .selectFrom('appointments as a')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .leftJoin('staff as s', 's.id', 'a.clinician_id')
        .leftJoin('users as u', 'u.id', 's.user_id')
        .select(['a.id', 'a.day', 'a.starts_at', 'a.status', 't.name as type', 'u.name as clinician'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.lead_id', '=', leadId)
        .orderBy('a.starts_at', 'desc')
        .execute();
    return rows.map((a) => ({ id: a.id, day: a.day, start: hhmm(localMinutes(a.starts_at)), status: a.status, status_label: STATUSES[a.status as Status] ?? a.status, type: a.type, clinician: a.clinician }));
}

/** The open steps of the person's running consultation treatment, with the upcoming visits booked for them. */
async function consultationWork(user: AuthUser, clinicId: number, patientId: number) {
    const inst = await db()
        .selectFrom('process_instances as i')
        .innerJoin('patient_treatments as t', 't.id', 'i.treatment_id')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['i.id', 't.id as treatment_id', 's.name as service'])
        .where('i.clinic_id', '=', clinicId)
        .where('i.patient_id', '=', patientId)
        .where('i.status', '=', 'active')
        .where('s.code', '=', CONSULTATION_SERVICE)
        .orderBy('i.id', 'desc')
        .executeTakeFirst();
    if (!inst) return null;
    const view = await instanceView(user, inst.id);
    const booked = await db().selectFrom('appointments').select('stage_instance_id').where('clinic_id', '=', clinicId).where('stage_instance_id', 'in', view.open.length ? view.open.map((s) => s.id) : [0]).where('status', 'in', [...UPCOMING, 'checked_in']).execute();
    return { treatment_id: inst.treatment_id, service: inst.service, open: view.open, booked: booked.map((b) => b.stage_instance_id) };
}
