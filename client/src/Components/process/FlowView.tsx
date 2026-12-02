import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { STAGE_KIND_HINTS, STAGE_KIND_LABELS, STAGE_ROLE_LABELS } from '../../../../shared/processWords';
import type { Arrow } from './blocks';
import { layoutFlow, type FlowExit, type FlowLane, type FlowStep } from './flow';
import type { Graph, Stage } from './types';
import { faNum } from '@/lib/format';
import { AlertTriangle, ArrowDown, ArrowUp, Bolt, Calendar, CheckSquare, Flag, Hourglass, LinkChain, Lock, Plus, Question, Rejoin, Repeat, ShieldCheck } from '@/lib/icons';

/**
 * The process as a column of steps (owner's review 2026-11-08, decisions/0242): one icon per kind
 * with a legend above, the main path top to bottom, each other answer either a side lane boxed under
 * its step or a one-line note. Nothing crosses: a lane that goes round again ends in a «دوباره» mark
 * that names the step, instead of a line drawn back up.
 * Rules: the layout is flow.ts's (pure, tested); this file only draws it. Every «+» puts a step on
 * one answer (blocks.ts); the arrows move a step of the main path (moveStage).
 * Never: change the graph here; hold state other than what the editor passes in.
 */

type Kind = keyof typeof STAGE_KIND_LABELS;

/** Colour and icon per kind; the legend and the tiles read the same table so they never disagree. The kinds a stage
 * card also shows wear the same pastel ink as there (StageCard.tsx, decisions/0347), day and night. */
const KIND_LOOK: Record<Kind, { color: string; Icon: typeof Calendar }> = {
    appointment: { color: 'var(--color-sky-ink)', Icon: Calendar },
    task: { color: 'var(--color-mint-ink)', Icon: CheckSquare },
    approval: { color: 'var(--color-lav-ink)', Icon: ShieldCheck },
    decision: { color: 'var(--color-peach-ink)', Icon: Question },
    wait: { color: 'var(--color-sun-ink)', Icon: Hourglass },
    auto: { color: '#7c3aed', Icon: Bolt },
    linked: { color: '#be185d', Icon: LinkChain },
};
const END_COLOR = '#94a3b8';
const LOOP_COLOR = '#7c3aed';
/** Side lanes take these in turn, so two lanes under one step are told apart at a glance. */
const LANE_COLORS = ['#b45309', '#7c3aed', '#0369a1', '#be185d'];

const lookOf = (kind: string) => KIND_LOOK[kind as Kind] ?? KIND_LOOK.task;
const tone = (color: string) => ({ '--k': color }) as CSSProperties;

interface Ctx {
    stages: Map<string, Stage>;
    start: string;
    selected: string | null;
    invalid: Set<string>;
    onSelect: (key: string) => void;
    onInsert?: (at: Arrow) => void;
    onMove?: (key: string, dir: 'up' | 'down') => void;
}

/** The kind's icon in its colour, for the stage editor's title and kind picker. */
export function KindIcon({ kind, size = 18 }: { kind: string; size?: number }) {
    const { color, Icon } = lookOf(kind);
    return <Icon size={size} style={{ color }} aria-hidden className="shrink-0" />;
}

/** The legend: what each icon means, in the clinic's words (the owner's «a guide beside each symbol»). */
export function FlowLegend() {
    return (
        <div className="card flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-[13px]" aria-label="راهنمای نمادها">
            <span className="font-medium text-muted">راهنما:</span>
            {(Object.keys(KIND_LOOK) as Kind[]).map((k) => {
                const { color, Icon } = KIND_LOOK[k];
                return (
                    <span key={k} className="inline-flex items-center gap-1.5" title={STAGE_KIND_HINTS[k]}>
                        <Mark color={color}><Icon size={15} /></Mark>{STAGE_KIND_LABELS[k]}
                    </span>
                );
            })}
            <span className="inline-flex items-center gap-1.5"><Mark color={LOOP_COLOR} dashed><Repeat size={15} /></Mark>تکرار</span>
            <span className="inline-flex items-center gap-1.5"><Mark color={END_COLOR}><Flag size={15} /></Mark>پایان</span>
            <span className="inline-flex items-center gap-1.5"><Mark color="var(--color-brand-600)"><Plus size={15} /></Mark>افزودن مرحله</span>
        </div>
    );
}

