/**
 * «متقاضیان»: reception's list of enquiries, one enquiry's page and its actions. Rules live in
 * domain/crm/leads.ts (decisions/0023); every handler here is scoped to the session's clinic.
 */
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { BOARD_COLUMNS, BOARD_RECENT_DAYS, LEAD_STATUSES, addLeadNote, convertLead, createLead, leadBoard, leadDetail, leadSummary, leadTreatments, listLeads, setLeadStatus, startConsultation, undoLeadStep, updateLead } from '../../domain/crm/leads.js';
import { consultationFile } from '../../domain/crm/consultationFile.js';
// «نوبت مشاوره» on a lead (decisions/0233) opens on the visit type its treatments' consultation names (decisions/0308).
import { consultTypesForLead } from '../../domain/crm/consultation.js';
import { addReason, allReasons, OUTCOMES, setReasonHidden, type Outcome } from '../../domain/crm/outcomeReasons.js';
import { activeCampaigns, createCampaign, listCampaigns, updateCampaign } from '../../domain/crm/campaigns.js';
import { listTemplates, MESSAGE_CHANNELS, MESSAGE_WORDS, saveTemplate, sendLeadMessage } from '../../domain/crm/messages.js';
import { addSource, clinicSources, offeredSources, setSourceHidden, sourceLabels } from '../../domain/crm/sources.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { startChoices } from '../../domain/treatments/guidedStart.js';
import { patientOffers } from '../../domain/services/offers.js';
import { listDocuments } from '../../domain/patients/documents.js';
import { kindPicker } from '../../domain/patients/documentKinds.js';
import { patientMedical } from '../../domain/medical/medical.js';
import { patientBundles } from '../../domain/treatments/bundles.js';
import { requestModules } from '../requestClinic.js';
import { back, flash, redirect, render } from '../inertia.js';
import { idParam } from '../router.js';
import { route } from '../routeTable.js';
import { body, clinicOf, queryStr } from '../support.js';

/** Where leads come from: every label (for showing), the codes offered by hand and the running campaigns (decisions/0302). */
async function origins(clinicId: number) {
    const [sources, offered_sources, campaigns] = await Promise.all([sourceLabels(clinicId), offeredSources(clinicId), activeCampaigns(clinicId)]);
    return { sources, offered_sources, campaigns };
}

const staffOf = (clinicId: number) =>
    db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['u.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 1).orderBy('u.name').execute();

/**
 * GET /leads — «مشاوره‌ها»: the CRM board by default (decisions/0234), or with `view=list` the list of open
 * enquiries (or one status, or only those due), due ones first. A tag and a search filter both.
 */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const view = queryStr(req, 'view') === 'list' ? 'list' : 'board';
    const filters = { view, status: queryStr(req, 'status'), tag: queryStr(req, 'tag'), q: queryStr(req, 'q'), due: queryStr(req, 'due') === '1' };
    const [summary, staff, reasons, treatments, origin] = await Promise.all([leadSummary(clinicId), staffOf(clinicId), allReasons(clinicId), leadTreatments(clinicId), origins(clinicId)]);
    await render(req, res, 'Leads/Index', {
        leads: view === 'list' ? await listLeads(clinicId, filters) : [],
        board: view === 'board' ? await leadBoard(clinicId, filters) : null,
        columns: BOARD_COLUMNS,
        recent_days: BOARD_RECENT_DAYS,
        summary,
        staff,
        filters,
        ...origin,
        statuses: LEAD_STATUSES,
        treatments,
        reasons,
    });
}

/** POST /leads — add an enquiry, then open it. 422 for a bad field or a mobile with an open lead. Audited. */
export async function store(req: Request, res: Response) {
    const id = await createLead(req.user(), body(req));
    flash(req, { success: 'متقاضی ثبت شد.' });
    redirect(req, res, route('leads.show', id));
}

/**
 * GET /leads/:lead — the consultation's page: the enquiry, its log, patients with the same mobile, and its
 * visits, open steps, documents, offers and payments on the record (decisions/0235). 404 for another clinic's.
 */
