/**
 * The patient page's «مدارک» (decisions/0064): every document of the patient with its kind, the
 * treatment it belongs to and that treatment's phase, and the form to file a new one. The kind is
 * picked by group; the treatment starts at the patient's only active one and the phase is guessed by
 * the server from the date unless staff pick it. «چند فایل با هم» files several at once, each with a
 * guessed kind (DocumentUpload.tsx, decisions/0065); «سری عکس» fills the standard photo sheet, and
 * pictures open in the viewer (PhotoSeries.tsx, ImageViewer.tsx, decisions/0066). «ساخت سند» writes
 * a locked document from a template (rare/GeneratedDocument.tsx, decisions/0072).
 */
import { router, useForm } from '@inertiajs/react';
import { lazy, Suspense, useRef, useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { MultiUpload } from '@/Components/DocumentUpload';
import type { Reissue } from '@/Components/rare/GeneratedDocument';
import ImageViewer from '@/Components/ImageViewer';
import { SeriesSheet, SeriesUpload, seriesOf } from '@/Components/PhotoSeries';
import { Card, ChoiceCards, Field } from '@/Components/ui';
import { faDate, faDayShort } from '@/lib/format';
import { JsonError, uploadFile } from '@/lib/http';
import { Check, FileCheck, FileText, Loader2, Lock, Photo, Plus, Wand } from '@/lib/icons';
import type { DocumentRow } from '@/types';

// «ساخت سند» is opened from a button; it comes with the background file (lib/chunks.ts, decisions/0332).
const GeneratedDocument = lazy(() => import('@/Components/rare/GeneratedDocument'));

// DICOM and STL open in the scan viewer (decisions/0119): few records have them, so its code and
// libraries come only when one is opened.
const ScanViewer = lazy(() => import('@/Components/rare/ScanViewer'));

/** One group of kinds, as domain/patients/documentKinds.ts `kindPicker` sends it. */
export interface KindGroup {
    key: string;
    label: string;
    phases: Array<{ value: string; label: string }>;
    kinds: Array<{ code: string; label: string }>;
}

interface TreatmentOption { id: number; service: string; status: string }

export default function PatientDocuments({ patientId, documents, groups, treatments, canAdd }: {
    patientId: number;
    documents: DocumentRow[];
    groups: KindGroup[];
    treatments: TreatmentOption[];
    canAdd: boolean;
}) {
    const [adding, setAdding] = useState(false);
    // How «ثبت مدرک» files: one document, several files with a guessed kind, or the photo series.
    const [mode, setMode] = useState<'one' | 'many' | 'series'>('one');
    const many = mode !== 'one';
    const [viewing, setViewing] = useState<number | null>(null);
    const [comparing, setComparing] = useState<DocumentRow | null>(null);
    // «ساخت سند»: closed (null), a new one (false) or a new issue of an earlier one.
    const [generating, setGenerating] = useState<Reissue | false | null>(null);
    const images = documents.filter((d) => d.has_file && d.is_image);
    const scans = documents.filter((d) => d.has_file && d.viewer);
    const [scanning, setScanning] = useState<number | null>(null);
    const series = seriesOf(documents);
    const [seriesKey, setSeriesKey] = useState<string | null>(null);
    const shown = series.find((x) => x.key === seriesKey) ?? series[0];
    const active = treatments.filter((t) => t.status === 'active');
    // '' leaves the choice to the server (the only active treatment); 'none' files it under the patient alone.
    const form = useForm({ kind: groups[0]?.kinds[0]?.code ?? 'other', title: '', taken_on: '', treatment_id: active.length === 1 ? String(active[0].id) : '', phase: '' });
    const group = groups.find((g) => g.kinds.some((k) => k.code === form.data.kind));
    const phased = !!group?.phases.length;
    const file = useRef<HTMLInputElement>(null);
    const [uploading, setUploading] = useState(false);
    const [fileError, setFileError] = useState<string | null>(null);
    const done = () => { form.reset(); setAdding(false); setMode('one'); if (file.current) file.current.value = ''; };
    const phasedKind = (kind: string) => !!groups.find((g) => g.kinds.some((k) => k.code === kind))?.phases.length;
    const fields = () => {
        const d = form.data;
        return Object.fromEntries(Object.entries({ kind: d.kind, title: d.title, taken_on: d.taken_on, treatment_id: phased ? d.treatment_id || 'none' : 'none', phase: phased && d.treatment_id ? d.phase : '' }).filter(([, v]) => v !== ''));
    };
    // With a file: the bytes go up as they are; without one, the record alone counts for prerequisites.
    const save = async () => {
        const f = file.current?.files?.[0];
        if (!f) {
            form.transform(fields);
            return form.post(route('patients.documents.store', patientId), { preserveScroll: true, onSuccess: done });
        }
        setUploading(true);
        setFileError(null);
        try {
            await uploadFile(`${route('patients.documents.upload', patientId)}?${new URLSearchParams(fields())}`, f);
            done();
            router.reload({ only: ['documents'] });
        } catch (e) {
            setFileError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'ارسال فایل ناموفق بود.');
        } finally {
            setUploading(false);
        }
    };
    return (
        <Card title="مدارک" padded={false} actions={canAdd && (
            <div className="flex gap-1">
                <button type="button" className="btn-ghost text-[13px]" onClick={() => setGenerating(false)}><FileCheck size={16} />ساخت سند</button>
                <button type="button" className="btn-ghost text-[13px]" onClick={() => setAdding(!adding)}><Plus size={16} />ثبت مدرک</button>
            </div>
        )}>
            {generating !== null && <Suspense fallback={null}><GeneratedDocument patientId={patientId} reissue={generating || null} onClose={() => setGenerating(null)} /></Suspense>}
            {adding && (
                <div className="grid gap-3 border-b border-line p-4">
                    <ChoiceCards size="sm" value={mode} onChange={(v) => setMode(v as typeof mode)} options={[{ value: 'one', label: 'یک مدرک' }, { value: 'many', label: 'چند فایل با هم' }, { value: 'series', label: 'سری عکس' }]} />
                    {!many && (
                        <Field label="نوع مدرک" error={form.errors.kind}>
                            <select className="input" value={form.data.kind} onChange={(e) => form.setData('kind', e.target.value)}>
                                {groups.map((g) => (
                                    <optgroup key={g.key} label={g.label}>
                                        {g.kinds.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}
                                    </optgroup>
                                ))}
                            </select>
                        </Field>
                    )}
                    {(many || phased) && treatments.length > 0 && (
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="درمان" error={form.errors.treatment_id} hint={mode === 'many' ? 'برای همهٔ فایل‌ها؛ مدارک قانونی و مالی به خود بیمار می‌روند.' : undefined}>
                                <select className="input" value={form.data.treatment_id} onChange={(e) => form.setData('treatment_id', e.target.value)}>
                                    <option value="">بدون درمان (فقط بیمار)</option>
                                    {treatments.map((t) => <option key={t.id} value={t.id}>{t.service}{t.status === 'active' ? '' : ' (پایان‌یافته)'}</option>)}
                                </select>
                            </Field>
                            {!many && form.data.treatment_id && (
                                <Field label="مرحلهٔ درمان" error={form.errors.phase}>
                                    <select className="input" value={form.data.phase} onChange={(e) => form.setData('phase', e.target.value)}>
                                        <option value="">خودکار از تاریخ</option>
                                        {group!.phases.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                                    </select>
                                </Field>
                            )}
                        </div>
                    )}
                    {mode === 'series' ? <SeriesUpload patientId={patientId} treatmentId={form.data.treatment_id || 'none'} onSent={() => router.reload({ only: ['documents', 'treatments', 'processes', 'timeline'] })} /> : mode === 'many' ? <MultiUpload patientId={patientId} groups={groups} treatmentField={(kind) => (phasedKind(kind) && form.data.treatment_id) || 'none'} onDone={done} /> : (
                        <>
                            <Field label="فایل (عکس یا PDF، اختیاری)" error={fileError ?? undefined} hint="بدون فایل، فقط دریافت مدرک ثبت می‌شود.">
                                <input ref={file} type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.dcm,application/dicom,.stl,model/stl" className="input py-2" />
                            </Field>
                            <Field label="تاریخ" error={form.errors.taken_on}><JalaliDateInput optional value={form.data.taken_on} onChange={(v) => form.setData('taken_on', v)} /></Field>
                            <Field label="توضیح (اختیاری)"><input className="input" value={form.data.title} onChange={(e) => form.setData('title', e.target.value)} /></Field>
                            <button type="button" className="btn-primary" disabled={form.processing || uploading} onClick={save}>{uploading && <Loader2 size={16} className="animate-spin" />}ثبت</button>
                        </>
                    )}
                </div>
            )}
            {shown && (
                <div className="grid gap-2 border-b border-line p-4">
                    {series.length > 1 && (
                        <select className="input" aria-label="سری عکس" value={shown.key} onChange={(e) => setSeriesKey(e.target.value)}>
                            {series.map((x) => <option key={x.key} value={x.key}>سری عکس {faDayShort(x.day)}{x.label && ` · ${x.label}`}</option>)}
                        </select>
                    )}
                    <SeriesSheet series={shown} onOpen={(doc) => setViewing(images.indexOf(doc))} />
                </div>
            )}
            {viewing !== null && viewing >= 0 && (
                <ImageViewer
                    images={images.map((d) => ({ id: d.id, label: [d.kind_label, d.view_label].filter(Boolean).join(' · '), sub: [d.taken_on ? faDayShort(d.taken_on) : faDate(d.created_at), d.treatment, d.phase_label].filter(Boolean).join('، '), has_original: d.has_original }))}
                    start={viewing}
                    onClose={() => setViewing(null)}
                />
            )}
            {scanning !== null && (
                <Suspense fallback={null}><ScanViewer scans={scans} start={scanning} canEdit={canAdd} onClose={() => setScanning(null)} /></Suspense>
            )}
            {comparing && (
                <ImageViewer
                    images={[
                        { id: comparing.id, label: `${comparing.kind_label} · فایل فعلی` },
                        { id: comparing.id, label: `${comparing.kind_label} · نسخهٔ اصلاح‌شده`, sub: comparing.correction_steps?.join('، '), src: `${route('documents.show', comparing.id)}?corrected=1` },
                    ]}
                    start={1}
                    onClose={() => setComparing(null)}
                />
            )}
            {documents.length ? (
                <ul className="divide-y divide-line">
                    {documents.map((d) => (
                        <li key={d.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]">
                            {d.is_image ? <Photo size={16} className="shrink-0 text-brand-600" /> : <FileText size={16} className="shrink-0 text-brand-600" />}
                            <span className="min-w-0 flex-1">
                                {d.has_file && d.is_image ? (
                                    <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setViewing(images.indexOf(d))}>{d.kind_label}{d.view_label && ` · ${d.view_label}`}</button>
                                ) : d.has_file && d.viewer ? (
                                    <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setScanning(scans.indexOf(d))}>{d.kind_label} · {d.viewer === 'stl' ? 'مدل سه‌بعدی' : 'DICOM'}</button>
                                ) : d.has_file ? <a href={route('documents.show', d.id)} target="_blank" rel="noopener" className="font-medium text-brand-700 hover:underline">{d.kind_label}</a> : d.kind_label}
                                {d.title && <span className="text-muted"> · {d.title}</span>}
                                {(d.treatment || d.source === 'patient') && (
                                    <span className="block text-[12px] text-faint">{[d.treatment && [d.treatment, d.phase_label].filter(Boolean).join('، '), d.source === 'patient' && 'ارسال بیمار'].filter(Boolean).join(' · ')}</span>
                                )}
                                {d.generated && (
                                    <span className="flex items-center gap-1 text-[12px] text-faint"><Lock size={13} />ساخت سیستم، قفل‌شده{d.generated.replaced && ' · نسخهٔ تازه‌تری دارد'}</span>
                                )}
                                {d.lab_order && <LabOrderState state={d.lab_order} />}
                            </span>
                            {d.pending && canAdd ? (
                                <button type="button" className="btn-ghost min-h-10 text-[13px]" title="پس از تأیید، برای پیش‌نیازهای درمان حساب می‌شود" onClick={() => router.post(route('documents.accept', d.id), {}, { preserveScroll: true })}><Check size={15} />تأیید</button>
                            ) : <span className="text-faint">{d.taken_on ? faDayShort(d.taken_on) : faDate(d.created_at)}</span>}
                            {canAdd && d.generated?.code && d.generated.source_id && !d.generated.replaced && (
                                <button type="button" className="btn-ghost min-h-10 text-[13px]" title="اگر پرونده تغییر کرده، نسخهٔ تازه با دادهٔ امروز؛ این نسخه هم می‌ماند" onClick={() => setGenerating({ code: d.generated!.code!, source_id: d.generated!.source_id!, supersedes_id: d.id })}>نسخهٔ تازه</button>
                            )}
                            {d.correction === 'ready' && canAdd && <CorrectionReady d={d} onCompare={() => setComparing(d)} />}
                        </li>
                    ))}
                </ul>
            ) : (
                !adding && <p className="px-5 py-6 text-center text-muted">مدرکی ثبت نشده است.</p>
            )}
        </Card>
    );
}

