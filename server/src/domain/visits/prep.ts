/**
 * The preparation list (phase 1.7, decisions/0055): what the assistants must have ready for a clinic
 * day. It lists the day's booked visits in time order with each type's needs (decisions/0054) and the
 * patient's medical alerts (a latex allergy changes the gloves), plus the day's totals: items to take
 * out, devices and the people each hour needs.
 *
 * Rules: only appointments still expected count (held, awaiting payment, confirmed); a type without
 * needs still appears, so nothing booked is missing from the list. Read only.
 * Never: show another clinic's appointments.
 */
import { db } from '../../db/index.js';
import { hhmm, localMinutes, type IsoDate } from '../../lib/time.js';
import { alertsFor, type MedicalAlert } from '../medical/medical.js';
import { needLabel, readNeeds, type Need } from '../scheduling/needs.js';
import { UPCOMING } from '../scheduling/types.js';

/** One booked visit and what it needs. */
export interface PrepVisit {
    appointment_id: number;
    start: string;
    patient: { id: number; name: string; alerts: MedicalAlert[] };
    type: string;
    clinician: string | null;
    /** The doctor's staff id and the type's treatment, so «دانشنامه» can add its card and notes (decisions/0340). */
    clinician_id: number | null;
    service_id: number | null;
    unit: string | null;
    needs: string[];
}

/** One line of the day's totals: a need in words and how many in all. */
export interface PrepTotal {
    kind: Need['kind'];
    label: string;
    qty: number;
}

/** The day's list: its visits in time order and the totals of their needs. No side effects. */
export async function prepList(clinicId: number, day: IsoDate): Promise<{ visits: PrepVisit[]; totals: PrepTotal[] }> {
    const rows = await db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', (j) => j.onRef('p.id', '=', 'a.patient_id').onRef('p.clinic_id', '=', 'a.clinic_id'))
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .leftJoin('staff as s', 's.id', 'a.clinician_id')
        .leftJoin('users as u', 'u.id', 's.user_id')
        .leftJoin('resources as r', 'r.id', 'a.resource_id')
        .select(['a.id', 'a.starts_at', 'a.patient_id', 'p.first_name', 'p.last_name', 't.name as type', 't.needs', 'u.name as clinician', 'a.clinician_id', 't.service_id', 'r.name as unit'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.day', '=', day)
        .where('a.status', 'in', UPCOMING)
        .orderBy('a.starts_at')
        .execute();
    const alerts = await alertsFor(clinicId, rows.map((r) => r.patient_id));
    const totals = new Map<string, PrepTotal>();
    const visits = rows.map((r) => {
        const needs = readNeeds(r.needs);
        for (const n of needs) {
            // Totals sum quantities: three visits each needing two brackets kits are six to take out.
            const key = `${n.kind}:${n.ref}`;
            const t = totals.get(key) ?? { kind: n.kind, label: needLabel({ ...n, qty: 1 }), qty: 0 };
            t.qty += n.qty;
            totals.set(key, t);
        }
        return {
            appointment_id: r.id,
            start: hhmm(localMinutes(r.starts_at)),
            patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim(), alerts: alerts.get(r.patient_id) ?? [] },
            type: r.type,
            clinician: r.clinician,
            clinician_id: r.clinician_id,
            service_id: r.service_id,
            unit: r.unit,
            needs: needs.map(needLabel),
        };
    });
    const order = { item: 0, device: 1, staff: 2 } as const;
    return { visits, totals: [...totals.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.label.localeCompare(b.label, 'fa')) };
}
