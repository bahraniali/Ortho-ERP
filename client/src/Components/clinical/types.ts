/** The catalogue's shapes as domain/clinical/catalogue.ts sends them (decisions/0058). */
/** The kind of input an action's field takes. */
export type ActionFieldType = 'choice' | 'multi' | 'number' | 'text' | 'textarea' | 'jaw' | 'teeth' | 'surfaces';

export interface ActionField {
    key: string;
    label: string;
    type: ActionFieldType;
    required: boolean;
    options: Array<{ value: string; label: string }>;
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    default?: DetailValue;
    /** A session template's field that starts from the patient's last session (decisions/0227). */
    carry?: boolean;
    /** A lab order field's source, picked from a list (decisions/0301): a start question, or a field of a session action. */
    from?: FieldLink;
}

/** Where a lab order field's first value comes from (server: clinical/catalogue.ts `from`). */
export interface FieldLink { source: 'start' | 'action'; action?: string; key: string }

export interface ActionDef {
    code: string;
    label: string;
    enabled: boolean;
    fields: ActionField[];
}

export interface Catalogue { actions: ActionDef[] }

/** A field's value while it is being filled. */
export type DetailValue = string | string[] | number | number[] | undefined;
