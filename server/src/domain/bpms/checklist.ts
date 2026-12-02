/**
 * The ticks of an open stage's checklist (decisions/0295): the stage card showed tick boxes that lived only in the
 * page's memory and were gone on the next load. Each tick is kept with its stage instance, in `stage_instances.data`
 * (`{ checklist: [line indexes] }`), so everyone who opens the record sees the same ticks.
 *
 * Rules it guarantees: only an open stage of this clinic is ticked; a line index must be one of the stage's lines;
 * ticks never decide anything (the stage's outcomes and prerequisites stay the only gates).
 * Never: change a closed stage's ticks, or read another clinic's stage.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import type { AuthUser } from '../identity/users.js';
import { tickedLines, versionGraph } from './engine.js';
import { stageByKey } from './graph.js';

const tickSchema = z.object({ line: z.coerce.number().int().min(0), done: z.boolean() });

/**
 * Tick or untick one line of an open stage's checklist. Inputs: the stage instance id and `{ line, done }`.
 * Throws HttpError 404 (another clinic's stage), ValidationError on `line` (a closed stage, or no such line).
 * Side effects: the stage instance's `data`; no audit, since a tick is a working note and decides nothing.
 */
export async function tickChecklist(user: AuthUser, stageInstanceId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const { line, done } = parse(tickSchema, input);
    const si = await db()
        .selectFrom('stage_instances as s')
        .innerJoin('process_instances as p', 'p.id', 's.instance_id')
        .select(['s.id', 's.status', 's.stage_key', 's.data', 'p.process_version_id'])
        .where('s.id', '=', stageInstanceId)
        .where('s.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!si) throw new HttpError(404);
    if (si.status !== 'active') throw ValidationError.of('line', 'این مرحله بسته شده است.');
    const lines = stageByKey(await versionGraph(si.process_version_id), si.stage_key)?.checklist ?? [];
    if (line >= lines.length) throw ValidationError.of('line', 'این مورد در فهرست این مرحله نیست.');
    const ticked = new Set(tickedLines(si.data));
    if (done) ticked.add(line);
    else ticked.delete(line);
    const data = { ...readJson<Record<string, unknown>>(si.data, {}), checklist: [...ticked].sort((a, b) => a - b) };
    await db().updateTable('stage_instances').set({ data: toJson(data) }).where('id', '=', si.id).execute();
}