export async function show(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [detail, staff, reasons, treatments, types, origin, templates, wallet] = await Promise.all([
        leadDetail(clinicId, idParam(req, 'lead')),
        staffOf(clinicId),
        allReasons(clinicId),
        leadTreatments(clinicId),
        consultTypesForLead(clinicId, idParam(req, 'lead')),
        origins(clinicId),
        listTemplates(clinicId),
        db().selectFrom('clinics').select('core_account_id').where('id', '=', clinicId).executeTakeFirstOrThrow(),
    ]);
    // The consultation's trail on the record (decisions/0235): this page is the consultation's home.
    const file = await consultationFile(req.user(), detail.lead);
    // «پیام» on the follow-up card (decisions/0302): the saved wordings and whether the clinic can pay for messages.
    const messaging = { templates, channels: MESSAGE_CHANNELS, connected: !!wallet.core_account_id };
    // «شروع درمان» and «پیشنهاد درمان» on the consultation's own page (decisions/0299): the same dialog as the record.
    const start = detail.lead.patient_id && (req.user().can('treatments.manage') || req.user().can('offers.manage')) && (await requestModules(req)).clinic ? await startData(req, detail.lead.patient_id) : null;
    await render(req, res, 'Leads/Show', { ...detail, staff, ...origin, statuses: LEAD_STATUSES, reasons, treatments, consult_types: types, consultation_file: file, messaging, start });
}

/**
 * What «شروع درمان» needs on the consultation's page (decisions/0299), as the patient page sends it: the treatments
 * with their guides, the patient's offers, the doctors, the documents and kinds the full file checks, what the light
 * record still lacks, the open general bundle a short treatment joins and whether the patient has the app.
 */
async function startData(req: Request, patientId: number) {
    const user = req.user();
    const clinicId = clinicOf(req);
    const [p, services, offers, clinicians, documents, kinds, medical, guardians, bundles] = await Promise.all([
        db().selectFrom('patients').select(['first_name', 'last_name', 'national_code_hash', 'birth_date', 'file_no', 'app_account_id']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirstOrThrow(),
        startChoices(clinicId),
        patientOffers(user, patientId),
        db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).orderBy('u.name').execute(),
        listDocuments(clinicId, patientId),
        kindPicker(clinicId),
        patientMedical(clinicId, patientId),
        db().selectFrom('guardians').select('id').where('patient_id', '=', patientId).where('clinic_id', '=', clinicId).execute(),
        patientBundles(clinicId, patientId),
    ]);
    const age = p.birth_date ? Math.floor((Date.now() - new Date(`${String(p.birth_date).slice(0, 10)}T00:00:00Z`).getTime()) / (365.2425 * 86400_000)) : 99;
    const general = bundles.find((b) => b.kind === 'general' && b.status === 'open');
    return {
        patient_id: patientId,
        services,
        offers,
        clinicians,
        documents,
        kinds,
        file_gaps: p.file_no ? null : { nationalCode: !p.national_code_hash, medical: !medical.complete, guardian: age < 18 && guardians.length === 0 },
        open_bundle: general ? general.title ?? `${p.first_name} ${p.last_name}، ${general.opened_on}` : null,
        has_app: !!p.app_account_id,
        can: { start: user.can('treatments.manage'), offer: user.can('offers.manage') },
    };
}

