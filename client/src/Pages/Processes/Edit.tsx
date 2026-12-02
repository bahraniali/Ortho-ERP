/**
 * The process editor: a treatment path's stages, their conditions and actions, drafts and publishing a new version.
 * Running treatments stay on their version; publishing shows what the new one touches first.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { freeKey, insertBlock, type Arrow, type BlockSpec } from '@/Components/process/blocks';
import { moveStage } from '@/Components/process/flow';
import FlowView from '@/Components/process/FlowView';
import InsertMenu from '@/Components/process/InsertMenu';
import { wordsOf } from '@/Components/process/phrases';
import PublishModal from '@/Components/process/PublishModal';
import StagePanel, { type PathType } from '@/Components/process/StagePanel';
import TrialRun from '@/Components/process/TrialRun';
import { type Graph, type Stage, type Vocab } from '@/Components/process/types';
import { useGraphHistory } from '@/Components/process/useGraphHistory';
import { Badge, Card, Field, Modal, PageHeader, SidePanel, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDate, faNum } from '@/lib/format';
import { AlertTriangle, Play, Plus, Redo, RefreshCw, Save, Undo } from '@/lib/icons';

interface Version { id: number; version_no: number; status: string; published_at: string | null; active_instances: number }

const blankStage = (key: string): Stage => ({ key, label: 'مرحله جدید', kind: 'task', role: 'any', description: '', checklist: [], prerequisites: [], on_enter: [], outcomes: [{ key: 'done', label: 'انجام شد', next: null, actions: [] }] });

/** Strip what does not belong to the kind, so a stage changed from visit to task still validates. */
function clean(s: Stage): Stage {
    const out: Stage = { ...s };
    if (s.kind !== 'appointment') {
        delete out.appointment_type;
        delete out.interval;
        delete out.interval_from;
    }
    if (s.kind !== 'wait') delete out.wait_days;
    if (!out.sla_hours) delete out.sla_hours;
    if (!out.patient_label?.trim()) delete out.patient_label;
    if (!out.patient_text?.trim()) delete out.patient_text;
    out.checklist = s.checklist.map((c) => c.trim()).filter(Boolean);
    return out;
}

