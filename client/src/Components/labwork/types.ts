/** The dental-lab work shapes as the server sends them (domain/labwork), shared by the lab pages and cards. */
import type { ActionField, DetailValue } from '@/Components/clinical/types';

/** A lab job as domain/labwork/jobs.ts `LabJobView` sends it (decisions/0203). */
export interface LabJob {
    id: number;
    patient: { id: number; name: string };
    treatment: { id: number; service: string } | null;
    lab: { id: number; name: string; phone: string | null };
    clinician: string | null;
    title: string;
    teeth: number[];
    shade: string | null;
    note: string | null;
    cost: number;
    status: string;
    status_label: string;
    late: boolean;
    due_on: string | null;
    sent_at: string | null;
    received_at: string | null;
    delivered_at: string | null;
    remake_of: number | null;
    remake_reason: string | null;
    /** Planned rounds (decisions/0290): the try-ins, then «تحویل»; `round` is the one at the lab or next to go. */
    plan: Array<{ name: string; days: number | null; optional: boolean }>;
    round: number;
    ordered_by_session: boolean;
    /** What it owes the lab (its invoice's part, else its cost), its invoice and how settled it is (decisions/0292). */
    billing: JobBillingView;
    /** The doctor's order (decisions/0291): none (recorded by hand), waiting for the doctor, or signed. */
    order: 'draft' | 'signed' | null;
    next: string[];
    created_at: string;
}

/** A job's money (domain/labwork/invoices.ts `JobBilling`). */
export interface JobBillingView { amount: number; invoice: { id: number; number: string; status: 'unpaid' | 'partial' | 'paid'; status_label: string } | null }

/** An active lab with its active price lines, for a new job. */
export interface LabOption { id: number; name: string; prices: Array<{ id: number; name: string; price: number; turnaround_days: number | null }> }

/** A job's doctor's order as domain/labwork/jobOrders.ts `JobOrderView` sends it (decisions/0291). */
export interface LabJobOrder {
    status: 'draft' | 'signed';
    fields: ActionField[];
    values: Record<string, DetailValue>;
    lines: Array<[string, string]>;
    signed: { doctor: string; at: string } | null;
    document_id: number | null;
    link: string | null;
    seen_at: string | null;
}
