/**
 * «اگر مسیر از فهرست ساخته شود» (decisions/0318, owner 2026-11-12: «بیلدر از UI خارج و موتور BPMS زیرش بماند»): the
 * report shown beside a hand-made path («مسیر سفارشی») of what turning it back into the session list would drop. The
 * owner reads it before ticking «با انتشار بعدی، مسیر دوباره از مرحله‌ها ساخته شود»; nothing converts on its own.
 *
 * Rules: the list a path reads as (`readStages`) is regenerated (`generatePath`) and each stage is compared with its
 * own stage there; what the regenerated one lacks is a loss, named in the owner's words. The prerequisites conditions
 * make are not losses (the conditions make them again, decisions/0297), nor are the positions of the old editor.
 * Never: read or write the database, or change the path; running treatments stay on their version either way.
 */
import { ACTION_TYPES, type Action, type Graph, type Stage } from '../bpms/graph.js';
import { STAGE_KIND_LABELS } from '../../../../shared/processWords.js';
import { isConditionPrerequisite } from './conditions.js';
import { generatePath, readStages } from './sessionShape.js';

/** One stage of a hand-made path and what it would lose: `dropped` when the list has no step for it at all. */
export interface StageLoss { stage: string; dropped: boolean; lost: string[] }

const actionWord = (a: Action) => `«${ACTION_TYPES[a.type]}»${'title' in a ? `: ${a.title}` : ''}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What regenerating `graph` from its session list would drop, by stage in walking order (unreachable stages last);
 * stages that lose nothing are left out, so an empty list means the conversion is lossless. Pure.
 */
export function pathLosses(graph: Graph): StageLoss[] {
    const read = readStages(graph);
    const rows = read.flatMap((r) => (r.row ? [r.row, ...r.beside] : []));
    const regenerated = new Map((rows.length ? generatePath(rows).stages : []).map((s) => [s.key, s]));
    return read
        .map(({ stage, row }) => {
            const own = row ? regenerated.get(row.visit) : undefined;
            return own
                ? { stage: stage.label, dropped: false, lost: stageLosses(stage, own) }
                : { stage: stage.label, dropped: true, lost: [`مرحلهٔ «${STAGE_KIND_LABELS[stage.kind] ?? stage.kind}» در فهرست جایی ندارد`] };
        })
        .filter((l) => l.lost.length);
}

/** What `own` (the regenerated stage) lacks of `stage`: hand gates, actions, outcomes and other settings. Pure. */
function stageLosses(stage: Stage, own: Stage): string[] {
    const lost = stage.prerequisites.filter((p) => !isConditionPrerequisite(p)).map((p) => `پیش‌نیاز دستی «${p.label}»`);
    lost.push(...stage.on_enter.map((a) => `کار خودکار هنگام ورود ${actionWord(a)}`));
    for (const o of stage.outcomes) {
        const kept = own.outcomes.find((x) => x.key === o.key && x.next !== null === (o.next !== null));
        if (!kept) {
            lost.push(`گزینهٔ پایان «${o.label}»`);
            continue;
        }
        if (o.when && !same(o.when, kept.when)) lost.push(`شرط گزینهٔ «${o.label}»`);
        lost.push(...o.actions.filter((a) => !kept.actions.some((k) => same(k, a))).map((a) => `کار خودکار ${actionWord(a)} با «${o.label}»`));
    }
    if (stage.role !== own.role && stage.role !== 'any') lost.push('مسئول مرحله');
    if (stage.sla_hours) lost.push('مهلت هشدار مرحله');
    if (stage.interval_from) lost.push('شمارش فاصله از مرحلهٔ دیگر');
    return lost;
}
