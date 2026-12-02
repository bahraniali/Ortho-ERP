/**
 * «نگهدارنده» on the record's page (decisions/0108): what the patient wears on each jaw and the checks
 * after the start, each marked «انجام شد» or «رد شد». Starting a new plan closes the old one.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Card, ChoiceCards, Field, StatusDot } from '@/Components/ui';
import { faDate, faNum, toLatinDigits } from '@/lib/format';
import { Check, Plus, X } from '@/lib/icons';

export interface Retention {
    id: number;
    upper_kind: string;
    lower_kind: string;
    started_on: string;
    note: string | null;
    months: number[];
    checks: Array<{ seq: number; months: number; due_on: string; status: 'done' | 'skipped' | 'due'; done_on: string | null }>;
}

export default function RetentionCard({ patientId, retention, kinds, defaultMonths, canEdit }: { patientId: number; retention: Retention | null; kinds: Record<string, string>; defaultMonths: number[]; canEdit: boolean }) {
    const [starting, setStarting] = useState(false);
    const today = new Date().toISOString().slice(0, 10);
    const mark = (seq: number, status: 'done' | 'skipped') => retention && router.post(route('retention.check', retention.id), { seq, status }, { preserveScroll: true });
    return (
        <Card title="نگهدارنده" padded={false} actions={canEdit && !starting && <button type="button" className="btn-ghost text-[13px]" onClick={() => setStarting(true)}><Plus size={16} />{retention ? 'برنامهٔ تازه' : 'شروع'}</button>}>
            {starting && <StartForm patientId={patientId} kinds={kinds} defaultMonths={defaultMonths} onDone={() => setStarting(false)} />}
            {!retention && !starting && <p className="px-4 py-3 text-[13px] text-muted">پس از برداشتن براکت یا پایان الاینر، نوع نگهدارندهٔ هر فک و نوبت‌های کنترل را اینجا ثبت کنید تا بیمار به‌موقع فراخوانده شود.</p>}
            {retention && (
                <div className="grid gap-2 px-4 py-3 text-[13px]">
                    <p>بالا: {kinds[retention.upper_kind]} · پایین: {kinds[retention.lower_kind]} <span className="text-faint">· از {faDate(retention.started_on)}</span></p>
                    {retention.note && <p className="text-muted">{retention.note}</p>}
                    <ul className="divide-y divide-line">
                        {retention.checks.map((c) => (
                            <li key={c.seq} className="flex flex-wrap items-center gap-2 py-2">
                                <span className="min-w-24">{faNum(c.months)} ماه · {faDate(c.due_on)}</span>
                                {c.status === 'due' ? <StatusDot tone={c.due_on < today ? 'bad' : 'idle'}>{c.due_on < today ? 'گذشته' : 'در پیش'}</StatusDot> : <StatusDot tone={c.status === 'done' ? 'ok' : 'idle'}>{c.status === 'done' ? 'انجام شد' : 'رد شد'} {c.done_on && faDate(c.done_on)}</StatusDot>}
                                {c.status === 'due' && canEdit && (
                                    <span className="ms-auto flex gap-1">
                                        <button type="button" className="btn-ghost min-h-8 text-[12px]" onClick={() => mark(c.seq, 'done')}><Check size={14} />انجام شد</button>
                                        <button type="button" className="btn-ghost min-h-8 text-[12px]" onClick={() => mark(c.seq, 'skipped')}><X size={14} />رد شد</button>
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                    {canEdit && <button type="button" className="btn-ghost justify-self-start text-[12px] text-bad" onClick={() => router.post(route('retention.end', retention.id), {}, { preserveScroll: true })}>پایان نگهدارنده</button>}
                </div>
            )}
        </Card>
    );
}

function StartForm({ patientId, kinds, defaultMonths, onDone }: { patientId: number; kinds: Record<string, string>; defaultMonths: number[]; onDone: () => void }) {
    const form = useForm({ upper_kind: 'removable', lower_kind: 'fixed', started_on: new Date().toISOString().slice(0, 10), months: defaultMonths.join('، '), note: '' });
    const options = Object.entries(kinds).map(([value, label]) => ({ value, label }));
    const submit = () => {
        form.transform((d) => ({ ...d, months: toLatinDigits(d.months).split(/[,،\s]+/).filter(Boolean).map(Number) }));
        form.post(route('retention.start', patientId), { preserveScroll: true, onSuccess: onDone });
    };
    return (
        <div className="grid gap-3 border-b border-line px-4 py-3">
            <Field label="فک بالا" error={form.errors.upper_kind}><ChoiceCards size="sm" columns={2} value={form.data.upper_kind} onChange={(v) => form.setData('upper_kind', v)} options={options} /></Field>
            <Field label="فک پایین" error={form.errors.lower_kind}><ChoiceCards size="sm" columns={2} value={form.data.lower_kind} onChange={(v) => form.setData('lower_kind', v)} options={options} /></Field>
            <Field label="روز شروع" error={form.errors.started_on}><JalaliDateInput value={form.data.started_on} onChange={(v) => form.setData('started_on', v)} /></Field>
            <Field label="کنترل‌ها، چند ماه پس از شروع" hint="پیش‌فرض مطب؛ با کاما جدا کنید." error={form.errors.months}><input className="input ltr" value={form.data.months} onChange={(e) => form.setData('months', e.target.value)} /></Field>
            <Field label="یادداشت" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
            <div className="flex gap-2">
                <button type="button" className="btn-primary min-h-9 text-[13px]" disabled={form.processing} onClick={submit}><Check size={16} />ثبت</button>
                <button type="button" className="btn-ghost min-h-9 text-[13px]" onClick={onDone}>انصراف</button>
            </div>
        </div>
    );
}