function Mark({ color, dashed, children }: { color: string; dashed?: boolean; children: ReactNode }) {
    return <i style={tone(color)} className={`grid size-[26px] place-items-center rounded-xl border-2 bg-surface text-[var(--k)] not-italic border-[var(--k)] ${dashed ? 'border-dashed' : ''}`}>{children}</i>;
}

/**
 * The flow view. Selecting a step opens it in the editor; «+» asks what to put on that answer; the
 * arrows beside the selected main-path step move it.
 */
export default function FlowView({ graph, selected, invalid, onSelect, onInsert, onMove }: {
    graph: Graph; selected: string | null; invalid: Set<string>; onSelect: (key: string) => void; onInsert?: (at: Arrow) => void; onMove?: (key: string, dir: 'up' | 'down') => void;
}) {
    const flow = useMemo(() => layoutFlow(graph), [graph]);
    const ctx: Ctx = { stages: new Map(graph.stages.map((s) => [s.key, s])), start: graph.start, selected, invalid, onSelect, onInsert, onMove };
    return (
        <div className="grid gap-3">
            <FlowLegend />
            <div className="card overflow-x-auto p-4 sm:p-6">
                {flow.main.steps.length ? <Lane lane={flow.main} ctx={ctx} above={[]} main /> : <p className="py-6 text-center text-muted">هنوز مرحله‌ای نیست.</p>}
            </div>
            {flow.apart.length > 0 && (
                <div className="card grid gap-3 p-4">
                    <p className="flex items-center gap-2 text-[13px] text-warn"><AlertTriangle size={16} />این مرحله‌ها در مسیر نیستند؛ از هیچ پاسخی به آن‌ها نمی‌رسیم.</p>
                    {flow.apart.map((k) => <StepRow key={k} stage={ctx.stages.get(k)!} ctx={ctx} />)}
                </div>
            )}
        </div>
    );
}

/**
 * One lane: its steps on a rail, the links between them, and how it ends. `above` is every step a
 * reader has passed to get here, so a link to one of them reads as «again».
 */
function Lane({ lane, ctx, above, main = false, back }: { lane: FlowLane; ctx: Ctx; above: string[]; main?: boolean; back?: string }) {
    const last = lane.steps.at(-1);
    return (
        <ol className="relative before:absolute before:inset-y-7 before:start-[27px] before:w-0.5 before:bg-line-strong">
            {lane.steps.map((step, i) => {
                const passed = [...above, ...lane.steps.slice(0, i + 1).map((s) => s.key)];
                return (
                    <li key={step.key}>
                        {i > 0 && <Link step={step} ctx={ctx} />}
                        <StepRow stage={ctx.stages.get(step.key)!} ctx={ctx} number={main ? i + 1 : undefined}
                            move={main ? { up: i > 0, down: i < lane.steps.length - 1 } : undefined}
                            notes={step.exits.map((e) => <ExitNote key={e.outcome} exit={e} ctx={ctx} loop={e.to !== null && passed.includes(e.to)} />)} />
                        {step.branches.map((b, j) => (
                            <section key={b.outcome} style={tone(LANE_COLORS[j % LANE_COLORS.length])} className="relative my-3 ms-9 rounded-2xl sm:ms-[4.25rem] border-2 border-dashed border-[var(--k)]/40 p-3 sm:p-4">
                                <h4 className="mb-1 inline-flex rounded-xl bg-surface px-1 text-[13px] font-semibold text-[var(--k)]">اگر «{b.label}»</h4>
                                {b.lane.steps.length > 0 && <Link step={b.lane.steps[0]} ctx={ctx} quiet />}
                                <Lane lane={b.lane} ctx={ctx} above={passed} back={lane.steps[i + 1]?.key} />
                            </section>
                        ))}
                    </li>
                );
            })}
            {last && <LaneEnd last={last} lane={lane} ctx={ctx} loop={lane.end.kind === 'join' && [...above, ...lane.steps.map((s) => s.key)].includes(lane.end.to)} back={back} />}
        </ol>
    );
}

