import { addGeneralSet } from '../../domain/services/generalSet.js';
import { BASE_CONDITIONS, clinicClauses, MERGE_FIELDS } from '../../domain/patients/contractClauses.js';
import { currentText } from '../../domain/patients/documentTexts.js';
import { clinicLayers, pickLayer, saveLayer } from '../../domain/services/contractLayers.js';
import { layerFrom } from '../../domain/services/layers.js';
import { listItems } from '../../domain/medical/medical.js';
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { planServices } from '../../domain/treatments/plans.js';
import { readJson } from '../../db/json.js';
import { SPECIALTIES } from '../../domain/scheduling/doctorProfiles.js';
import { actionSources, clinicActions } from '../../domain/services/ownActions.js';
import { ACTION_FIELD_TYPES } from '../../domain/clinical/catalogue.js';
import { listItems as listInventory } from '../../domain/inventory/items.js';
import { saveDefaultBrand, targetKinds } from '../../domain/inventory/brands.js';
import { QTY_MODES } from '../../domain/inventory/usage.js';
import { clinicKinds } from '../../domain/inventory/kinds.js';
import { treatmentUsageRules } from '../../domain/inventory/treatmentRules.js';
import { migrateInstance } from '../../domain/bpms/engine.js';
import { ACTION_TYPES, DOCUMENT_KINDS, FACT_PATTERNS, graphSchema, OVERRIDE_KINDS, STAGE_KINDS, STAGE_ROLES } from '../../domain/bpms/graph.js';
import { publishImpact, trialRun } from '../../domain/bpms/trial.js';
import { createProcess, discardDraft, listProcesses, processDetail, publishDraft, saveDraft, simulate, updateProcessMeta } from '../../domain/bpms/store.js';
import { BRANCH_OPTIONS } from '../../domain/services/branches.js';
import { listTypes, RESOURCE_KINDS } from '../../domain/clinic/setup.js';
import { ROLES, STAFF_ROLE_KEYS } from '../../domain/identity/roles.js';
import { readNeeds } from '../../domain/scheduling/needs.js';
import { activeDoctors, categoryDoctors, setCategoryDoctor, setTreatmentDoctor, setTreatmentDoctorsBulk, treatmentDoctors } from '../../domain/services/treatmentDoctors.js';
import { categoryTree, createCategory, defaultProcessFrom, MAX_CATEGORY_DEPTH, removeCategory, setCategoryProcess, updateCategory } from '../../domain/services/categories.js';
import { FIELD_TYPES, definitionSchema, installmentPlan } from '../../domain/services/definition.js';
import { clinicLabs } from '../../domain/labwork/labs.js';
import { libraryUse, templateChoices } from '../../domain/services/links.js';
import { treatmentPath } from '../../domain/services/treatmentPath.js';
import { companionChoices, copyPathFrom, pathTypes } from '../../domain/services/ownPath.js';
import { treatmentAdviceOf } from '../../domain/services/treatmentAdvice.js';
import { listPrice } from '../../domain/services/pricing.js';
import { categoryCovers, treatmentCover } from '../../domain/payments/coverage.js';
import { clinicInsurers } from '../../domain/payments/insurance.js';
import { removeTariff, saveTariff, serviceTariffs } from '../../domain/payments/levelTariffs.js';
import { copyDefinitionFrom, createService, listServices, publishService, saveServiceDraft, serviceDetail, startingTreatment, updateServiceMeta } from '../../domain/services/store.js';
import { treatmentReadiness } from '../../domain/services/readiness.js';
import { starterGraphFor } from '../../domain/system/starter.js';
import { parse, z } from '../../lib/validate.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';
import { consultationOf, consultKinds } from '../../domain/crm/consultation.js';

/** Services and processes: the clinic's own catalogue and workflows, both versioned. */

const codes = async (clinicId: number) => ({
    appointment_types: await db().selectFrom('appointment_types').select(['code', 'name']).where('clinic_id', '=', clinicId).orderBy('sort').execute(),
    processes: await db().selectFrom('process_definitions').select(['id', 'code', 'name', 'current_version_id']).where('clinic_id', '=', clinicId).orderBy('name').execute(),
});

