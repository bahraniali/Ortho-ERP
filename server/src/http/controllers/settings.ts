/**
 * The settings pages: the clinic and its branches, messaging and the wallet, staff with their roles and
 * permissions, schedules and the other settings screens. The rules live in the domain; this file parses and renders.
 */
import { libraryUse } from '../../domain/services/links.js';
import type { Request, Response } from 'express';
import { addBlock, addRule, addStaff, clinicProfile, listResources, listRules, listStaff, listTypes, removeBlock, removeRule, RESOURCE_KINDS, RULE_KINDS, saveHours, saveResource, saveType, upcomingBlocks, updateProfile, updateStaff, weeklyHours } from '../../domain/clinic/setup.js';
import { coreDecides } from '../../domain/app/modules.js';
import { clinicBranches } from '../../domain/clinic/branches.js';
import { saveBranches } from '../../domain/clinic/branchSwitch.js';
import { BRANCH_OPTIONS, BRANCHES, type Branch } from '../../domain/services/branches.js';
import { forgetRequestClinic } from '../requestClinic.js';
import { db } from '../../db/index.js';
import { clinicRoles, setRolePermissions, setStaffExceptions, staffExceptions } from '../../domain/identity/permissions.js';
import { PERMISSION_GROUPS, ROLES, STAFF_ROLE_KEYS } from '../../domain/identity/roles.js';
import { grantSupport, MAX_SUPPORT_HOURS, revokeSupport } from '../../domain/clinic/supportAccess.js';
import { readNeeds } from '../../domain/scheduling/needs.js';
import { listDoctorProfiles, saveDoctorProfile, SPECIALTIES } from '../../domain/scheduling/doctorProfiles.js';
import { clinicWallet, connectClinicWallet, CoreApiError, startClinicTopUp } from '../../domain/messaging/core.js';
import { ITEM_KINDS, listItems, saveItem, SEVERITIES } from '../../domain/medical/medical.js';
import { clinicPolicies, setPolicy } from '../../domain/policies/policies.js';
import { isPolicyKey, POLICIES } from '../../domain/policies/registry.js';
import { ValidationError } from '../../lib/errors.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { heldWork } from '../../domain/tasks/handover.js';
import { idParam, param } from '../router.js';
import { body, clinicOf } from '../support.js';

const roleLabels = Object.fromEntries(Object.entries(ROLES).map(([k, v]) => [k, v.label]));

/** «تنظیمات»: the grouped list of settings screens; the client filters it by the person's permissions. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Settings/Index', {});
}

export async function clinic(req: Request, res: Response) {
    const { core_account_id } = await db().selectFrom('clinics').select('core_account_id').where('id', '=', clinicOf(req)).executeTakeFirstOrThrow();
    // Once Ortho Core decides the modules, the local switches are replaced by «امکانات».
    await render(req, res, 'Settings/Clinic', { clinic: await clinicProfile(clinicOf(req)), modulesInCore: coreDecides(core_account_id), branchOptions: BRANCH_OPTIONS, branches: await clinicBranches(db(), clinicOf(req)) });
}

/**
 * PUT /settings/clinic/branches — «بخش‌های درمانی مطب» (decisions/0280). Body: `{ branches }`. Errors: a
 * ValidationError on `branches` while a branch being switched off has running treatments. Side effects: see
 * saveBranches (treatments, visit types, the action catalogue, the starter or ready set; audit).
 */
export async function branchesUpdate(req: Request, res: Response) {
    const change = await saveBranches(req.user(), body(req));
    forgetRequestClinic(req);
    const words = (list: Branch[]) => list.map((b) => `«${BRANCHES[b].label}»`).join('، ');
    const parts = [change.on.length ? `${words(change.on)} روشن شد` : '', change.off.length ? `${words(change.off)} خاموش شد` : ''].filter(Boolean);
    flash(req, { success: parts.length ? `${parts.join(' و ')}.` : 'تغییری نبود.' });
    back(req, res);
}

