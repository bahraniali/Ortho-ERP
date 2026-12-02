/**
 * The words of the clinic's own forms («فرم‌های مطب», decisions/0331): the kinds of question a form may ask. One list
 * for the server (stored in `clinic_forms.fields`) and the browser.
 *
 * Rules: the keys are stored and never change; only the labels may. A `signature` answer is a PNG drawn on the screen.
 * Never: import anything; this file is read by the server and the browser alike.
 */

/** The kinds of question, in the order the form editor offers them. */
export const FORM_FIELD_TYPES = {
    short_text: 'متن کوتاه',
    long_text: 'متن بلند',
    yes_no: 'بله / خیر',
    choice: 'یک گزینه از چند',
    multi: 'چند گزینه',
    date: 'تاریخ',
    number: 'عدد',
    signature: 'امضا',
} as const;
export type FormFieldType = keyof typeof FORM_FIELD_TYPES;

/** The kinds that need a list of options. */
export const FORM_TYPES_WITH_OPTIONS: FormFieldType[] = ['choice', 'multi'];

/** One question of a form. `key` names its answer and never changes once the form is saved. */
export interface FormField {
    key: string;
    type: FormFieldType;
    label: string;
    hint?: string | null;
    required: boolean;
    options?: string[];
}

/** An answer: text, a yes/no, the chosen option(s), an ISO date, a number or a signature's PNG data URL. */
export type FormAnswer = string | boolean | number | string[] | null;
