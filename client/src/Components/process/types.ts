/** The process language as the editor sees it; the server validates the same shape (domain/bpms/graph.ts). */
/** A condition: all, any or not of other conditions, or one fact compared with a value. */
export interface Condition {
    all?: Condition[];
    any?: Condition[];
    not?: Condition;
    fact?: string;
    op?: 'eq' | 'neq' | 'gte' | 'lte' | 'exists' | 'in';
    value?: string | number | boolean | Array<string | number>;
}

export type Action =
    | { type: 'create_task'; title: string; role: string; due_days: number }
    | { type: 'request_document'; kind: string; role: string }
    | { type: 'set_recall'; title: string; days: number; role: string }
    | { type: 'create_lead'; note: string }
    | { type: 'open_lab_order'; note: string }
    | { type: 'start_process'; process: string };

export interface Outcome {
    key: string;
    label: string;
    next: string | null;
    when?: Condition;
    actions: Action[];
}

export interface Prerequisite {
    label: string;
    when: Condition;
    mode: 'block' | 'warn';
    override: string;
}

export interface Stage {
    key: string;
    label: string;
    kind: string;
    role: string;
    description: string;
    checklist: string[];
    patient_label?: string;
    patient_text?: string;
    appointment_type?: string;
    /** «درمان همراه» (decisions/0312): the treatment it starts, whether this path waits for it, and whether it is free. */
    linked?: { service: string; wait: boolean; included: boolean };
    interval?: { min_days: number; max_days: number };
    interval_from?: string;
    wait_days?: number;
    sla_hours?: number;
    prerequisites: Prerequisite[];
    on_enter: Action[];
    outcomes: Outcome[];
    pos?: { x: number; y: number };
}

export interface Graph {
    start: string;
    stages: Stage[];
}

export interface Vocab {
    stage_kinds: Record<string, string>;
    roles: Record<string, string>;
    override_kinds: Record<string, string>;
    action_types: Record<string, string>;
    document_kinds: Record<string, string>;
    medical_items: Record<string, string>;
    facts: Array<{ pattern: string; label: string; type: string }>;
}

export function newAction(type: string): Action {
    switch (type) {
        case 'create_task':
            return { type, title: 'کار جدید', role: 'reception', due_days: 0 };
        case 'request_document':
            return { type, kind: 'opg', role: 'reception' };
        case 'set_recall':
            return { type, title: 'فراخوان', days: 180, role: 'reception' };
        case 'create_lead':
            return { type, note: '' };
        case 'open_lab_order':
            return { type, note: '' };
        default:
            return { type: 'start_process', process: '' };
    }
}
