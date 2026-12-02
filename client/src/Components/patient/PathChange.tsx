/**
 * «تغییر مسیر این بیمار» on a running treatment's card (decisions/0312, owner's go 2026-11-11): the doctor adds a
 * step (a visit or a companion treatment such as scaling) now, before an upcoming stage or at the end, removes an
 * upcoming stage, or passes an open one, for this patient only. Anyone else who works stages sends the doctor a
 * suggestion instead. The data comes from `treatments.path` when the window opens, so the card stays light.
 * Rules: the server decides who may change (`can_change`) and which change is valid; this file only collects the ask.
 * Never: change the treatment's own settings or another patient's path.
 */
import { useForm } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import { Badge, ChoiceCards, Field, Modal, Toggle } from '@/Components/ui';
import { getJson } from '@/lib/http';
import { Trash2 } from '@/lib/icons';

/** The server's PathView (domain/treatments/pathChange.ts). */
interface PathView {
    can_change: boolean;
    personal: boolean;
    open: Array<{ id: number; key: string; label: string; kind: string; can_skip: boolean }>;
    upcoming: Array<{ key: string; label: string; kind: string }>;
    visits: Array<{ code: string; name: string; general: boolean }>;
    services: Array<{ code: string; name: string }>;
    companions: Array<{ id: number; name: string; status: string; waits: boolean }>;
}

/** The button and its window for one running treatment. Input: the treatment's id. */
export default function PathChange({ treatmentId }: { treatmentId: number }) {
    const [open, setOpen] = useState(false);
    const [view, setView] = useState<PathView | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    useEffect(() => {
        if (!open) return;
        const ctl = new AbortController();
        getJson<PathView>(route('treatments.path', treatmentId), { signal: ctl.signal }).then(setView, (e: Error) => e.name !== 'AbortError' && setFailed(e.message));
        return () => ctl.abort();
    }, [open, treatmentId]);
    const close = () => {
        setOpen(false);
        setView(null);
        setFailed(null);
    };
    return (
        <>
            <button type="button" className="btn-ghost text-[13px]" onClick={() => setOpen(true)}>تغییر مسیر این بیمار</button>
            <Modal open={open} onClose={close} title="تغییر مسیر این بیمار" wide>
                {failed && <p className="text-[13px] text-bad">{failed}</p>}
                {!view && !failed && <p className="text-[13px] text-muted">در حال خواندن…</p>}
                {view && (view.can_change ? <ChangeForm treatmentId={treatmentId} view={view} onDone={close} /> : <SuggestForm treatmentId={treatmentId} view={view} onDone={close} />)}
            </Modal>
        </>
    );
}

/** The path as it stands: what is open, what is ahead and the companion treatments it started. */
function PathNow({ view, onRemove, onSkip }: { view: PathView; onRemove?: (key: string) => void; onSkip?: (id: number) => void }) {
    return (
        <div className="grid gap-3 text-[13px]">
            {view.personal && <p className="rounded-xl bg-sun px-3 py-2">مسیر این بیمار قبلاً تغییر کرده و با مسیر خود درمان فرق دارد.</p>}
            <div>
                <p className="mb-1 font-semibold">الان باز</p>
                <ul className="grid gap-1">
                    {view.open.map((s) => (
                        <li key={s.id} className="flex min-h-10 items-center justify-between gap-2 rounded-xl border border-line px-3">
                            <span>{s.label}</span>
                            {onSkip && s.can_skip && <button type="button" className="btn-ghost text-[12px]" onClick={() => onSkip(s.id)}>رد کردن این مرحله</button>}
                        </li>
                    ))}
                </ul>
            </div>
            {view.upcoming.length > 0 && (
                <div>
                    <p className="mb-1 font-semibold">مراحل بعدی</p>
                    <ol className="grid gap-1">
                        {view.upcoming.map((s) => (
                            <li key={s.key} className="flex min-h-10 items-center justify-between gap-2 rounded-xl border border-line px-3">
                                <span>{s.label}</span>
                                {onRemove && <button type="button" className="btn-ghost min-h-10 min-w-10 px-2 text-bad" aria-label={`برداشتن ${s.label}`} onClick={() => onRemove(s.key)}><Trash2 size={15} /></button>}
                            </li>
                        ))}
                    </ol>
                </div>
            )}
            {view.companions.length > 0 && (
                <div>
                    <p className="mb-1 font-semibold">درمان‌های همراه</p>
                    <ul className="flex flex-wrap gap-2">
                        {view.companions.map((c) => <li key={c.id}><Badge tone={c.waits ? 'warn' : 'gray'}>{c.name}{c.waits ? ' · منتظرش است' : c.status === 'completed' ? ' · انجام شد' : ''}</Badge></li>)}
                    </ul>
                </div>
            )}
        </div>
    );
}

type Mode = 'add' | 'remove' | 'skip';