/** The link into a step: the «+» that puts a step on it, and the answer it is, when there was a choice. */
function Link({ step, ctx, quiet = false }: { step: FlowStep; ctx: Ctx; quiet?: boolean }) {
    const from = ctx.stages.get(step.via.from);
    const named = !quiet && (from?.outcomes.length ?? 0) > 1;
    return <Connector label={named ? step.via.label : undefined} onPlus={ctx.onInsert && (() => ctx.onInsert!({ from: step.via.from, outcome: step.via.outcome }))} />;
}

function Connector({ label, onPlus }: { label?: string; onPlus?: () => void }) {
    return (
        <div className="flex h-12 items-center gap-3">
            <span className="relative z-10 grid w-14 shrink-0 place-items-center">
                {onPlus && (
                    <button type="button" onClick={onPlus} aria-label={label ? `افزودن مرحله روی «${label}»` : 'افزودن مرحله'} title="افزودن مرحله"
                        className="grid size-7 place-items-center rounded-xl border-[1.5px] border-brand-600 bg-surface text-brand-600 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500">
                        <Plus size={16} />
                    </button>
                )}
            </span>
            {label && <span className="text-[12px] text-muted">{label}</span>}
        </div>
    );
}

/** How a lane ends: the end of the process, back to the path it left, or round again to a step above. */
function LaneEnd({ last, lane, ctx, loop, back }: { last: FlowStep; lane: FlowLane; ctx: Ctx; loop: boolean; back?: string }) {
    const plus = last.next && ctx.onInsert ? () => ctx.onInsert!({ from: last.key, outcome: last.next!.outcome }) : undefined;
    const named = (ctx.stages.get(last.key)?.outcomes.length ?? 0) > 1 ? last.next?.label : undefined;
    const end = lane.end;
    if (end.kind === 'open') return <li className="ms-9 mt-2 text-[12px] text-warn sm:ms-[4.25rem]">این مرحله پاسخی ندارد؛ مسیر اینجا می‌ایستد.</li>;
    const to = end.kind === 'join' ? ctx.stages.get(end.to)?.label ?? end.to : '';
    const [color, icon, text, dashed] = end.kind === 'end'
        ? [END_COLOR, <Flag key="i" size={18} />, 'پایان', false]
        : loop
            ? [LOOP_COLOR, <Repeat key="i" size={18} />, `دوباره از «${to}»`, true]
            : [END_COLOR, <Rejoin key="i" size={18} />, end.to === back ? `برمی‌گردد به «${to}»` : `ادامه در «${to}»`, false];
    return (
        <li>
            <Connector label={named} onPlus={plus} />
            <div className="flex items-center gap-3" style={tone(color)}>
                <span className={`relative z-10 grid size-14 shrink-0 place-items-center rounded-2xl border-[2.5px] bg-surface text-[var(--k)] border-[var(--k)] ${dashed ? 'border-dashed' : ''}`}>{icon}</span>
                {end.kind === 'join'
                    ? <button type="button" className="text-[13px] font-medium text-[var(--k)] underline-offset-4 hover:underline" onClick={() => ctx.onSelect(end.to)}>{text}</button>
                    : <span className="text-[13px] font-medium text-muted">{text}</span>}
            </div>
        </li>
    );
}

