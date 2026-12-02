/** Appointment shapes and status tones shared by the calendar, the dashboard and the patient page. */
import type { MedicalAlert } from '@/types';

/** Appointment status tones, shared by the calendar, the dashboard and the patient page. */
export const STATUS_TONE: Record<string, 'brand' | 'ok' | 'warn' | 'bad' | 'idle'> = {
    held: 'warn',
    pending_payment: 'warn',
    confirmed: 'brand',
    checked_in: 'ok',
    completed: 'idle',
    no_show: 'bad',
    cancelled_by_patient: 'idle',
    cancelled_by_clinic: 'idle',
    expired: 'idle',
};

export interface CalendarAppointment {
    id: number;
    status: string;
    status_label: string;
    start: string;
    end: string;
    start_min: number;
    end_min: number;
    clinician_id: number | null;
    /** The visit's branch of dentistry, for the calendar's filter (decisions/0206). */
    branch?: string;
    patient: { id: number; name: string; mobile: string | null; alerts: MedicalAlert[] };
    type: string;
    color: string | null;
    resource: string | null;
    note: string | null;
    override_reason: string | null;
    in_treatment: boolean;
    online: boolean;
    /** The patient answered the reminder with «می‌آیم». */
    patient_confirmed: boolean;
    /** What a consultee still has to bring for the first visit; `docs_block` = check-in needs a reason (decisions/0136). */
    missing_docs: string[];
    docs_block: boolean;
    payment: { fee: number; due_at: string | null } | null;
}

export interface ToBook {
    stage_instance_id: number;
    label: string;
    type_id: number | null;
    type_name: string | null;
    window: { from: string; to: string } | null;
    overdue: boolean;
    patient: { id: number; name: string; mobile: string | null };
}