/** What a price item may point to (decisions/0131): the clinic's active stock items and offered clinical actions. */
const priceRefs = async (clinicId: number) => ({
    stock_items: (await listInventory(clinicId)).map((i) => ({ id: i.id, name: i.name, usage_unit: i.usage_unit })),
    actions: (await clinicActions(db(), clinicId)).filter((a) => a.enabled).map((a) => ({ code: a.code, label: a.label })),
});

// ---- Services ----

/**
 * What the contract and consent popups need (decisions/0230): the clinic's layers, the library's switched-on
 * clauses with their text for the preview, the merge fields' and conditions' words, the clinic's general
 * wording, and for each treatment and category the layer that prints for it now (as a `LayerFrom`, so the
 * page names it with the shared layer words).
 */
async function contractProps(req: Request, categories: Awaited<ReturnType<typeof categoryTree>>, services: Array<{ id: number; category_id: number | null }>) {
    const clinicId = clinicOf(req);
    const layers = await clinicLayers(clinicId);
    const now = (service: { id: number; category_id: number | null }) => ({ contract: layerFrom(pickLayer(layers, 'contract', service, categories).source), consent: layerFrom(pickLayer(layers, 'consent', service, categories).source) });
    return {
        layers,
        clauses: (await clinicClauses(clinicId)).filter((c) => c.is_active).map((c) => ({ code: c.code, kind: c.kind, title: c.title, body: c.body, condition: c.condition })),
        fields: MERGE_FIELDS,
        conditions: BASE_CONDITIONS,
        texts: { contract: (await currentText(clinicId, 'contract')).body, consent: (await currentText(clinicId, 'consent')).body },
        can_edit_texts: req.user().can('settings.manage'),
        // A category's «now» is what a treatment placed directly in it would print (no treatment layer: id 0).
        now: { service: Object.fromEntries(services.map((s) => [s.id, now(s)])), category: Object.fromEntries(categories.map((c) => [c.id, now({ id: 0, category_id: c.id })])) },
    };
}

/**
 * PUT /services/categories/:category/contract/:kind and /services/:service/contract/:kind: switch a
 * category's or a treatment's own contract or consent on or off and set its clauses (decisions/0230). 404 for
 * another clinic's place or an unknown kind, 422 on `clauses`. Audited `contract_layer.saved`.
 */
export async function categoryContractSave(req: Request, res: Response) {
    await saveContractLayer(req, res, 'category', idParam(req, 'category'));
}

/** See categoryContractSave. */
export async function serviceContractSave(req: Request, res: Response) {
    await saveContractLayer(req, res, 'service', idParam(req, 'service'));
}

async function saveContractLayer(req: Request, res: Response, scope: 'category' | 'service', id: number) {
    await saveLayer(req.user(), scope, id, String(req.params.kind), body(req));
    flash(req, { success: 'ذخیره شد؛ از سند بعدی به کار می‌رود.' });
    back(req, res);
}

/** GET /services: «درمان‌ها», the treatment tree (decisions/0207): categories, and each treatment under its place. */
export async function servicesIndex(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const categories = await categoryTree(clinicId);
    const services = await listServices(clinicId);
    await render(req, res, 'Services/Index', {
        services, categories, contract: await contractProps(req, categories, services),
        // «آمادگی درمان‌ها» (decisions/0241): a dot per section of each treatment, on top of the tree.
        readiness: await treatmentReadiness(clinicId),
        // «بیمه» and «مسیر درمان پیش‌فرض» popups of a category (decisions/0231). Coverage rows are edited with `settings.manage`, as on «بیمه‌ها».
        category_cover: await categoryCovers(clinicId, categories),
        can_insure: req.user().can('settings.manage'),
        processes: (await codes(clinicId)).processes.filter((p) => p.current_version_id).map((p) => ({ code: p.code, name: p.name })), category_doctors: await categoryDoctors(clinicId), doctors: await activeDoctors(clinicId), branches: BRANCH_OPTIONS, max_depth: MAX_CATEGORY_DEPTH,
        // A category's default brands (decisions/0216), reaching every treatment under it.
        category_materials: Object.fromEntries(await Promise.all(categories.map(async (c) => [c.id, await targetKinds(clinicId, 'category', c.id)] as const))),
        kind_choices: await kindChoices(clinicId),
    });
}

