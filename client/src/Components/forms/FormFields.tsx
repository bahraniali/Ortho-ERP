/**
 * One clinic form's questions (decisions/0331), drawn the same on the patient's phone (/pf/<token>) and on the
 * clinic's tablet at the desk, and its answers drawn read-only for the record and for printing.
 * Rules: the questions come from the copy the patient was given, never from the form as it is now; the server checks
 * every answer again (required, options, dates, the signature's format).
 * Never: send anything itself; the page that holds it does.
 */
import JalaliDateInput from '@/Components/JalaliDateInput';
import { ChoiceCards, Field } from '@/Components/ui';
import { faDate, faNum, toLatinDigits } from '@/lib/format';
import { toJalali } from '@/lib/jalali';
import SignaturePad from './SignaturePad';
import type { FormAnswer, FormField } from '../../../../shared/forms';

export type Answers = Record<string, FormAnswer>;

/** Empty answers for a copy's questions: none chosen, nothing written. */
export const emptyAnswers = (fields: FormField[]): Answers => Object.fromEntries(fields.map((f) => [f.key, f.type === 'multi' ? [] : f.type === 'yes_no' ? null : '']));

/** The questions to fill; `errors` are the server's, keyed by question. */
export function FormQuestions({ fields, answers, onChange, errors }: { fields: FormField[]; answers: Answers; onChange: (key: string, a: FormAnswer) => void; errors: Record<string, string | undefined> }) {
    const now = new Date();
    const thisYear = toJalali(now.getFullYear(), now.getMonth() + 1, now.getDate()).jy;
    return (
        <div className="grid gap-4">
            {fields.map((f) => {
                const a = answers[f.key];
                const label = <>{f.label}{f.required && <span className="text-bad"> *</span>}</>;
                const set = (v: FormAnswer) => onChange(f.key, v);
                let input;
                switch (f.type) {
                    case 'short_text':
                        input = <input className="input" value={String(a ?? '')} onChange={(e) => set(e.target.value)} />;
                        break;
                    case 'long_text':
                        input = <textarea className="input min-h-24" value={String(a ?? '')} onChange={(e) => set(e.target.value)} />;
                        break;
                    case 'yes_no':
                        input = <ChoiceCards columns={2} size="sm" allowEmpty label={f.label} value={a === null || a === undefined ? null : a ? 'yes' : 'no'} onChange={(v) => set(v === null ? null : v === 'yes')} options={[{ value: 'yes', label: 'بله' }, { value: 'no', label: 'خیر' }]} />;
                        break;
                    case 'choice':
                        input = <ChoiceCards columns={2} size="sm" allowEmpty label={f.label} value={(a as string) || null} onChange={(v) => set(v ?? '')} options={(f.options ?? []).map((o) => ({ value: o, label: o }))} />;
                        break;
                    case 'multi':
                        input = <ChoiceCards columns={2} size="sm" multiple label={f.label} value={Array.isArray(a) ? a : []} onChange={(v) => set(v)} options={(f.options ?? []).map((o) => ({ value: o, label: o }))} />;
                        break;
                    case 'date':
                        input = <JalaliDateInput optional value={String(a ?? '')} onChange={set} minYear={thisYear - 100} maxYear={thisYear + 2} />;
                        break;
                    case 'number':
                        input = <input className="input ltr" inputMode="decimal" value={String(a ?? '')} onChange={(e) => set(toLatinDigits(e.target.value))} />;
                        break;
                    case 'signature':
                        input = <SignaturePad label={f.label} value={String(a ?? '')} onChange={set} />;
                        break;
                }
                return <Field key={f.key} label={label} hint={f.hint ?? undefined} error={errors[f.key]}>{input}</Field>;
            })}
        </div>
    );
}

/** One answer as text (or the signature's picture), for the record and the printed page. */
function shown(f: FormField, a: FormAnswer) {
    if (a === null || a === undefined || a === '' || (Array.isArray(a) && !a.length)) return <span className="text-faint">بی‌پاسخ</span>;
    switch (f.type) {
        case 'yes_no':
            return a ? 'بله' : 'خیر';
        case 'multi':
            return (a as string[]).join('، ');
        case 'date':
            return faDate(String(a));
        case 'number':
            return faNum(Number(a));
        case 'signature':
            return <img src={String(a)} alt={`امضا: ${f.label}`} className="h-24 max-w-full object-contain" />;
        default:
            return <span className="whitespace-pre-line">{String(a)}</span>;
    }
}

/** The filled answers, question by question. */
export function FormAnswersView({ fields, answers }: { fields: FormField[]; answers: Answers }) {
    return (
        <dl className="grid gap-3">
            {fields.map((f) => (
                <div key={f.key} className="grid gap-1 border-b border-line pb-3 last:border-0 print:break-inside-avoid">
                    <dt className="text-[13px] text-muted">{f.label}</dt>
                    <dd className="text-[14px]">{shown(f, answers[f.key] ?? null)}</dd>
                </div>
            ))}
        </dl>
    );
}