export default function ProcessEdit({ process, versions, draft_id, graph: initial, errors: draftErrors, appointment_types, processes, companions, vocab, starter, owner }: {
    process: { id: number; code: string; name: string; summary: string | null; is_active: boolean; current_version_id: number | null };
    /** The treatment whose path this is (decisions/0287); null for a path no treatment owns. */
    owner: { id: number; name: string } | null;
    versions: Version[];
    draft_id: number | null;
    graph: Graph;
    errors: Record<string, string>;
    appointment_types: PathType[];
    processes: Array<{ code: string; name: string }>;
    /** The treatments a «درمان همراه» stage may start (decisions/0312). */
    companions: Array<{ code: string; name: string }>;
    vocab: Vocab;
    /** The default map for a starter process, offered to clinics made before it changed (decisions/0175). */
    starter: Graph | null;
}) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the recursive Condition type is too deep for useForm's key paths
    const form = useForm<Record<string, any>>({ graph: initial });
    const g = form.data.graph as Graph;
    const [selected, setSelected] = useState<string | null>(g.start);
    /** Below `xl` the stage editor is a sheet over the map, open only after a step is picked. */
    const [sheet, setSheet] = useState(false);
    const pick = (key: string) => {
        setSelected(key);
        setSheet(true);
    };
    const [trying, setTrying] = useState(false);
    const [insertAt, setInsertAt] = useState<Arrow | null>(null);
    const [publishing, setPublishing] = useState(false);
    const [migrating, setMigrating] = useState<Version | null>(null);
    const meta = useForm({ name: process.name, summary: process.summary ?? '', is_active: process.is_active });
    const errs: Record<string, string> = { ...draftErrors, ...(form.errors as Record<string, string>) };
    const invalid = useMemo(() => {
        const s = new Set<string>();
        for (const k of Object.keys(errs)) {
            const m = /^(?:graph\.)?stages\.(\d+)/.exec(k);
            if (m && g.stages[+m[1]]) s.add(g.stages[+m[1]].key);
        }
        return s;
    }, [errs, g]);
    const index = g.stages.findIndex((s) => s.key === selected);
    const stage = index >= 0 ? g.stages[index] : null;
    const stageErrors = Object.entries(errs).filter(([k]) => new RegExp(`^(?:graph\\.)?stages\\.${index}(\\.|$)`).test(k)).map(([, v]) => v);
    const words = useMemo(() => wordsOf(g, vocab.document_kinds, vocab.medical_items), [g, vocab]);

    const formRef = useRef(form);
    formRef.current = form;
    const history = useGraphHistory(g, useCallback((next: Graph) => formRef.current.setData('graph', next), []));
    const setGraph = (next: Graph) => history.set(next);
    const setStage = (patch: Partial<Stage>) => history.set({ ...g, stages: g.stages.map((s, i) => (i === index ? { ...s, ...patch } : s)) }, true);
    const addStage = () => {
        const key = freeKey('stage', g.stages.map((s) => s.key));
        setGraph({ ...g, stages: [...g.stages, blankStage(key)] });
        pick(key);
    };
    const errorList = useMemo(() => errorsByStage(errs, g), [errs, g]);
    const unsaved = useUnsaved(g, initial);
    const removeStage = async () => {
        if (!stage || !(await ask(`مرحله «${stage.label}» حذف شود؟ نتیجه‌هایی که به آن می‌رسند به «پایان» تغییر می‌کنند.`))) return;
        const stages = g.stages.filter((s) => s.key !== stage.key).map((s) => ({ ...s, outcomes: s.outcomes.map((o) => (o.next === stage.key ? { ...o, next: null } : o)) }));
        setGraph({ start: g.start === stage.key ? stages[0]?.key ?? '' : g.start, stages });
        setSelected(stages[0]?.key ?? null);
    };
    /** Put a stage or a block on one arrow and open its first stage (decisions/0167, 0170). */
    const insertOn = (at: Arrow, spec: BlockSpec) => {
        const r = insertBlock(g, at.from, at.outcome, spec);
        setGraph(r.graph);
        pick(r.entry);
    };
    const payload = () => ({ graph: { ...g, stages: g.stages.map(clean) } });
    const save = (then?: () => void) => {
        form.transform(payload);
        form.put(route('processes.draft', process.id), { preserveScroll: true, onSuccess: (p) => { unsaved.saved(g); if (!Object.keys(p.props.errors as object).length) then?.(); } });
    };
    const publish = () => save(() => router.post(route('processes.publish', process.id), {}, { preserveScroll: true, onSuccess: () => setPublishing(false) }));
    return (
        <AppLayout title={owner ? `مسیر ${owner.name}` : process.name} wide>
            <PageHeader
                title={owner ? `مسیر درمان «${owner.name}»` : process.name}
                subtitle={<span className="flex flex-wrap items-center gap-2">{owner && <Link href={`${route('services.edit', owner.id)}#path`} className="text-[13px] text-brand-700 underline">برگشت به صفحهٔ درمان</Link>}{versions.filter((v) => v.status === 'published').map((v) => <Badge key={v.id} tone="brand">نسخه فعال {faNum(v.version_no)}</Badge>)}{draft_id && <Badge tone="warn">پیش‌نویس</Badge>}{Object.keys(errs).length > 0 && <Badge tone="bad">{faNum(Object.keys(errs).length)} ایراد</Badge>}</span>}
                actions={
                    <>
                        <span className="inline-flex">
                            <button type="button" className="btn-ghost" disabled={!history.canUndo} onClick={history.undo} aria-label="واگرد" title="واگرد (Ctrl+Z)"><Undo size={18} /></button>
                            <button type="button" className="btn-ghost" disabled={!history.canRedo} onClick={history.redo} aria-label="ازنو" title="ازنو (Ctrl+Shift+Z)"><Redo size={18} /></button>
                        </span>
                        <button type="button" className="btn-secondary" onClick={() => setTrying(true)}><Play size={16} />اجرای آزمایشی</button>
                        <button type="button" className="btn-secondary" disabled={form.processing} onClick={() => save()}><Save size={16} />ذخیره پیش‌نویس</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={() => setPublishing(true)}>ذخیره</button>
                    </>
                }
            />
            {/* The map and the selected step's editor side by side from `xl` up; below, the editor is a sheet (decisions/0242). */}
            <div className="grid gap-5 xl:grid-cols-5">
                <div className="grid content-start gap-4 xl:col-span-3">
                    {errorList.length > 0 && (
                        <Card title={<span className="flex items-center gap-2 text-bad"><AlertTriangle size={18} />{faNum(errorList.length)} ایراد پیش از ذخیره</span>}>
                            <ul className="grid gap-1.5 text-[13px]">
                                {errorList.map((e, i) => (
                                    <li key={i}>
                                        {e.stage ? <button type="button" className="text-start hover:underline" onClick={() => pick(e.stage!.key)}><b>{e.stage.label}:</b> {e.message}</button> : e.message}
                                    </li>
                                ))}
                            </ul>
                        </Card>
                    )}
                    <FlowView graph={g} selected={selected} onSelect={pick} invalid={invalid} onInsert={setInsertAt} onMove={(key, dir) => setGraph(moveStage(g, key, dir))} />
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className="btn-secondary" onClick={addStage}><Plus size={16} />مرحله جدید</button>
                        {starter && (
                            <button type="button" className="btn-ghost text-[13px]" onClick={async () => { if (await ask('مسیر آماده تازه جای نقشهٔ فعلی در ویرایشگر بنشیند؟ تا ذخیره یا فعال نکنید چیزی عوض نمی‌شود.')) { setGraph(starter); setSelected(starter.start); } }}>
                                <RefreshCw size={16} />مسیر آماده تازه
                            </button>
                        )}
                        {draft_id && process.current_version_id && <button type="button" className="btn-ghost text-[13px]" onClick={async () => (await ask('پیش‌نویس کنار گذاشته شود؟')) && router.delete(route('processes.discard', process.id))}>کنار گذاشتن پیش‌نویس</button>}
                    </div>
                    <Card title="مشخصات و نسخه‌ها">
                        <div className="grid gap-3">
                            <Field label="نام" error={meta.errors.name}><input className="input" value={meta.data.name} onChange={(e) => meta.setData('name', e.target.value)} /></Field>
                            <Field label="توضیح"><input className="input" value={meta.data.summary} onChange={(e) => meta.setData('summary', e.target.value)} /></Field>
                            <Toggle checked={meta.data.is_active} onChange={(v) => meta.setData('is_active', v)} label="فعال" />
                            <button type="button" className="btn-secondary" onClick={() => meta.put(route('processes.update', process.id), { preserveScroll: true })}>ذخیره مشخصات</button>
                            <ul className="mt-2 divide-y divide-line border-t border-line text-[13px]">
                                {versions.map((v) => (
                                    <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                        <span>نسخه {faNum(v.version_no)} <span className="text-muted">· {v.status === 'published' ? `فعال از ${faDate(v.published_at)}` : v.status === 'draft' ? 'پیش‌نویس' : 'بایگانی'}</span></span>
                                        <span className="flex items-center gap-2">
                                            {v.active_instances > 0 && <span className="text-muted">{faNum(v.active_instances)} درمان</span>}
                                            {v.status === 'retired' && v.active_instances > 0 && process.current_version_id && <button type="button" className="btn-secondary min-h-8 px-2 text-[12px]" onClick={() => setMigrating(v)}>انتقال به نسخه فعال</button>}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </Card>
                </div>
                <div className="xl:col-span-2">
                    <SidePanel open={sheet} onClose={() => setSheet(false)} label="ویرایش مرحله">
                        <div className="xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto">
                            {stage ? (
                                <StagePanel key={stage.key} graph={g} stage={stage} errors={stageErrors} vocab={vocab} words={words} appointmentTypes={appointment_types} owner={owner} processes={processes} companions={companions}
                                    onChange={setStage} onRemove={removeStage}
                                    onInsertBlock={(outcome, spec) => insertOn({ from: stage.key, outcome }, spec)} onMakeStart={() => setGraph({ ...g, start: stage.key })}
                                    onAddOutcome={() => {
                                        const key = freeKey('out', stage.outcomes.map((o) => o.key));
                                        setGraph({ ...g, stages: g.stages.map((s, i) => (i === index ? { ...s, outcomes: [...s.outcomes, { key, label: 'نتیجه جدید', next: null, actions: [] }] } : s)) });
                                        return key;
                                    }} />
                            ) : (
                                <Card><p className="py-10 text-center text-muted">یک مرحله را در نقشه انتخاب کنید.</p></Card>
                            )}
                        </div>
                    </SidePanel>
                </div>
            </div>
            {insertAt && <InsertMenu vocab={vocab} onPick={(spec) => insertOn(insertAt, spec)} onClose={() => setInsertAt(null)} />}
            {trying && <TrialRun graph={payload().graph} vocab={vocab} onClose={() => setTrying(false)} />}
            {publishing && <PublishModal processId={process.id} graph={payload().graph} busy={form.processing} onConfirm={publish} onClose={() => setPublishing(false)} />}
            {migrating && <MigrateModal processId={process.id} from={migrating} graph={g} published={versions.find((v) => v.status === 'published')} onClose={() => setMigrating(null)} />}
        </AppLayout>
    );
}

/** One problem the checks found, with the stage it is on when it is on one. */
interface StageError { stage: Stage | null; message: string }

/** The checks' errors in stage order, each with its stage, for the list above the map (decisions/0242). */
function errorsByStage(errs: Record<string, string>, g: Graph): StageError[] {
    return Object.entries(errs)
        .map(([k, message]) => {
            const m = /^(?:graph\.)?stages\.(\d+)/.exec(k);
            return { at: m ? +m[1] : -1, stage: m ? g.stages[+m[1]] ?? null : null, message };
        })
        .sort((a, b) => a.at - b.at)
        .map(({ stage, message }) => ({ stage, message }));
}

/**
 * Whether the map differs from what was last saved, and a guard while it does: the browser asks
 * before the tab closes and the page asks before an Inertia visit away (owner's review 2026-11-08:
 * a change made by mistake on a phone was lost without a word). Saving and publishing are not visits away.
 */
function useUnsaved(g: Graph, initial: Graph) {
    const savedJson = useRef(JSON.stringify(initial));
    const dirty = JSON.stringify(g) !== savedJson.current;
    useEffect(() => {
        if (!dirty) return;
        const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
        window.addEventListener('beforeunload', onUnload);
        const off = router.on('before', (e) => {
            if (e.detail.visit.method !== 'get') return;
            // eslint-disable-next-line no-alert -- the one blocking question a leave guard needs; Inertia waits on it
            if (!window.confirm('تغییرهای ذخیره‌نشده از دست می‌روند. صفحه را ترک می‌کنید؟')) e.preventDefault();
        });
        return () => {
            window.removeEventListener('beforeunload', onUnload);
            off();
        };
    }, [dirty]);
    return { dirty, saved: (next: Graph) => { savedJson.current = JSON.stringify(next); } };
}

/** Move the running treatments of an old version onto the published one; stages that no longer exist are mapped by hand. */
function MigrateModal({ processId, from, graph, published, onClose }: { processId: number; from: Version; graph: Graph; published?: Version; onClose: () => void }) {
    const form = useForm<{ from_version_id: number; mapping: Record<string, string> }>({ from_version_id: from.id, mapping: {} });
    const errs = form.errors as Record<string, string>;
    const missing = Object.keys(errs).filter((k) => k.startsWith('mapping.')).map((k) => k.slice(8));
    return (
        <Modal open onClose={onClose} title={`انتقال درمان‌های نسخه ${faNum(from.version_no)}`}>
            <div className="grid gap-4">
                <p className="text-[13px] text-muted">{faNum(from.active_instances)} درمان در حال درمان به نسخه {faNum(published?.version_no ?? 0)} منتقل می‌شوند. مرحله فعلی هر درمان با همان کلید در نسخه جدید ادامه پیدا می‌کند. اگر مرحله‌ای حذف یا تغییرنام شده باشد، مرحله معادل را انتخاب کنید.</p>
                <p className="text-[12px] text-faint">نقشهٔ این صفحه پیش‌نویس فعلی است؛ انتقال به نسخهٔ فعال انجام می‌شود.</p>
                {missing.map((k) => (
                    <Field key={k} label={`مرحله «${k}»`} error={errs[`mapping.${k}`]}>
                        <select className="input" value={form.data.mapping[k] ?? ''} onChange={(e) => form.setData('mapping', { ...form.data.mapping, [k]: e.target.value })}>
                            <option value="">انتخاب کنید</option>
                            {graph.stages.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                        </select>
                    </Field>
                ))}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('processes.migrate', processId), { preserveScroll: true, onSuccess: onClose })}>انتقال</button>
                </div>
            </div>
        </Modal>
    );
}