/** POST /services/categories: add a category to the tree. 422 for a missing branch or a tree too deep; audited. */
export async function categoryStore(req: Request, res: Response) {
    await createCategory(req.user(), body(req));
    back(req, res);
}

/** PUT /services/categories/:category: rename, move or re-branch a category (the branch reaches every treatment beneath). Audited. */
export async function categoryUpdate(req: Request, res: Response) {
    await updateCategory(req.user(), idParam(req, 'category'), body(req));
    back(req, res);
}

/** PUT /services/:service/doctors/:staff: allow a doctor to do this treatment or take it away (decisions/0210). Audited. */
export async function treatmentDoctorUpdate(req: Request, res: Response) {
    await setTreatmentDoctor(req.user(), idParam(req, 'service'), idParam(req, 'staff'), body(req));
    back(req, res);
}

/** PUT /services/categories/:category/doctors/:staff: the same for every treatment in a category (decisions/0210). Audited. */
export async function categoryDoctorUpdate(req: Request, res: Response) {
    await setCategoryDoctor(req.user(), idParam(req, 'category'), idParam(req, 'staff'), body(req));
    back(req, res);
}

/**
 * PUT /services/categories/:category/process: set or clear the category's default process, which only new
 * treatments in it take (decisions/0231). 404 for another clinic's category, 422 on `process`. Audited.
 */
export async function categoryProcessUpdate(req: Request, res: Response) {
    await setCategoryProcess(req.user(), idParam(req, 'category'), body(req));
    flash(req, { success: 'مسیر درمان پیش‌فرض دسته ذخیره شد؛ درمان‌های تازهٔ این دسته با آن ساخته می‌شوند.' });
    back(req, res);
}

/** DELETE /services/categories/:category: remove an empty category; 422 while it holds anything. Audited. */
export async function categoryDestroy(req: Request, res: Response) {
    await removeCategory(req.user(), idParam(req, 'category'));
    back(req, res);
}

/**
 * POST /services: «درمان جدید». With `copy_from`, the first draft is the chosen treatment's published
 * definition with visits of its own and its advice (decisions/0241, 0296); else its category's default path's
 * sessions (decisions/0231), or one session named after it (decisions/0296). 422 on `code`, `category_id` or
 * `copy_from`. Audited `service.created`.
 */
export async function serviceStore(req: Request, res: Response) {
    const b = body(req);
    const clinicId = clinicOf(req);
    const copyFrom = Number(b.copy_from) || null;
    const process = b.process ? String(b.process) : defaultProcessFrom(await categoryTree(clinicId), Number(b.category_id) || null);
    const start = copyFrom ? await copyDefinitionFrom(clinicId, copyFrom) : await startingTreatment(clinicId, String(b.name ?? ''), process);
    const id = await createService(req.user(), b, start);
    flash(req, { success: copyFrom ? 'خدمت از روی درمان دیگر ساخته شد؛ پیش‌نویس را بازبینی و فعال کنید.' : 'درمان ساخته شد. قیمت و کارهای جلسه را تکمیل و ذخیره کنید.' });
    redirect(req, res, route('services.edit', id));
}

/** GET /services/readiness.json: «آمادگی درمان‌ها» rows for the table's refresh (decisions/0241). */
export async function servicesReadiness(req: Request, res: Response) {
    res.json({ rows: await treatmentReadiness(clinicOf(req)) });
}

/**
 * PUT /services/doctors/bulk: allow one doctor to do the selected treatments, or take them away, in one
 * transaction (decisions/0241). Treatments without an own visit type are named in the flash. Audited per treatment.
 */
