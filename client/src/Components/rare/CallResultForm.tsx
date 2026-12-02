/**
 * «نتیجه چه شد؟» (decisions/0300, owner's go 2026-11-09): the one way a call's result is recorded, after a call
 * through Telefonchy (CallSheet) or from the phone in hand (ManualCallSheet). The results are the shared list
 * (shared/callResults.ts), so the server and this sheet never disagree on a word.
 *
 * Rules: «بعداً زنگ بزنید» asks for the day to call again (tomorrow, three days, a week, or a picked day) before it
 * can be saved; «درمان می‌خواهد» is offered only for a number no patient or enquiry has (`unknown`).
 * Never: send anything itself; the sheet that holds it posts the result.
 */
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Field } from '@/Components/ui';
import { CALL_LATER, CALL_RESULTS, WANTS_TREATMENT, type CallResult } from '../../../../shared/callResults';

/** What the sheet posts: the result, a note, and the day to call again for «بعداً زنگ بزنید». */
export interface CallResultInput { result: CallResult; note: string | null; call_on: string | null }

/** Today plus `days`, as YYYY-MM-DD on the browser's calendar (Tehran for the clinic's desks). */
function dayAfter(days: number): string {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const LATER_CHOICES: Array<[number, string]> = [[1, 'فردا'], [3, 'سه روز دیگر'], [7, 'هفتهٔ بعد']];

export default function CallResultForm({ unknown = false, saving, error, onSave }: { unknown?: boolean; saving: boolean; error?: string | null; onSave: (v: CallResultInput) => void }) {
    const [note, setNote] = useState('');
    const [later, setLater] = useState(false);
    const [callOn, setCallOn] = useState('');
    const results = (Object.entries(CALL_RESULTS) as Array<[CallResult, string]>).filter(([k]) => unknown || k !== WANTS_TREATMENT);
    const save = (result: CallResult) => onSave({ result, note: note.trim() || null, call_on: result === CALL_LATER ? callOn || null : null });
    const pick = (result: CallResult) => (result === CALL_LATER ? setLater(true) : save(result));
    return (
        <div className="grid gap-3">
            <Field label="یادداشت تماس (اختیاری)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            {later ? (
                <div className="grid gap-3 rounded-xl border border-line p-3">
                    <p className="text-[14px] font-medium">کِی دوباره زنگ بزنیم؟</p>
                    <div className="flex flex-wrap gap-2">
                        {LATER_CHOICES.map(([days, label]) => {
                            const day = dayAfter(days);
                            return <button key={days} type="button" className={`btn-secondary min-h-10 ${callOn === day ? 'border-brand-500 text-brand-700' : ''}`} aria-pressed={callOn === day} onClick={() => setCallOn(day)}>{label}</button>;
                        })}
                    </div>
                    <JalaliDateInput optional value={callOn} onChange={setCallOn} maxYear={1410} />
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setLater(false)}>برگشت</button>
                        <button type="button" className="btn-primary" disabled={saving || !callOn} onClick={() => save(CALL_LATER)}>ثبت</button>
                    </div>
                </div>
            ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {results.map(([k, label]) => <button key={k} type="button" className={k === 'booked' || k === WANTS_TREATMENT ? 'btn-primary min-h-11' : 'btn-secondary min-h-11'} disabled={saving} onClick={() => pick(k)}>{label}</button>)}
                </div>
            )}
            {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
        </div>
    );
}