/**
 * A corrected copy waits (decisions/0070): what it changed, a side-by-side look in the viewer, and the
 * person's choice. Accepting keeps the file as it arrived as «فایل اصلی»; nothing is deleted.
 */
function CorrectionReady({ d, onCompare }: { d: DocumentRow; onCompare: () => void }) {
    const post = (name: string) => router.post(route(name, d.id), {}, { preserveScroll: true });
    return (
        <div className="flex w-full flex-wrap items-center gap-2 rounded-xl bg-brand-50 px-3 py-2">
            <Wand size={16} className="shrink-0 text-brand-700" />
            <span className="min-w-0 flex-1 text-[12px]">نسخهٔ اصلاح‌شده آماده است: {d.correction_steps?.join('، ')}</span>
            <button type="button" className="btn-ghost min-h-10 text-[13px]" onClick={onCompare}>مقایسه</button>
            <button type="button" className="btn-secondary min-h-10 text-[13px]" onClick={() => post('documents.correction.accept')}><Check size={15} />پذیرفتن</button>
            <button type="button" className="btn-ghost min-h-10 text-[13px]" onClick={() => post('documents.correction.reject')}>اصلی بماند</button>
        </div>
    );
}

/** A signed lab order's state beside its fixed copy (decisions/0291): sent, seen by the lab, back. */
function LabOrderState({ state }: { state: NonNullable<DocumentRow['lab_order']> }) {
    const steps: Array<[string, string | null]> = [['ارسال شد', state.sent_at], ['لابراتوار دید', state.seen_at], ['برگشت', state.back_at]];
    const done = steps.filter(([, at]) => at);
    return (
        <a href={route('labwork.show', state.job_id)} className="block text-[12px] text-faint hover:text-brand-700">
            {done.length ? done.map(([label, at]) => `${label} ${faDate(at)}`).join(' · ') : 'دستور لابراتوار هنوز ارسال نشده'}
        </a>
    );
}