export async function treatmentDoctorsBulk(req: Request, res: Response) {
    const r = await setTreatmentDoctorsBulk(req.user(), body(req));
    const skipped = r.skipped.length ? ` ${r.skipped.map((s) => `«${s.name}»`).join('، ')} نوبت خودش را ندارد و تغییری نکرد.` : '';
    flash(req, { success: `برای ${r.applied.length.toLocaleString('fa-IR')} درمان ثبت شد.${skipped}` });
    back(req, res);
}

/** Each process's stages in its published version, for the care team's «مرحله‌ها» (decisions/0202). */
async function processStages(clinicId: number): Promise<Record<string, Array<{ key: string; label: string }>>> {
    const rows = await db()
        .selectFrom('process_definitions as d')
        .innerJoin('process_versions as v', 'v.id', 'd.current_version_id')
        .select(['d.code', 'v.graph'])
        .where('d.clinic_id', '=', clinicId)
        .execute();
    return Object.fromEntries(rows.map((r) => [r.code, (readJson<{ stages?: Array<{ key: string; label: string }> }>(r.graph, {}).stages ?? []).map((st) => ({ key: st.key, label: st.label }))]));
}

/** The appointment types for a treatment's «ویزیت‌ها» tab (decisions/0209): every type with its owner, and the editor's choices. */
async function typeRefs(clinicId: number) {
    return {
        type_rows: (await listTypes(clinicId)).map((t) => ({ ...t, needs: readNeeds(t.needs) })),
        resource_kinds: RESOURCE_KINDS,
        roles: Object.fromEntries(STAFF_ROLE_KEYS.map((r) => [r, ROLES[r].label])),
        owners: await db().selectFrom('services').select(['id', 'name']).where('clinic_id', '=', clinicId).orderBy('name').execute(),
    };
}

/** GET /services/:service: a treatment's page in tabs (decisions/0208), with its own appointment types (0209). */
export async function serviceEdit(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const serviceId = idParam(req, 'service');
    const detail = await serviceDetail(clinicId, serviceId);
    const categories = await categoryTree(clinicId);
    await render(req, res, 'Services/Edit', { ...(await typeRefs(clinicId)), ...detail, contract: await contractProps(req, categories, [{ id: serviceId, category_id: detail.service.category_id }]), allowed_doctors: (await treatmentDoctors(clinicId, serviceId)).doctors, ...(await codes(clinicId)), ...(await priceRefs(clinicId)), process_stages: await processStages(clinicId), companions: await companionChoices(db(), clinicId, serviceId), specialties: SPECIALTIES, field_types: FIELD_TYPES, document_kinds: DOCUMENT_KINDS, branches: BRANCH_OPTIONS, categories,
        // «نامه» and «لابراتوار» tabs (decisions/0211): the letters a treatment may suggest and the labs it may use.
        letter_templates: await templateChoices(clinicId),
        dental_labs: (await clinicLabs(clinicId)).filter((l) => l.is_active).map((l) => ({ id: l.id, name: l.name, prices: l.prices.filter((x) => x.is_active) })),
        // «بیمه» tab (decisions/0212): each insurer's cover of this treatment, split at its list price.
        insurance: await treatmentCover(clinicId, serviceId, detail.definition ? listPrice(detail.definition.pricing) : 0),
        // «بیمه در صف قیمت» (decisions/0223): each insurer's tariff per price level, and the insurers' defaults for a new row.
        level_tariffs: await serviceTariffs(clinicId, serviceId),
        insurers: (await clinicInsurers(clinicId)).filter((i) => i.is_active).map((i) => ({ id: i.id, name: i.name, default_over_tariff: i.default_over_tariff, default_share_percent: i.default_share_percent })),
        // «مواد» tab (decisions/0216): the kinds its price items use and the brands set for it and its doctors.
        material_kinds: await targetKinds(clinicId, 'service', serviceId, detail.definition ? pricedItems(detail.definition.pricing) : []),
        kind_choices: await kindChoices(clinicId),
        // «کم شدن خودکار از انبار مواد» (decisions/0241): the kits of its types and the rules of its actions, edited here with
        // the same endpoints as «کم شدن خودکار از انبار»; its `stock_items` come with the price refs above.
        usage_rules: await treatmentUsageRules(clinicId, serviceId),
        can_edit_usage: req.user().can('inventory.manage'),
        qty_modes: QTY_MODES,
        // «کارهای درمانی این درمان» (decisions/0288): the treatment owns its actions (in `definition`); these are
        // where «افزودن» copies one from: the ready actions and the other treatments' own.
        action_sources: await actionSources(clinicId, serviceId),
        action_field_types: ACTION_FIELD_TYPES,
        // «مسیر درمان» (decisions/0241): the process's stages with type, duration, role, kit and instructions.
        path: await treatmentPath(clinicId, serviceId),
        // «توصیه‌ها» (decisions/0289): its advice, its link to the patient app and each visit's advice after it.
        treatment_advice: await treatmentAdviceOf(clinicId, serviceId),
        // «ترتیب در طرح درمان» (decisions/0298): the other plan treatments it may come after; null when it is no plan row.
        plan_order_choices: await planOrderChoices(clinicId, serviceId),
        // «کمبودها» (decisions/0301): the same row «آمادگی درمان‌ها» shows for it, so the two never disagree.
        readiness: (await treatmentReadiness(clinicId, { serviceId }))[0],
        // «مشاوره» (decisions/0308): its own consultation visit, fee and documents; null keeps the clinic's defaults.
        consultation: { own: await consultationOf(clinicId, serviceId), kinds: await consultKinds(clinicId) },
    });
}