/** An answer that does not open a lane, as a note under its step: «اگر «…» ← پایان». */
function ExitNote({ exit, ctx, loop }: { exit: FlowExit; ctx: Ctx; loop: boolean }) {
    const to = exit.to === null ? 'پایان' : `«${ctx.stages.get(exit.to)?.label ?? exit.to}»`;
    return (
        <span style={tone(loop ? LOOP_COLOR : END_COLOR)} className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-line-strong bg-surface px-2 py-0.5 text-[12px]">
            <span className="text-muted">اگر «{exit.label}»</span>
            <span className="text-[var(--k)]">{exit.to === null ? <Flag size={14} /> : loop ? <Repeat size={14} /> : <Rejoin size={14} />}</span>
            {exit.to === null ? to : loop ? `دوباره ${to}` : to}
        </span>
    );
}

/** One step: its icon tile, name, «kind · role», notes; selecting it opens it in the editor. */
function StepRow({ stage, ctx, number, move, notes }: { stage: Stage; ctx: Ctx; number?: number; move?: { up: boolean; down: boolean }; notes?: ReactNode[] }) {
    const { color, Icon } = lookOf(stage.kind);
    const on = ctx.selected === stage.key;
    const bad = ctx.invalid.has(stage.key);
    const kind = STAGE_KIND_LABELS[stage.kind as Kind] ?? stage.kind;
    const role = STAGE_ROLE_LABELS[stage.role as keyof typeof STAGE_ROLE_LABELS] ?? stage.role;
    return (
        <div className="flex items-start gap-3" style={tone(color)}>
            <button type="button" onClick={() => ctx.onSelect(stage.key)} aria-pressed={on} aria-label={`${stage.label}، ${kind}`}
                className={`relative z-10 grid size-14 shrink-0 place-items-center rounded-2xl border-[2.5px] bg-surface text-[var(--k)] border-[var(--k)] transition-shadow focus-visible:outline-2 focus-visible:outline-brand-500 ${on ? 'shadow-[0_0_0_4px_var(--color-brand-100)]' : ''}`}>
                <Icon size={26} />
                {bad && <span className="absolute -top-1.5 -end-1.5 grid size-5 place-items-center rounded-full bg-bad text-white"><AlertTriangle size={12} /></span>}
            </button>
            <div className="min-w-0 flex-1 pt-1.5">
                <div className="flex flex-wrap items-center gap-x-2">
                    <button type="button" onClick={() => ctx.onSelect(stage.key)} className={`text-start text-[15px] font-bold ${on ? 'text-brand-700' : ''}`}>
                        {number !== undefined && `${faNum(number)}. `}{stage.label}
                    </button>
                    {ctx.start === stage.key && <span className="rounded-full bg-brand-50 px-2 text-[11px] text-brand-700">شروع</span>}
                    {on && move && ctx.onMove && (
                        <span className="ms-auto inline-flex gap-1">
                            <button type="button" className="btn-ghost min-h-8 px-2" disabled={!move.up} onClick={() => ctx.onMove!(stage.key, 'up')} aria-label="یک مرحله بالاتر" title="یک مرحله بالاتر"><ArrowUp size={16} /></button>
                            <button type="button" className="btn-ghost min-h-8 px-2" disabled={!move.down} onClick={() => ctx.onMove!(stage.key, 'down')} aria-label="یک مرحله پایین‌تر" title="یک مرحله پایین‌تر"><ArrowDown size={16} /></button>
                        </span>
                    )}
                </div>
                <p className="text-[12.5px] text-faint">{kind} · {role}</p>
                {(stage.prerequisites.length > 0 || (notes?.length ?? 0) > 0) && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {stage.prerequisites.map((p, i) => (
                            <span key={i} className="inline-flex items-center gap-1 rounded-xl border border-line bg-canvas px-2 py-0.5 text-[11.5px] text-muted"><Lock size={13} />{p.mode === 'block' ? 'شرط: ' : 'هشدار: '}{p.label}</span>
                        ))}
                        {notes}
                    </div>
                )}
            </div>
        </div>
    );
}
