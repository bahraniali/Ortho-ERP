/**
 * «قانون با زبان خودتان» (phase 7.4, decisions/0192): a staff member writes a rule as an ordinary
 * Persian sentence and an AI model turns it into a draft of the same rule sentence the editor on
 * «قانون‌های پیگیری خودکار» builds by hand. The draft is only shown; it is saved by the person, through the
 * normal `automation.store`, after they read it in the editor (owner's go 2026-11-01: «بله، با هوش مصنوعی»).
 *
 * Rules:
 * - only the sentence and the clinic's vocabulary (triggers, roles, document kinds, processes, stages,
 *   appointment types, medical-history questions) leave the server: never a patient's record;
 * - a sentence with a long run of digits (a mobile or a national code) is refused before sending, so a
 *   patient's identity cannot leave by accident;
 * - the model's answer is checked with the same `definitionSchema` the runner trusts, so a draft that
 *   could not run is never handed to the editor;
 * - every draft is audited `automation.drafted`, without the sentence (it may still name someone).
 * - the model is reached through Ortho Core (`/api/v1/ai`, decisions/0193, owner's ask 2026-11-01):
 *   the AI key lives in Core only, the owners choose the service and model of the use `rule_draft`
 *   in Core's «هوش مصنوعی», and Core's «اجازهٔ هوش مصنوعی» switch decides whether the box shows.
 * Never: save a rule here, run anything the model returns, or log the sentence.
 */
import { z } from 'zod';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import { coreConnected } from '../identity/coreSignIn.js';
import { callCore, CoreApiError } from '../messaging/core.js';
import { FACT_PATTERNS } from '../bpms/graph.js';
import { listItems } from '../medical/medical.js';
import type { AuthUser } from '../identity/users.js';
import { definitionSchema, ruleVocabulary, type RuleDefinition } from './rules.js';

/** A draft for the editor: a suggested name and a sentence that validates. */
export interface RuleDraft {
    name: string;
    definition: RuleDefinition;
}

/** A rule is one sentence; 600 characters is several and still cheap to send. */
const MAX_TEXT = 600;
/** Seven digits in a row look like a phone or national code (Persian or Latin digits). */
const IDENTIFIER = /[0-9۰-۹٠-٩]{7,}/;

/**
 * The model's answer, deliberately loose: the rule travels as JSON text and is checked here with the
 * runner's own schema, because the rule language (recursive conditions, refinements) is richer than a
 * structured-output schema can say.
 */
const answerSchema = z.object({
    understood: z.boolean(),
    name: z.string(),
    definition_json: z.string(),
    question: z.string(),
});
type Answer = z.infer<typeof answerSchema>;

/** The same shape as JSON Schema, for Core's structured output (it accepts no Zod). */
const ANSWER_JSON_SCHEMA = {
    type: 'object',
    properties: { understood: { type: 'boolean' }, name: { type: 'string' }, definition_json: { type: 'string' }, question: { type: 'string' } },
    required: ['understood', 'name', 'definition_json', 'question'],
    additionalProperties: false,
};

/** This feature's name in Core's «هوش مصنوعی», where the owners choose its service and model (Core decisions/0035). */
const AI_USE = 'rule_draft';
/** Core's AI may think for a while on the vocabulary; it gives up at 90 s itself. */
const DRAFT_TIMEOUT_MS = 100_000;
/** Whether AI is on, asked of Core at most every 5 minutes so the page never waits on it. */
const STATUS_TTL_MS = 5 * 60_000;
/** A page render asks Core for the status; it must not hold the page when Core is slow. */
const STATUS_TIMEOUT_MS = 3_000;
let status: { available: boolean; at: number } | null = null;

/**
 * Whether the box «با زبان خودتان بنویسید» shows: Core connected, Core has an AI key and this
 * clinic's client has «اجازهٔ هوش مصنوعی» (GET /api/v1/ai). Remembered for 5 minutes; false when
 * Core does not answer. Never throws.
 */
export async function aiAvailable(): Promise<boolean> {
    if (!coreConnected()) return false;
    if (status && Date.now() - status.at < STATUS_TTL_MS) return status.available;
    let available = false;
    try {
        available = (await callCore<{ available?: boolean }>('GET', `/ai?use=${AI_USE}&kind=text`, undefined, STATUS_TIMEOUT_MS)).available === true;
    } catch {
        available = false;
    }
    status = { available, at: Date.now() };
    return available;
}

/** Tests and a changed Core switch: ask Core again on the next page. */
export function forgetAiStatus(): void {
    status = null;
}

/**
 * Turn `text` into a draft rule for the person's clinic. Throws ValidationError on field `text` when
 * AI is not configured, the text is empty, too long or carries an identifier, the model did not
 * understand it (its question is the message), or its answer does not validate. Side effects: one
 * call to Ortho Core's AI (`/api/v1/ai/messages`); audit `automation.drafted`.
 */
export async function draftRuleFromText(user: AuthUser, text: unknown): Promise<RuleDraft> {
    const sentence = await checkedText(text);
    const clinicId = user.clinic!.clinicId;
    const [vocab, medical] = await Promise.all([ruleVocabulary(clinicId), listItems(clinicId, undefined, true)]);
    const answer = await askModel(systemPrompt({ ...vocab, medical_items: Object.fromEntries(medical.map((i) => [i.code, i.label])) }), sentence);
    if (!answer.understood) throw ValidationError.of('text', answer.question.trim() || 'منظور این جمله را نفهمیدم؛ آن را ساده‌تر بنویسید.');
    const definition = checkedDefinition(answer.definition_json);
    await audit('automation.drafted', null, { trigger: definition.trigger.kind });
    return { name: answer.name.trim().slice(0, 120) || 'قانون تازه', definition };
}