/** The clinic's other treatments a plan row can be, when this one can be one too; null otherwise. No side effects. */
async function planOrderChoices(clinicId: number, serviceId: number) {
    const all = await planServices(db(), clinicId);
    if (!all.some((s) => s.id === serviceId)) return null;
    return all.filter((s) => s.id !== serviceId).map((s) => ({ code: s.code, name: s.name }));
}

/**
 * POST /services/:service/path/copy: «کپی از مسیر درمان دیگر» (decisions/0287). Puts the other treatment's
 * published path into this treatment's path as a draft and opens its editor. 404 for another clinic's
 * treatment, 422 on `from`. Audited `process.copied`.
 */
export async function servicePathCopy(req: Request, res: Response) {
    const processId = await copyPathFrom(req.user(), idParam(req, 'service'), body(req));
    flash(req, { success: 'مسیر کپی شد و پیش‌نویس است. مرحله‌هایی را که ویزیت درمان دیگری را می‌گیرند عوض کنید و ذخیره کنید.' });
    redirect(req, res, route('processes.edit', processId));
}

/**
 * PUT /services/:service/insurance-tariffs: set one insurer's tariff for one price level (decisions/0223).
 * 404 for another clinic's treatment, 422 for bad amounts. Side effect: audit `insurer.tariff_saved`.
 */
export async function tariffSave(req: Request, res: Response) {
    await saveTariff(req.user(), idParam(req, 'service'), body(req));
    flash(req, { success: 'تعرفهٔ بیمه ذخیره شد.' });
    back(req, res);
}

/** DELETE /services/:service/insurance-tariffs/:tariff: the level falls back to the insurer's percent coverage. Audited `insurer.tariff_removed`. */
export async function tariffDestroy(req: Request, res: Response) {
    await removeTariff(req.user(), idParam(req, 'service'), idParam(req, 'tariff'));
    flash(req, { success: 'تعرفهٔ بیمه برداشته شد.' });
    back(req, res);
}

/**
 * PUT /services/:service: the treatment's details (name, summary, place, «در «درمان جدید» پیشنهاد شود»), saved at
 * once (decisions/0301: they are not part of the versioned definition). 404 for another clinic's treatment, 422 on
 * the fields. Audited `service.updated`. No flash: the page saves them as they are typed.
 */
export async function serviceUpdate(req: Request, res: Response) {
    await updateServiceMeta(req.user(), idParam(req, 'service'), body(req));
    back(req, res);
}

/**
 * PUT /services/:service/draft: the page's autosave of the draft (decisions/0301). What the draft still lacks comes
 * back in the page's `draft_errors` prop, not as session errors: a saved draft is a success, so the autosave's
 * onSuccess carries the server's new codes. No flash, since nobody pressed a button. 404 for another clinic's
 * treatment, 422 for a definition that does not parse. No audit (only publishing changes what treatments use).
 */
