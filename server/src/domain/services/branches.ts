/**
 * The branches of dentistry a service belongs to (phase 3.4, decisions/0067). The patient page gives
 * every treatment its own tab coloured by its branch; the branch decides which branch-specific
 * section the tab has.
 *
 * Owner's decision 2026-10-27: the tab structure is ready for every branch, but in alpha only
 * orthodontics has its own section (the visit chart: what is in the mouth and each session's actions).
 * Restorative and implant need a tooth chart: it came in phase 11.3 as a record-wide «چارت دندان»
 * (decisions/0118), fed by the general-dentistry actions of signed sessions.
 * Never: rename a code; services and their treatments hold them.
 */
export const BRANCHES = {
    ortho: { label: 'ارتودنسی', color: '#0f766e' },
    restorative: { label: 'ترمیمی', color: '#2563eb' },
    endo: { label: 'درمان ریشه', color: '#9333ea' },
    perio: { label: 'پریودنتال', color: '#db2777' },
    implant: { label: 'ایمپلنت', color: '#ea580c' },
    surgery: { label: 'جراحی', color: '#dc2626' },
    prostho: { label: 'پروتز', color: '#ca8a04' },
    pediatric: { label: 'کودکان', color: '#0891b2' },
    cosmetic: { label: 'زیبایی', color: '#c026d3' },
    general: { label: 'عمومی', color: '#64748b' },
} as const;
export type Branch = keyof typeof BRANCHES;

/** The branches as a list for a picker. */
export const BRANCH_OPTIONS = Object.entries(BRANCHES).map(([value, b]) => ({ value, label: b.label, color: b.color }));
