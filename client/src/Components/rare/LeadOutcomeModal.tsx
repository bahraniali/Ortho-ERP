/**
 * Closing a lead without treatment (decisions/0232): «درمان در آینده» with a reason and a return day, or
 * «انصراف» with a reason. Reasons come from the clinic's list; «سایر» asks for a note. Loaded lazily by
 * the lead page, because few visits there close a lead.
 */
import { useForm } from '@inertiajs/react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { ChoiceCards, Field, Modal } from '@/Components/ui';
import { faNum } from '@/lib/format';

/** One reason of the clinic's list for an outcome (domain/crm/outcomeReasons.ts). */
export type Reason = { code: string; label: string; hidden: boolean };
export type Outcome = 'lost' | 'deferred';

/** The return day choices offered as one tap. */
const MONTHS = [1, 3, 6, 12];

/** The day `months` months from today, as the ISO date the server takes. */
function monthsFromToday(months: number): string {
    const d = new Date();
    d.setMonth(d.getMonth() + months);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function LeadOutcomeModal({ leadId, outcome, title, reasons, onClose }: { leadId: number; outcome: Outcome; title: string; reasons: Reason[]; onClose: () => void }) {
    const form = useForm({ status: outcome, reason: '', note: '', revisit_on: '' });
    const deferred = outcome === 'deferred';
    return (
        <Modal open onClose={onClose} title={title}>
            <div className="grid gap-4">
                <Field label={deferred ? 'چرا الان نه؟' : 'دلیل انصراف'} error={form.errors.reason}>
                    <ChoiceCards size="sm" columns={2} value={form.data.reason} onChange={(v) => form.setData('reason', v)} options={reasons.filter((r) => !r.hidden).map((r) => ({ value: r.code, label: r.label }))} />
                </Field>
                <Field label={form.data.reason === 'other' ? 'توضیح' : 'توضیح (اختیاری)'} error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} maxLength={200} /></Field>
                {deferred && (
                    <Field label="روز برگشت" hint="آن روز متقاضی به «تماس گرفته شد» برمی‌گردد و در پیگیری امروز می‌آید." error={form.errors.revisit_on}>
                        <div className="grid gap-2">
                            <div className="flex flex-wrap gap-2">
                                {MONTHS.map((m) => <button key={m} type="button" className={form.data.revisit_on === monthsFromToday(m) ? 'btn-primary' : 'btn-secondary'} onClick={() => form.setData('revisit_on', monthsFromToday(m))}>{faNum(m)} ماه دیگر</button>)}
                            </div>
                            <JalaliDateInput value={form.data.revisit_on} onChange={(v) => form.setData('revisit_on', v)} maxYear={1415} />
                        </div>
                    </Field>
                )}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>بازگشت</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.reason || (deferred && !form.data.revisit_on)} onClick={() => form.post(route('leads.status', leadId), { preserveScroll: true, onSuccess: onClose })}>ثبت</button>
                </div>
            </div>
        </Modal>
    );
}