export async function serviceDraft(req: Request, res: Response) {
    await saveServiceDraft(req.user(), idParam(req, 'service'), body(req).definition);
    back(req, res);
}

/**
 * POST /services/:service/publish: «انتشار», the saved draft becomes the version new treatments start on; running
 * treatments stay on theirs. 422 `draft` without a draft, or the draft's gaps. Audited `service.published`.
 */
export async function servicePublish(req: Request, res: Response) {
    await publishService(req.user(), idParam(req, 'service'));
    flash(req, { success: 'منتشر شد. بیمارانی که از این به بعد شروع کنند با این نسخه درمان می‌شوند؛ درمان‌های در جریان روی نسخهٔ خودشان می‌مانند.' });
    back(req, res);
}

/** Installment preview while editing a price (JSON). */
/** «درمان‌های آماده» (decisions/0189, 0226, 0227): adds what the clinic lacks and says what was added. */
export async function serviceGeneralSet(req: Request, res: Response) {
    const added = await addGeneralSet(req.user());
    const n = added.services.length;
    const d = added.defaults.length;
    const t = added.templates.length;
    const parts = [
        n ? `${n.toLocaleString('fa-IR')} درمان آماده به‌صورت پیش‌نویس اضافه شد؛ قیمت‌ها را بگذارید و فعال کنید.` : '',
        d ? `مقدار پیش‌فرض فرم ${d.toLocaleString('fa-IR')} درمان پر شد.` : '',
        t ? `الگوهای جلسهٔ آماده به ${t.toLocaleString('fa-IR')} درمان اضافه شد.` : '',
    ].filter(Boolean);
    flash(req, { success: parts.length ? parts.join(' ') : 'درمان‌های آماده، پیش‌فرض‌ها و الگوهایشان از قبل در مطب هستند.' });
    redirect(req, res, route('services.index'));
}

export async function servicePlan(req: Request, res: Response) {
    const d = parse(definitionSchema.pick({ pricing: true, installments: true }), body(req));
    res.json(installmentPlan(d.pricing.base, d.installments));
}

// ---- Processes ----

export async function processesIndex(req: Request, res: Response) {
    await render(req, res, 'Processes/Index', { processes: await listProcesses(clinicOf(req)) });
}

export async function processStore(req: Request, res: Response) {
    const id = await createProcess(req.user(), body(req));
    flash(req, { success: 'مسیر درمان ساخته شد. مرحله‌ها را بچینید و فعال کنید.' });
    redirect(req, res, route('processes.edit', id));
}

/** The process editor: the draft or current map, the vocabulary, and the starter map for a starter code (decisions/0175). 404 for another clinic's process. */
export async function processEdit(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const detail = await processDetail(clinicId, idParam(req, 'process'));
    await render(req, res, 'Processes/Edit', {
        ...detail,
        starter: starterGraphFor(detail.process.code),
        ...(await codes(clinicId)),
        // Only the visits of the owner's branch (decisions/0287), grouped for the stage's picker.
        appointment_types: (await pathTypes(clinicId, detail.owner?.id ?? null)).allowed,
        // «درمان همراه» stages (decisions/0312) start one of these.
        companions: await companionChoices(db(), clinicId, detail.owner?.id ?? null),
        vocab: {
            stage_kinds: STAGE_KINDS,
            roles: STAGE_ROLES,
            override_kinds: OVERRIDE_KINDS,
            action_types: ACTION_TYPES,
            document_kinds: DOCUMENT_KINDS,
            medical_items: Object.fromEntries((await listItems(clinicId)).map((i) => [i.code, i.label])),
            facts: FACT_PATTERNS.map((f) => ({ pattern: f.pattern.source, label: f.label, type: f.type })),
        },
    });
}