/** PUT /leads/:lead — change details, labels, follow-up day. Audited. */
export async function update(req: Request, res: Response) {
    await updateLead(req.user(), idParam(req, 'lead'), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** POST /leads/:lead/notes — log a note or a call and set the next follow-up day. */
export async function note(req: Request, res: Response) {
    await addLeadNote(req.user(), idParam(req, 'lead'), body(req));
    flash(req, { success: 'در پیگیری ثبت شد.' });
    back(req, res);
}

/** POST /leads/:lead/status — move along the path; `deferred` and `lost` need a reason, `deferred` a return day (decisions/0232). Audited. */
export async function status(req: Request, res: Response) {
    req.session.leadUndo = await setLeadStatus(req.user(), idParam(req, 'lead'), body(req));
    flash(req, { success: 'وضعیت تغییر کرد.', undo: { url: route('leads.undo') } });
    back(req, res);
}

/**
 * POST /leads/undo: «برگرداندن» this person's last lead move, kept in the session (decisions/0321). Errors as
 * domain/crm/leads.ts `undoLeadStep`; 422 on `status` when there is nothing to take back. Audited `lead.status_undone`.
 */
export async function undo(req: Request, res: Response) {
    const step = req.session.leadUndo;
    if (!step) throw ValidationError.of('status', 'چیزی برای برگرداندن نیست.');
    await undoLeadStep(req.user(), step);
    delete req.session.leadUndo;
    flash(req, { success: 'برگردانده شد.' });
    back(req, res);
}

/**
 * POST /leads/:lead/messages — an SMS or Bale message to the lead, by hand (decisions/0302): sent now, or after the
 * clinic's quiet hours. Errors: 404; 422 on `text`, `mobile` (none), `core` (no wallet). Audited; charged in Core.
 */
export async function message(req: Request, res: Response) {
    const { status } = await sendLeadMessage(req.user(), idParam(req, 'lead'), body(req));
    flash(req, { success: status === 'sent' ? 'پیام فرستاده شد.' : status === 'queued' ? 'پیام در صف است و بعد از ساعت سکوت می‌رود.' : 'پیام فرستاده نشد؛ در پیگیری‌ها ثبت شد.' });
    back(req, res);
}

/**
 * POST /leads/:lead/convert — make (or link) the patient, then open the patient's record; with `book: true`
 * stay on the lead with the consultation's booking open instead, since a visit needs a record (decisions/0234).
 * Audited.
 */
export async function convert(req: Request, res: Response) {
    const id = idParam(req, 'lead');
    const patientId = await convertLead(req.user(), id, body(req));
    flash(req, { success: 'پروندهٔ بیمار آماده است.' });
    redirect(req, res, body(req).book === true ? `${route('leads.show', id)}?book=1` : route('patients.show', patientId));
}

/**
 * POST /patients/:patient/consultation — «مشاورهٔ تازه» for a patient the clinic knows (decisions/0234), then
 * open it. Errors: 404, 422 when the patient already has a live consultation. Audited.
 */
export async function startForPatient(req: Request, res: Response) {
    const id = await startConsultation(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'مشاوره باز شد.' });
    redirect(req, res, route('leads.show', id));
}

/** GET /settings/lead-reasons — Settings → «دلایل انصراف و تعویق» (decisions/0232): both lists, hidden reasons included. */
export async function reasons(req: Request, res: Response) {
    await render(req, res, 'Settings/LeadReasons', { reasons: await allReasons(clinicOf(req)), outcomes: OUTCOMES });
}

/** POST /settings/lead-reasons — add a clinic's own reason to one list. Errors: 422 on an empty or repeated wording. Audited. */
export async function reasonStore(req: Request, res: Response) {
    await addReason(req.user(), body(req));
    flash(req, { success: 'دلیل اضافه شد.' });
    back(req, res);
}

/** PUT /settings/lead-reasons/:outcome/:code — stop offering a reason (`hidden: true`) or offer it again. Errors: 404, 422 for «سایر». Audited. */
export async function reasonUpdate(req: Request, res: Response) {
    const outcome = String(req.params.outcome);
    if (!(outcome in OUTCOMES)) throw new HttpError(404);
    await setReasonHidden(req.user(), outcome as Outcome, String(req.params.code), body(req).hidden === true);
    back(req, res);
}

/**
 * GET /settings/lead-setup — Settings → «منبع، کمپین و پیام متقاضی» (decisions/0302): the clinic's sources (hidden
 * ones included), its campaigns with their spend, and its saved message wordings.
 */
export async function setup(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [sources, campaigns, templates] = await Promise.all([clinicSources(clinicId), listCampaigns(clinicId), listTemplates(clinicId, true)]);
    await render(req, res, 'Settings/LeadSetup', { sources, campaigns, templates, words: MESSAGE_WORDS });
}

/** POST /settings/lead-sources — add a clinic's own source. Errors: 422 on an empty or repeated name. Audited. */
export async function sourceStore(req: Request, res: Response) {
    await addSource(req.user(), body(req));
    flash(req, { success: 'منبع اضافه شد.' });
    back(req, res);
}

/** PUT /settings/lead-sources/:code — stop offering a source (`hidden: true`) or offer it again. Errors: 404, 422 for «سایر». Audited. */
export async function sourceUpdate(req: Request, res: Response) {
    await setSourceHidden(req.user(), String(req.params.code), body(req).hidden === true);
    back(req, res);
}

/** POST /settings/campaigns — add a campaign. Errors: 422 on a bad field. Audited with its spend. */
export async function campaignStore(req: Request, res: Response) {
    await createCampaign(req.user(), body(req));
    flash(req, { success: 'کمپین ثبت شد.' });
    back(req, res);
}

/** PUT /settings/campaigns/:campaign — change a campaign or switch it off. Errors: 404, 422. Audited with the old and new spend. */
export async function campaignUpdate(req: Request, res: Response) {
    await updateCampaign(req.user(), idParam(req, 'campaign'), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** POST /settings/message-templates — add a saved wording. Errors: 422 on a bad field or an unknown word. Audited. */
export async function templateStore(req: Request, res: Response) {
    await saveTemplate(req.user(), null, body(req));
    flash(req, { success: 'متن آماده ثبت شد.' });
    back(req, res);
}

/** PUT /settings/message-templates/:template — change a saved wording or stop offering it. Errors: 404, 422. Audited. */
export async function templateUpdate(req: Request, res: Response) {
    await saveTemplate(req.user(), idParam(req, 'template'), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}
