import { alertsFor } from '../medical/medical.js';
import { missingConsulteeDocs } from '../patients/consulteeDocs.js';
import { db } from '../../db/index.js';
import { addDays, hhmm, localDate, localMinutes, weekday, zonedInstant, type IsoDate } from '../../lib/time.js';
import { versionGraph } from '../bpms/engine.js';
import { stageByKey } from '../bpms/graph.js';
import { STATUSES, bookedOnline, type Status } from './types.js';
import { BRANCH_OPTIONS, type Branch } from '../services/branches.js';
import { doctorBranches, typeBranches, visitBranch } from './visitBranches.js';

/** Read models for the staff calendar: one day by clinician column (each visit with its branch), and a patient's appointments. */

export async function daySchedule(clinicId: number, day: IsoDate) {
    const wd = weekday(day);
    const [clinicians, hours, appts, blocks, types] = await Promise.all([
        db()
            .selectFrom('staff as s')
            .innerJoin('users as u', 'u.id', 's.user_id')
            .select(['s.id', 'u.name', 's.color', 's.title'])
            .where('s.clinic_id', '=', clinicId)
            .where('s.is_clinician', '=', 1)
            .where('s.is_active', '=', 1)
            .orderBy('u.name')
            .execute(),
        db().selectFrom('working_hours').select(['owner_id', 'start_min', 'end_min']).where('clinic_id', '=', clinicId).where('owner_type', '=', 'staff').where('weekday', '=', wd).execute(),
        db()
            .selectFrom('appointments as a')
            .innerJoin('patients as p', 'p.id', 'a.patient_id')
            .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
            .leftJoin('resources as r', 'r.id', 'a.resource_id')
            .leftJoin('stage_instances as si', 'si.id', 'a.stage_instance_id')
            .leftJoin('process_instances as pi', 'pi.id', 'si.instance_id')
            .leftJoin('patient_treatments as pt', 'pt.id', 'pi.treatment_id')
            .leftJoin('services as sv', 'sv.id', 'pt.service_id')
            .select(['sv.category as treatment_branch', 'a.appointment_type_id', 'a.id', 'a.status', 'a.starts_at', 'a.ends_at', 'a.clinician_id', 'a.note', 'a.override_reason', 'a.stage_instance_id', 'a.patient_id', 'p.first_name', 'p.last_name', 'p.mobile', 't.name as type_name', 't.color', 't.fee', 'a.payment_due_at', 'a.source', 'a.patient_confirmed_at', 'r.name as resource_name'])
            .where('a.clinic_id', '=', clinicId)
            .where('a.day', '=', day)
            .where('a.status', 'not in', ['expired'])
            .orderBy('a.starts_at')
            .execute(),
        db().selectFrom('schedule_blocks').select(['id', 'owner_type', 'owner_id', 'starts_at', 'ends_at', 'reason']).where('clinic_id', '=', clinicId).where('starts_at', '<', zonedInstant(addDays(day, 1), 0)).where('ends_at', '>', zonedInstant(day, 0)).execute(),
        db().selectFrom('appointment_types').select(['id', 'code', 'name', 'duration_min', 'color']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('sort').orderBy('name').execute(),
    ]);
    const byType = await typeBranches(clinicId);
    const doctors = await doctorBranches(clinicId, byType);
    const branchOf = new Map(appts.map((a) => [a.id, visitBranch(a.treatment_branch, a.appointment_type_id, byType)]));
    const present = new Set<Branch>([...branchOf.values(), ...[...doctors.values()].flatMap((b) => [...b])]);
    const clip = (d: Date, edge: 0 | 1440) => (localDate(d) === day ? localMinutes(d) : edge);
    const [alerts, docs] = await Promise.all([alertsFor(clinicId, appts.map((a) => a.patient_id)), missingConsulteeDocs(clinicId, [...new Set(appts.map((a) => a.patient_id))])]);
    return {
        day,
        clinicians: clinicians.map((c) => ({ ...c, branches: [...(doctors.get(c.id) ?? [])], hours: hours.filter((h) => h.owner_id === c.id).map((h) => ({ start: h.start_min, end: h.end_min })) })),
        // The calendar's filter chips: only the branches this clinic's visits or doctors have (decisions/0206).
        branches: BRANCH_OPTIONS.filter((b) => present.has(b.value as Branch)),
        appointments: appts.map((a) => ({
            id: a.id,
            status: a.status,
            status_label: STATUSES[a.status as Status] ?? a.status,
            start: hhmm(localMinutes(a.starts_at)),
            end: hhmm(localMinutes(a.ends_at)),
            start_min: localMinutes(a.starts_at),
            end_min: localMinutes(a.ends_at),
            clinician_id: a.clinician_id,
            branch: branchOf.get(a.id)!,
            patient: { id: a.patient_id, name: `${a.first_name} ${a.last_name}`, mobile: a.mobile, alerts: alerts.get(a.patient_id) ?? [] },
            type: a.type_name,
            color: a.color,
            resource: a.resource_name,
            note: a.note,
            override_reason: a.override_reason,
            in_treatment: !!a.stage_instance_id,
            online: bookedOnline(a.source),
            patient_confirmed: !!a.patient_confirmed_at,
            // What a consultee still has to bring, and whether check-in waits for it (decisions/0136).
            missing_docs: docs.missing.get(a.patient_id) ?? [],
            docs_block: docs.mode === 'block',
            payment: a.status === 'pending_payment' ? { fee: a.fee, due_at: a.payment_due_at } : null,
        })),
        blocks: blocks.map((b) => ({ id: b.id, owner_type: b.owner_type, owner_id: b.owner_id, start: clip(b.starts_at, 0), end: clip(b.ends_at, 1440), reason: b.reason })),
        types,
    };
}

export async function patientAppointments(clinicId: number, patientId: number) {
    const rows = await db()
        .selectFrom('appointments as a')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .leftJoin('staff as s', 's.id', 'a.clinician_id')
        .leftJoin('users as u', 'u.id', 's.user_id')
        .select(['a.id', 'a.day', 'a.starts_at', 'a.status', 'a.stage_instance_id', 'a.override_reason', 't.name as type_name', 'u.name as clinician'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.patient_id', '=', patientId)
        .orderBy('a.starts_at', 'desc')
        .limit(100)
        .execute();
    return rows.map((a) => ({ id: a.id, day: a.day, start: hhmm(localMinutes(a.starts_at)), status: a.status, status_label: STATUSES[a.status as Status] ?? a.status, type: a.type_name, clinician: a.clinician, stage_instance_id: a.stage_instance_id, override_reason: a.override_reason }));
}

/**
 * Open visit stages with no upcoming appointment: reception's "to book" list, soonest window
 * first. Stages whose window has passed are flagged overdue.
 */
export async function stagesToBook(clinicId: number, limit = 50, opts: { patientIds?: number[] } = {}) {
    if (opts.patientIds && !opts.patientIds.length) return [];
    let q = db()
        .selectFrom('stage_instances as s')
        .innerJoin('process_instances as i', 'i.id', 's.instance_id')
        .innerJoin('patients as p', 'p.id', 'i.patient_id')
        .select(['s.id', 's.stage_key', 's.window_from', 's.window_to', 's.activated_at', 'i.process_version_id', 'p.id as patient_id', 'p.first_name', 'p.last_name', 'p.mobile'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.status', '=', 'active')
        .where('i.status', '=', 'active')
        .where((eb) => eb.not(eb.exists(eb.selectFrom('appointments as a').select('a.id').whereRef('a.stage_instance_id', '=', 's.id').where('a.status', 'in', ['held', 'pending_payment', 'confirmed', 'checked_in']))));
    if (opts.patientIds) q = q.where('p.id', 'in', opts.patientIds);
    const rows = await q.orderBy('s.window_to').orderBy('s.activated_at').limit(500).execute();
    if (!rows.length) return [];
    // One read of the clinic's types for all rows: it was one query per stage (up to 500 on the dashboard).
    const typesByCode = new Map(
        (await db().selectFrom('appointment_types').select(['id', 'code', 'name', 'self_bookable', 'fee', 'duration_min']).where('clinic_id', '=', clinicId).execute()).map((t) => [t.code, t]),
    );
    const today = localDate();
    const out = [];
    for (const r of rows) {
        const stage = stageByKey(await versionGraph(r.process_version_id), r.stage_key);
        if (!stage || stage.kind !== 'appointment') continue;
        const type = stage.appointment_type ? typesByCode.get(stage.appointment_type) : undefined;
        out.push({
            stage_instance_id: r.id,
            label: stage.label,
            type_id: type?.id ?? null,
            type_name: type?.name ?? null,
            self_bookable: !!type?.self_bookable,
            fee: type?.fee ?? 0,
            duration: type?.duration_min ?? null,
            window: r.window_from ? { from: r.window_from, to: r.window_to } : null,
            overdue: !!r.window_to && r.window_to < today,
            patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`, mobile: r.mobile },
        });
        if (out.length >= limit) break;
    }
    // Windowed stages by their deadline; stages without a window (first visits) after them by age.
    return out.sort((a, b) => (a.window?.to ?? '9999').localeCompare(b.window?.to ?? '9999'));
}
