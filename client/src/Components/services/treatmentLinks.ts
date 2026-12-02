/**
 * What a started treatment's own page links (decisions/0211): the letters it suggests and its usual lab
 * work. The patient page hands these to «نامهٔ تازه» and «کار لابراتوار تازه», which start from them.
 * Never a rule of its own: the server reads them from the version the treatment started with. Types only,
 * so importing it adds nothing to any bundle.
 */

/** A patient's active treatment with its links. */
export interface TreatmentOption {
    id: number;
    service: string;
    letters: string[];
    lab: { lab_id: number | null; price_id: number | null };
}