export async function clinicUpdate(req: Request, res: Response) {
    await updateProfile(req.user(), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** GET /settings/messaging — the clinic's wallet in Ortho Core: balance, prices and the link to top it up. */
export async function messaging(req: Request, res: Response) {
    await render(req, res, 'Settings/Messaging', { wallet: await clinicWallet(clinicOf(req)) });
}

/**
 * POST /settings/messaging/connect — open the clinic's billing account in Core, owned by the
 * signed-in person's Ortho account. Core's refusal is shown as a field error, not a crash.
 */
export async function messagingConnect(req: Request, res: Response) {
    try {
        await connectClinicWallet(req.user());
    } catch (e) {
        if (!(e instanceof CoreApiError)) throw e;
        throw new ValidationError({ core: e.status === 403 ? 'ارتو هنوز اجازهٔ ارسال پیام را به کلینیک نداده است.' : `Ortho Core: ${e.message}` });
    }
    flash(req, { success: 'کیف پول مطب در ارتو وصل شد.' });
    back(req, res);
}

/**
 * POST /settings/wallet/topup — body { amount } in rials. Sends the browser to ZarinPal through
 * Core; Core brings it back to `settings.wallet.return`. Throws ValidationError 'amount'.
 */
export async function walletTopUp(req: Request, res: Response) {
    const url = await startClinicTopUp(req.user(), body(req).amount);
    // Leave the app for the gateway: Inertia follows a 409 with X-Inertia-Location as a full visit.
    if (req.get('X-Inertia')) return void res.status(409).set('X-Inertia-Location', url).end();
    res.redirect(303, url);
}

/**
 * GET /settings/wallet/return — Core sends the payer back with `?topup=paid|failed`. Only a
 * message: the balance on the next page is read from Core, never from this address.
 */
export async function walletReturn(req: Request, res: Response) {
    flash(req, req.query.topup === 'paid' ? { success: 'کیف پول مطب شارژ شد.' } : { error: 'پرداخت انجام نشد. اگر مبلغی کم شده، تا ۷۲ ساعت به حسابتان برمی‌گردد.' });
    redirect(req, res, route('settings.messaging'));
}

/** «همکاران مطب»: the people, each starter role as this clinic has it, and each person's exceptions (decisions/0045). */
export async function staff(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [people, roles, exceptions] = await Promise.all([listStaff(clinicId), clinicRoles(clinicId), staffExceptions(clinicId)]);
    await render(req, res, 'Settings/Staff', {
        staff: people.map((m) => ({ ...m, exceptions: exceptions.get(m.id) ?? { granted: [], revoked: [] } })),
        roles: roleLabels,
        // The staff form's roles: every one but the temporary support, given only by grantSupport (decisions/0123).
        assignable: STAFF_ROLE_KEYS,
        maxSupportHours: MAX_SUPPORT_HOURS,
        roleAccess: roles,
        permissionGroups: PERMISSION_GROUPS,
        me: req.user().clinic!.staffId,
    });
}

/** Saves one role's permissions for this clinic, or `reset: true` for the starter list. Errors and audit: setRolePermissions. */
export async function rolePermissionsUpdate(req: Request, res: Response) {
    const b = body(req);
    await setRolePermissions(req.user(), param(req, 'role'), b.reset ? null : Array.isArray(b.permissions) ? b.permissions : []);
    flash(req, { success: 'دسترسی‌های نقش ذخیره شد.' });
    back(req, res);
}

/** Saves one person's exceptions to their role. Errors and audit: setStaffExceptions. */
export async function staffPermissionsUpdate(req: Request, res: Response) {
    const b = body(req);
    await setStaffExceptions(req.user(), idParam(req, 'staff'), { granted: Array.isArray(b.granted) ? b.granted : [], revoked: Array.isArray(b.revoked) ? b.revoked : [] });
    flash(req, { success: 'دسترسی‌های این نفر ذخیره شد.' });
    back(req, res);
}

export async function staffStore(req: Request, res: Response) {
    const { notice } = await addStaff(req.user(), body(req));
    flash(req, { success: 'به همکاران مطب اضافه شد. با همین شماره موبایل وارد می‌شود.', error: notice });
    back(req, res);
}

/**
 * PUT /settings/staff/:staff: change a colleague. Switched off while still holding work, whoever may hand work over
 * (`tasks.oversee`) is taken straight to «انتقال همهٔ کارها» for them (decisions/0324, owner's go 2026-11-13), so a
 * colleague who leaves never leaves tasks and enquiries nobody sees.
 */
export async function staffUpdate(req: Request, res: Response) {
    const id = idParam(req, 'staff');
    const { notice } = await updateStaff(req.user(), id, body(req));
    const held = body(req).is_active === false && req.user().can('tasks.oversee') ? await heldWork(clinicOf(req), id) : null;
    if (held && held.tasks + held.leads + held.series > 0) {
        flash(req, { success: 'غیرفعال شد. کارهای این همکار را به همکاران دیگر یا به همهٔ نقش بسپارید.', error: notice });
        return redirect(req, res, `${route('tasks.team', { line: `s:${id}` })}&move=1`);
    }
    flash(req, { success: 'ذخیره شد.', error: notice });
    back(req, res);
}

export async function schedule(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [people, resources, hours, blocks] = await Promise.all([listStaff(clinicId), listResources(clinicId), weeklyHours(clinicId), upcomingBlocks(clinicId)]);
    await render(req, res, 'Settings/Schedule', { clinicians: people.filter((p) => p.is_clinician && p.is_active), resources, hours, blocks, resource_kinds: RESOURCE_KINDS });
}

/** «پزشکان» (decisions/0195, 0220): the doctors with specialty and visit types; each one's hours, leave and brands are on their profile. */
export async function doctors(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [list, types] = await Promise.all([listDoctorProfiles(clinicId), listTypes(clinicId)]);
    // Hours, leave and default brands moved to each doctor's profile, tab «تنظیمات» (decisions/0220).
    await render(req, res, 'Settings/Doctors', {
        doctors: list,
        types: types.filter((t) => t.is_active && t.needs_clinician).map((t) => ({ id: t.id, name: t.name })),
        specialties: SPECIALTIES,
    });
}

/** Save one doctor's profile from «پزشکان». */
export async function doctorUpdate(req: Request, res: Response) {
    await saveDoctorProfile(req.user(), idParam(req, 'staff'), body(req));
    flash(req, { success: 'پروفایل پزشک ذخیره شد.' });
    back(req, res);
}

export async function resourceStore(req: Request, res: Response) {
    await saveResource(req.user(), null, body(req));
    back(req, res);
}

export async function resourceUpdate(req: Request, res: Response) {
    await saveResource(req.user(), idParam(req, 'resource'), body(req));
    back(req, res);
}

export async function hoursUpdate(req: Request, res: Response) {
    await saveHours(req.user(), body(req));
    flash(req, { success: 'ساعت‌های کاری ذخیره شد.' });
    back(req, res);
}

export async function blockStore(req: Request, res: Response) {
    await addBlock(req.user(), body(req));
    flash(req, { success: 'تعطیلی ثبت شد.' });
    back(req, res);
}

export async function blockDestroy(req: Request, res: Response) {
    await removeBlock(req.user(), idParam(req, 'block'));
    back(req, res);
}

export async function types(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [list, rules, people] = await Promise.all([listTypes(clinicId), listRules(clinicId), listStaff(clinicId)]);
    await render(req, res, 'Settings/AppointmentTypes', {
        types: list.map((t) => ({ ...t, needs: readNeeds(t.needs) })),
        rules,
        rule_kinds: RULE_KINDS,
        resource_kinds: RESOURCE_KINDS,
        // For the needs editor (decisions/0054): the roles a need may name, besides the resource kinds.
        roles: Object.fromEntries(STAFF_ROLE_KEYS.map((r) => [r, ROLES[r].label])),
        clinicians: people.filter((p) => p.is_clinician),
        owners: await db().selectFrom('services').select(['id', 'name']).where('clinic_id', '=', clinicId).orderBy('name').execute(),
        // «استفاده در» (decisions/0211): the treatments that also offer each general type.
        used_in: (await libraryUse(clinicId)).types,
    });
}

export async function typeStore(req: Request, res: Response) {
    await saveType(req.user(), null, body(req));
    flash(req, { success: 'نوع نوبت ساخته شد.' });
    back(req, res);
}

export async function typeUpdate(req: Request, res: Response) {
    await saveType(req.user(), idParam(req, 'type'), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

export async function ruleStore(req: Request, res: Response) {
    await addRule(req.user(), body(req));
    back(req, res);
}

export async function ruleDestroy(req: Request, res: Response) {
    await removeRule(req.user(), idParam(req, 'rule'));
    back(req, res);
}

export async function policies(req: Request, res: Response) {
    // The notification limits are edited on «تنظیمات ← اعلان‌ها» beside the rules they limit (decisions/0103).
    // A rule of a branch the practice does not work in is not listed (decisions/0280).
    const branches = await clinicBranches(db(), clinicOf(req));
    const registry = Object.fromEntries(Object.entries(POLICIES).filter(([k, p]) => k !== 'notifications.limits' && (!('branch' in p) || branches.includes(p.branch))).map(([k, p]) => [k, { label: p.label, hint: p.hint, scopes: p.scopes, unit: 'unit' in p ? p.unit : null, options: 'options' in p ? p.options : null, labels: 'labels' in p ? p.labels : null, default: p.default }]));
    await render(req, res, 'Settings/Policies', { values: await clinicPolicies(clinicOf(req)), registry, roles: roleLabels });
}

export async function policyUpdate(req: Request, res: Response) {
    const b = body(req);
    if (!isPolicyKey(b.key)) throw ValidationError.of('key', 'سیاست ناشناخته است.');
    await setPolicy(clinicOf(req), 'clinic', 0, b.key, b.value, req.user().id);
    flash(req, { success: `«${POLICIES[b.key].label}» ذخیره شد و برای رزروهای بعدی ثبت می‌شود.` });
    back(req, res);
}

export async function medical(req: Request, res: Response) {
    await render(req, res, 'Settings/Medical', { items: await listItems(clinicOf(req)), kinds: ITEM_KINDS, severities: SEVERITIES });
}

export async function medicalStore(req: Request, res: Response) {
    await saveItem(req.user(), null, body(req));
    flash(req, { success: 'پرسش اضافه شد.' });
    back(req, res);
}

export async function medicalUpdate(req: Request, res: Response) {
    await saveItem(req.user(), idParam(req, 'item'), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** POST /settings/staff/support — give (or renew) temporary support access. Owners only; audited. */
export async function supportGrant(req: Request, res: Response) {
    await grantSupport(req.user(), body(req));
    flash(req, { success: 'دسترسی موقت پشتیبانی داده شد؛ در پایان زمانش خودبه‌خود بسته می‌شود.' });
    back(req, res);
}

/** POST /settings/staff/:staff/support/revoke — end a support access now. Owners only; audited. */
export async function supportRevoke(req: Request, res: Response) {
    await revokeSupport(req.user(), idParam(req, 'staff'));
    flash(req, { success: 'دسترسی پشتیبانی بسته شد.' });
    back(req, res);
}
