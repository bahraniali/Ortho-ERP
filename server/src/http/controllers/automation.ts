/**
 * «قانون‌های پیگیری خودکار»: the clinic's automation rules (decisions/0134). Staff with `processes.manage`
 * list, write, switch and delete them; the runner (domain/automation/runner.ts) does the work.
 */
import type { Request, Response } from 'express';
import { RECIPES, recipeByCode } from '../../domain/automation/recipes.js';
import { aiAvailable, draftRuleFromText } from '../../domain/automation/plainWords.js';
import { listItems } from '../../domain/medical/medical.js';
import { createRule, deleteRule, listRules, ruleStats, ruleVocabulary, setRuleActive, updateRule } from '../../domain/automation/rules.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, boolean, clinicOf } from '../support.js';

/**
 * The rules with how their runs stand, what a new sentence can name (with the clinic's medical
 * history questions, for conditions) and the ready-made rules (decisions/0168).
 */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [rules, stats, vocab, medical, ai] = await Promise.all([listRules(req.user()), ruleStats(clinicId), ruleVocabulary(clinicId), listItems(clinicId), aiAvailable()]);
    await render(req, res, 'Processes/Automation', { rules, stats, vocab: { ...vocab, medical_items: Object.fromEntries(medical.map((i) => [i.code, i.label])) }, recipes: RECIPES, ai });
}

/** Save a new rule, active from now; a known `recipe` code is kept as its origin. 422 on a sentence that cannot run. */
export async function store(req: Request, res: Response) {
    const b = body(req);
    await createRule(req.user(), { name: b.name, definition: b.definition }, recipeByCode(b.recipe)?.code ?? null);
    flash(req, { success: 'قانون ذخیره شد و از همین حالا کار می‌کند.' });
    back(req, res);
}

/**
 * A draft rule from the person's own sentence (decisions/0192), as JSON for the editor; nothing is
 * saved. 422 on field `text` when AI is off or the sentence gives no rule that can run.
 */
export async function draft(req: Request, res: Response) {
    res.json(await draftRuleFromText(req.user(), body(req).text));
}

/** Change a rule's name or sentence. */
export async function update(req: Request, res: Response) {
    await updateRule(req.user(), idParam(req, 'rule'), body(req));
    flash(req, { success: 'قانون به‌روز شد.' });
    back(req, res);
}

/** Switch a rule on (from now) or off (its runs pause). */
export async function toggle(req: Request, res: Response) {
    await setRuleActive(req.user(), idParam(req, 'rule'), boolean(body(req).active));
    back(req, res);
}

/** Delete a rule and its runs; the tasks it made stay. */
export async function destroy(req: Request, res: Response) {
    await deleteRule(req.user(), idParam(req, 'rule'));
    flash(req, { success: 'قانون حذف شد.' });
    back(req, res);
}