export async function processUpdate(req: Request, res: Response) {
    await updateProcessMeta(req.user(), idParam(req, 'process'), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

export async function processDraft(req: Request, res: Response) {
    const errors = await saveDraft(req.user(), idParam(req, 'process'), body(req).graph);
    if (Object.keys(errors).length) req.session.errors = errors;
    else flash(req, { success: 'پیش‌نویس ذخیره شد و آمادهٔ فعال شدن است.' });
    back(req, res);
}

export async function processPublish(req: Request, res: Response) {
    await publishDraft(req.user(), idParam(req, 'process'));
    flash(req, { success: 'نسخه جدید فعال شد. درمان‌های در جریان روی نسخه قبلی می‌مانند تا آن‌ها را منتقل کنید.' });
    back(req, res);
}

export async function processDiscard(req: Request, res: Response) {
    await discardDraft(req.user(), idParam(req, 'process'));
    flash(req, { success: 'پیش‌نویس کنار گذاشته شد.' });
    back(req, res);
}

/** Dry run of a graph (JSON). */
export async function processSimulate(req: Request, res: Response) {
    const b = body(req);
    const g = parse(graphSchema, b.graph);
    res.json(simulate(g, { choices: (b.choices as Record<string, string>) ?? {}, documents: (b.documents as string[]) ?? [], repeat: Number(b.repeat) || 2 }));
}

const trialSchema = z.object({
    graph: graphSchema,
    patient: z.object({
        age: z.number().int().min(0).max(120).nullable().default(null),
        documents: z.array(z.string().max(40)).max(60).default([]),
        medical_yes: z.array(z.string().max(40)).max(100).default([]),
        medical_complete: z.boolean().default(true),
    }),
    choices: z.array(z.string().max(40)).max(200).default([]),
});

/** «اجرای آزمایشی» (decisions/0169): the next stop of a step-by-step walk with a made-up patient (JSON). */
export async function processTrial(req: Request, res: Response) {
    const t = parse(trialSchema, body(req));
    res.json(trialRun(t.graph, t.patient, t.choices));
}

/** What publishing this draft graph would touch: running treatments and recent starts (JSON, decisions/0169). */
export async function processImpact(req: Request, res: Response) {
    res.json(await publishImpact(clinicOf(req), idParam(req, 'process'), body(req).graph));
}

/** Move the active instances of an older version to the published one. */
export async function processMigrate(req: Request, res: Response) {
    const user = req.user();
    const clinicId = clinicOf(req);
    const b = body(req);
    const fromVersion = Number(b.from_version_id);
    const p = await db().selectFrom('process_definitions').select(['id', 'current_version_id']).where('id', '=', idParam(req, 'process')).where('clinic_id', '=', clinicId).executeTakeFirstOrThrow();
    const insts = await db().selectFrom('process_instances').select('id').where('clinic_id', '=', clinicId).where('process_version_id', '=', fromVersion).where('status', '=', 'active').execute();
    const mapping = (b.mapping as Record<string, string>) ?? {};
    for (const i of insts) await migrateInstance(user, i.id, p.current_version_id!, mapping);
    flash(req, { success: `${insts.length} درمان به نسخه جدید منتقل شد.` });
    back(req, res);
}

/** The items a treatment's price items use (levels' and extras' materials). Pure. */
function pricedItems(pricing: { levels: Array<{ materials: Array<{ item_id: number }> }>; extras: Array<{ materials: Array<{ item_id: number }> }> }): number[] {
    return [...pricing.levels, ...pricing.extras].flatMap((i) => i.materials.map((m) => m.item_id));
}

/** Every kind with its active brands, for «افزودن نوع ماده» on a treatment or category. No side effects. */
async function kindChoices(clinicId: number) {
    return (await clinicKinds(clinicId)).map((k) => ({ id: k.id, name: k.name, usage_unit: k.usage_unit, brands: k.items.filter((i) => i.is_active).map((i) => ({ id: i.id, name: i.name })) })).filter((k) => k.brands.length);
}

/** PUT /material-defaults — set or remove a default brand for a doctor and/or a treatment or category. Audited. */
export async function materialDefault(req: Request, res: Response) {
    await saveDefaultBrand(req.user(), body(req));
    flash(req, { success: 'برند پیش‌فرض ذخیره شد.' });
    back(req, res);
}