async function checkedText(text: unknown): Promise<string> {
    if (!(await aiAvailable())) throw ValidationError.of('text', 'نوشتن قانون با هوش مصنوعی روی این سرور روشن نشده است. قانون را با فرم بسازید.');
    const s = typeof text === 'string' ? text.trim() : '';
    if (s.length < 10) throw ValidationError.of('text', 'قانون را در یک جملهٔ کامل بنویسید.');
    if (s.length > MAX_TEXT) throw ValidationError.of('text', `جمله حداکثر ${MAX_TEXT.toLocaleString('fa-IR')} حرف باشد.`);
    if (IDENTIFIER.test(s)) throw ValidationError.of('text', 'شماره موبایل یا کد ملی ننویسید؛ قانون برای همهٔ بیماران است، نه یک نفر.');
    return s;
}

function checkedDefinition(json: string): RuleDefinition {
    const r = definitionSchema.safeParse(parseJson(json));
    if (!r.success) throw ValidationError.of('text', 'از این جمله قانون قابل انجام درنیامد. آن را ساده‌تر بنویسید یا با فرم بسازید.');
    return r.data;
}

/**
 * Ask Core's AI (POST /api/v1/ai/messages) for the answer's JSON and check its shape. Throws
 * ValidationError on field `text` when the model refused, the answer is not of the shape, or Core or
 * the AI did not answer (only the error's code is logged: the request carries the sentence).
 */
async function askModel(system: string, sentence: string): Promise<Answer> {
    let reply: { text?: string; stop_reason?: string };
    try {
        reply = await callCore('POST', '/ai/messages', { use: AI_USE, system, messages: [{ role: 'user', content: sentence }], max_tokens: 4000, json_schema: ANSWER_JSON_SCHEMA }, DRAFT_TIMEOUT_MS);
    } catch (e) {
        logger.warn({ code: e instanceof CoreApiError ? e.code : (e as Error)?.name }, 'AI rule draft failed');
        // Core switched AI off meanwhile: ask again on the next page, so the box goes away.
        if (e instanceof CoreApiError && (e.status === 403 || e.status === 503)) forgetAiStatus();
        throw ValidationError.of('text', 'اتصال به هوش مصنوعی نشد. کمی بعد دوباره امتحان کنید یا قانون را با فرم بسازید.');
    }
    const parsed = reply.stop_reason === 'refusal' ? null : answerSchema.safeParse(parseJson(reply.text ?? ''));
    if (!parsed?.success) throw ValidationError.of('text', 'هوش مصنوعی برای این جمله پیش‌نویسی نداد. آن را با فرم بسازید.');
    return parsed.data;
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

type Vocabulary = Awaited<ReturnType<typeof ruleVocabulary>> & { medical_items: Record<string, string> };

/** The rule language and the clinic's own words, so the model can only name what exists. */
function systemPrompt(v: Vocabulary): string {
    const list = (o: Record<string, string>) => Object.entries(o).map(([k, l]) => `${k} = ${l}`).join('; ');
    const processes = v.processes.map((p) => `${p.code} (${p.name}): stages ${p.stages.map((s) => `${s.key} = ${s.label}`).join(', ')}`).join('\n');
    return [
        'You turn an orthodontic clinic staff member\'s Persian sentence into one automation rule. The rule reads «وقتی [trigger] ← اگر [condition] ← آن‌وقت [task for a role]», with an optional follow-up loop.',
        'Answer with understood=false and a short Persian question in `question` when the sentence is not a rule, or needs a word that is not in the lists below. Otherwise understood=true, a short Persian `name`, `question` empty, and `definition_json` a JSON object of this shape:',
        '{"trigger": T, "wait_days": 0-90, "when"?: C, "actions": [A, ...1-5], "follow_up"?: {"until": C, "every_days": 1-90, "max_times": 1-10, "finally": [A, ...0-3]}}',
        'T is one of: {"kind":"appointment_upcoming","days_before":0-14,"appointment_types":[codes]} | {"kind":"stage_entered","process":code,"stage":key} | {"kind":"document_added","document":kind} | {"kind":"installment_overdue","days":0-90} | {"kind":"turns_18"} | {"kind":"lead_created"} | {"kind":"lead_consulted"} | {"kind":"lead_returned"} | {"kind":"lead_lost","reasons":[reason codes]} | {"kind":"lead_stuck","days":1-90}.',
        'A is {"type":"create_task","title":"Persian, max 120 chars","role":role,"due_days":0-90}.',
        'C is exactly one of {"all":[C]}, {"any":[C]}, {"not":C} or {"fact":F,"op":"eq|neq|gte|lte|exists|in","value":...}. F is one of these patterns:',
        FACT_PATTERNS.map((f) => `${f.pattern.source} (${f.label}, ${f.type})`).join('\n'),
        '«اگر تا N روز … نشد» means wait_days N with a `when` that is the negation; «هر N روز تا …» is a follow_up. Use only the codes below, never invent one.',
        `Triggers: ${list(v.triggers)}`,
        `Withdrawal reasons (for lead_lost): ${list(v.lost_reasons)}`,
        `Roles: ${list(v.roles)}`,
        `Document kinds (for document:<kind> and document_added): ${list(v.document_kinds)}`,
        `Medical history questions (for medical:<code>): ${list(v.medical_items)}`,
        `Appointment types: ${v.appointment_types.map((a) => `${a.code} = ${a.name}`).join('; ') || 'none'}`,
        `Processes:\n${processes || 'none'}`,
    ].join('\n\n');
}