/** The doctor's form: one change with its reason. Posts to `treatments.path.change`; the server audits it. */
function ChangeForm({ treatmentId, view, onDone }: { treatmentId: number; view: PathView; onDone: () => void }) {
    const [mode, setMode] = useState<Mode>('add');
    const form = useForm({
        action: 'add' as Mode, kind: 'visit' as 'visit' | 'linked', visit: view.visits[0]?.code ?? '', service: view.services[0]?.code ?? '',
        wait: true, included: false, label: '', at: 'now' as 'now' | 'before' | 'end', before: view.upcoming[0]?.key ?? '', stage: '', stage_instance_id: 0, reason: '',
    });
    const pick = (m: Mode, patch: Partial<typeof form.data> = {}) => {
        setMode(m);
        form.setData({ ...form.data, ...patch, action: m });
    };
    // Only the fields of the chosen change go up, so an unused empty picker is never checked.
    form.transform((d) => {
        if (d.action === 'remove') return { action: d.action, stage: d.stage, reason: d.reason };
        if (d.action === 'skip') return { action: d.action, stage_instance_id: d.stage_instance_id, reason: d.reason };
        const step = d.kind === 'visit' ? { visit: d.visit || null } : { service: d.service || null, wait: d.wait, included: d.included };
        return { action: d.action, kind: d.kind, ...step, at: d.at, before: d.at === 'before' ? d.before || null : null, reason: d.reason };
    });
    const target = mode === 'remove' ? view.upcoming.find((s) => s.key === form.data.stage)?.label : mode === 'skip' ? view.open.find((s) => s.id === form.data.stage_instance_id)?.label : null;
    const e = form.errors as Record<string, string | undefined>;
    return (
        <div className="grid gap-4">
            <PathNow view={view} onRemove={(stage) => pick('remove', { stage })} onSkip={(id) => pick('skip', { stage_instance_id: id })} />
            <div className="grid gap-3 border-t border-line pt-4">
                {mode === 'add' ? (
                    <>
                        <Field label="مرحلهٔ تازه"><ChoiceCards size="sm" value={form.data.kind} onChange={(kind) => form.setData('kind', kind)} options={[{ value: 'visit', label: 'نوبت', hint: 'یک ویزیت همین درمان یا ویزیت عمومی' }, { value: 'linked', label: 'درمان همراه', hint: 'درمان دیگری با حساب و درمانگر خودش، مثل جرم‌گیری' }]} /></Field>
                        {form.data.kind === 'visit' ? (
                            <Field label="کدام نوبت" error={e.visit}>
                                <select className="input" value={form.data.visit} onChange={(ev) => form.setData('visit', ev.target.value)}>
                                    {view.visits.map((v) => <option key={v.code} value={v.code}>{v.name}{v.general ? ' (عمومی)' : ''}</option>)}
                                </select>
                            </Field>
                        ) : (
                            <>
                                <Field label="کدام درمان" error={e.service}>
                                    <select className="input" value={form.data.service} onChange={(ev) => form.setData('service', ev.target.value)}>
                                        {view.services.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                                    </select>
                                </Field>
                                <Toggle checked={form.data.wait} onChange={(v) => form.setData('wait', v)} label="نوبت بعدی این درمان منتظر بماند تا درمان همراه تمام شود" />
                                <Toggle checked={form.data.included} onChange={(v) => form.setData('included', v)} label="رایگان، جزو همین درمان" />
                            </>
                        )}
                        <Field label="کجای مسیر" error={e.place ?? e.at}>
                            <ChoiceCards size="sm" value={form.data.at} onChange={(at) => form.setData('at', at)} options={[
                                { value: 'now', label: 'همین حالا', hint: 'کنار مرحله‌های باز' },
                                ...(view.upcoming.length ? [{ value: 'before' as const, label: 'پیش از مرحلهٔ…' }] : []),
                                { value: 'end', label: 'آخر مسیر' },
                            ]} />
                        </Field>
                        {form.data.at === 'before' && (
                            <Field label="پیش از" error={e.before}>
                                <select className="input" value={form.data.before} onChange={(ev) => form.setData('before', ev.target.value)}>
                                    {view.upcoming.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                                </select>
                            </Field>
                        )}
                    </>
                ) : (
                    <p className="flex items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2 text-[13px]">
                        <span>{mode === 'remove' ? 'برداشتن' : 'رد کردن'} «{target}» فقط برای همین بیمار. قیمت درمان عوض نمی‌شود.</span>
                        <button type="button" className="btn-ghost text-[12px]" onClick={() => pick('add')}>افزودن مرحله به جایش</button>
                    </p>
                )}
                {(e.stage || e.stage_instance_id) && <p className="text-[13px] text-bad">{e.stage ?? e.stage_instance_id}</p>}
                <Field label="دلیل" error={e.reason}><input className="input" value={form.data.reason} maxLength={300} onChange={(ev) => form.setData('reason', ev.target.value)} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onDone}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.reason.trim()} onClick={() => form.post(route('treatments.path.change', treatmentId), { preserveScroll: true, onSuccess: onDone })}>ثبت تغییر</button>
                </div>
            </div>
        </div>
    );
}

/** A colleague's form: a note that becomes the doctor's task (owner's go 2026-11-11: only the doctor changes a path). */
function SuggestForm({ treatmentId, view, onDone }: { treatmentId: number; view: PathView; onDone: () => void }) {
    const form = useForm({ note: '' });
    return (
        <div className="grid gap-4">
            <PathNow view={view} />
            <div className="grid gap-3 border-t border-line pt-4">
                <p className="text-[13px] text-muted">مسیر بیمار را پزشک تغییر می‌دهد. پیشنهادتان برای پزشک این درمان کار می‌شود.</p>
                <Field label="پیشنهاد" error={form.errors.note}><textarea className="input min-h-24" value={form.data.note} maxLength={500} onChange={(ev) => form.setData('note', ev.target.value)} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onDone}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.note.trim()} onClick={() => form.post(route('treatments.path.suggest', treatmentId), { preserveScroll: true, onSuccess: onDone })}>فرستادن برای پزشک</button>
                </div>
            </div>
        </div>
    );
}
