/**
 * «یادآورها و کارهای خودکار» (decisions/0300): every reminder and automatic task of the clinic on one settings
 * page, «شرط‌های پیش‌فرض درمان» (decisions/0297), the conditions every treatment inherits, and «سلامت داده», the
 * manager's list of records that disagree. Parses and answers only; the rules live in domain/reminders/registry.ts,
 * domain/services/treatmentConditions.ts and domain/system/dataHealth.ts.
 */
import type { Request, Response } from 'express';
import { reminderRows, saveReminder } from '../../domain/reminders/registry.js';
import { dataHealth } from '../../domain/system/dataHealth.js';
import { CONDITION_KIND_KEYS, CONDITION_KINDS, SCOPES } from '../../domain/services/conditions.js';
import { clinicConditionDefaults, saveConditionDefaults } from '../../domain/services/treatmentConditions.js';
import { BASE_KIND_LABELS } from '../../domain/patients/documentCatalogue.js';
import { ROLES, STAFF_ROLE_KEYS } from '../../domain/identity/roles.js';
import { back, flash, render } from '../inertia.js';
import { body, clinicOf } from '../support.js';

/** GET /settings/reminders: every row this person may change, with the roles to pick from. Reads only. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Settings/Reminders', { rows: await reminderRows(req.user()), roles: Object.fromEntries(STAFF_ROLE_KEYS.map((k) => [k, ROLES[k].label])) });
}

/** PUT /settings/reminders: one row's switch and role, saved through its own place (each audited there). */
export async function update(req: Request, res: Response) {
    await saveReminder(req.user(), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** GET /data-health: the manager's «سلامت داده», computed now. Reads only. */
export async function health(req: Request, res: Response) {
    await render(req, res, 'Tasks/DataHealth', { findings: await dataHealth(clinicOf(req)) });
}

/** GET /settings/treatment-conditions: the clinic's default conditions with every kind and document kind to pick. Reads only. */
export async function conditions(req: Request, res: Response) {
    await render(req, res, 'Settings/TreatmentConditions', {
        items: await clinicConditionDefaults(clinicOf(req)),
        kinds: Object.fromEntries(CONDITION_KIND_KEYS.map((k) => [k, { label: CONDITION_KINDS[k].label, hint: CONDITION_KINDS[k].hint }])),
        documents: BASE_KIND_LABELS,
        scopes: SCOPES,
    });
}

/**
 * PUT /settings/treatment-conditions: save the defaults; every treatment whose path follows its sessions gets them
 * as a new path version (running treatments keep theirs). Audited `treatment_conditions.updated`.
 */
export async function conditionsUpdate(req: Request, res: Response) {
    const paths = await saveConditionDefaults(req.user(), body(req));
    flash(req, { success: paths ? `ذخیره شد؛ مسیر ${paths.toLocaleString('fa-IR')} درمان به‌روز شد.` : 'ذخیره شد.' });
    back(req, res);
}
