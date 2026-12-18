/**
 * The patients pages and actions: the list and search, a patient's record, editing, guardians, documents and
 * their corrections. The rules live in domain/patients; this file parses and renders.
 */
import { closeBundle, renameBundle, reopenBundle } from '../../domain/treatments/bundles.js';
import { consultationHome, latestConsultation, leadTreatments, liveConsultationOf, unlinkedLeadByMobile } from '../../domain/crm/leads.js';
import { requestNewDocument } from '../../domain/patients/documentRequests.js';
import { devicesWith } from '../../domain/devices/devices.js';
import { clinicInsurers, patientPolicies } from '../../domain/payments/insurance.js';
import { chartViewOfPatient, SURFACES, TOOTH_STATES, toothChart } from '../../domain/clinical/toothChart.js';
import type { Request, Response } from 'express';
import { RETAINER_KINDS, retentionOf } from '../../domain/clinical/retention.js';
import { intakeOfPatient } from '../../domain/patients/intake.js';
import { clinicForms, formsOfPatient } from '../../domain/forms/forms.js';
import { patientClub } from '../../domain/club/club.js';
import { db } from '../../db/index.js';
import { requestModules } from '../requestClinic.js';
import { instructionsOf } from '../../domain/app/instructions.js';
import { adviceChoicesOfPatient, appTypeOfPatient } from '../../domain/services/treatmentAdvice.js';
import { appSiblingsOnMobile, attachPatient, TREATMENT_LABELS } from '../../domain/app/patients.js';
import { changePatientMobile, mobileChangeByCode, sendMobileChangeCode, type AppOutcome } from '../../domain/patients/mobileChange.js';
import { forPatient as labOrdersOf } from '../../domain/lab/orders.js';
import { labServices } from '../../domain/lab/work.js';
import { completeStage } from '../../domain/bpms/engine.js';
import { tickChecklist } from '../../domain/bpms/checklist.js';
import { audit } from '../../domain/audit/audit.js';
import { alertsFor, patientMedical, reviewHistory, saveHistory } from '../../domain/medical/medical.js';
import { addGuardian, GUARDIAN_COLUMNS, updateGuardian, createPatientWithGuardian, openPatient, possibleDuplicates, patientDetail, removeGuardian, searchPatients, updatePatient } from '../../domain/patients/patients.js';
import { kindPicker } from '../../domain/patients/documentKinds.js';
import { acceptCorrection, rejectCorrection } from '../../domain/patients/corrections.js';
import { acceptDocument, documentFile, recordDocument, uploadDocument } from '../../domain/patients/documents.js';
import { saveAnnotations } from '../../domain/patients/scanNotes.js';
import { nextAction } from '../../domain/patients/nextAction.js';
import { openWork } from '../../domain/patients/openWork.js';
import { patientTimeline } from '../../domain/patients/timeline.js';
import { patientPayments } from '../../domain/payments/payments.js';
import { patientPlans } from '../../domain/payments/plans.js';
import { bookingLock, lockMessage } from '../../domain/payments/bookingLock.js';
import { pendingExtraCharges } from '../../domain/payments/extraCharges.js';
import { patientLedger } from '../../domain/payments/ledger.js';
import { payLinksPanel } from '../../domain/payments/payLinks.js';
import { advanceServices } from '../../domain/payments/advances.js';
import { receiveTargets } from '../../domain/payments/receive.js';
import { startTreatment, stopTreatment } from '../../domain/services/store.js';
import { patientOffers } from '../../domain/services/offers.js';
import { canOverride, policy } from '../../domain/policies/policies.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { flash, isPartialReload, redirect, render, back } from '../inertia.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, boolean, clinicOf, queryInt, queryStr } from '../support.js';
import { sendFile } from './portal.js';
import { REQUEST_ACTIONS, REQUEST_SPECIALTIES } from '../../domain/letters/requests.js';
import { updateTeam } from '../../domain/treatments/team.js';
import { patientJobs } from '../../domain/labwork/jobs.js';
import { clinicLabs } from '../../domain/labwork/labs.js';
import { templateChoices, treatmentLinks } from '../../domain/services/links.js';
import { LIST_FILTERS, listNarrowing, patientFacts, type ListFilter } from '../../domain/patients/list.js';
import { clinicTags, savePatientTags, tagsOf } from '../../domain/patients/tags.js';
import { patientGlance, recentPatients } from '../../domain/patients/quickAccess.js';
import { coverPreview } from '../../domain/payments/insuranceChoice.js';
import { assertStartDoctor, startChoices } from '../../domain/treatments/guidedStart.js';

async function clinicians(clinicId: number) {
    return db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).orderBy('u.name').execute();
}

/**
 * The patients list: only people who started a treatment (a file number). Consultees, who only came to
 * ask, live on the CRM board instead (owner's card 2026-11-03, decisions/0235); the page says how many
 * match the search there. `q` searches; `filter` (treating, debt, behind, lost) and `tag` are the ready
 * filters; each row carries its last visit, next visit, balance and labels (decisions/0204).
 */
export async function index(req: Request, res: Response) {
    const q = queryStr(req, 'q');
    const clinicId = clinicOf(req);
    const rawFilter = queryStr(req, 'filter');
    const filter = rawFilter in LIST_FILTERS ? (rawFilter as ListFilter) : null;
    const tag = queryStr(req, 'tag') || null;
    const page = await searchPatients(clinicId, q, queryInt(req, 'page') || 1, 'patients', await listNarrowing(clinicId, filter, tag));
    const facts = await patientFacts(clinicId, page.data.map((p) => p.id));
    await render(req, res, 'Patients/Index', {
        patients: { ...page, data: page.data.map((p) => ({ ...p, ...facts.get(p.id)! })) },
        q,
        filter,
        filters: LIST_FILTERS,
        tag,
        tags: await clinicTags(clinicId),
        // Consultees the same search finds, for the line that sends reception to the board.
        consultees: (await searchPatients(clinicId, q, 1, 'consultees')).total,
    });
}

/** GET /patients/recent: the patients this person opened lately, for the search dialog (decisions/0204). JSON. */
export async function recent(req: Request, res: Response) {
    res.json(await recentPatients(req.user()));
}

/** GET /patients/:patient/glance: the patient at a glance for the calendar (decisions/0204). JSON; audited `patient.viewed`. */
export async function glance(req: Request, res: Response) {
    res.json(await patientGlance(req.user(), idParam(req, 'patient')));
}

/** PUT /patients/:patient/tags: replace the patient's labels (decisions/0204). Audited `patient.tags_updated`. */
export async function tags(req: Request, res: Response) {
    await savePatientTags(req.user(), idParam(req, 'patient'), body(req));
    back(req, res);
}

/** Quick search for pickers (booking form). */
export async function search(req: Request, res: Response) {
    const r = await searchPatients(clinicOf(req), queryStr(req, 'q'));
    const rows = r.data.slice(0, 10);
    const alerts = await alertsFor(clinicOf(req), rows.map((p) => p.id));
    res.json(rows.map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name}`, mobile: p.mobile, file_no: p.file_no, alerts: alerts.get(p.id) ?? [] })));
}

/** GET /patients/create: «بیمار جدید». The app is no longer offered here: it follows the treatment (decisions/0299). */
export async function create(req: Request, res: Response) {
    await render(req, res, 'Patients/Form', { patient: null });
}

/**
 * GET /patients/duplicates?mobile=&national_code=&except=: records that may be the same person (decisions/0299), for
 * the form's «همین بیمار است». JSON; reads only names and file numbers, so it is not audited as a record view.
 */
export async function duplicates(req: Request, res: Response) {
    res.json(await possibleDuplicates(clinicOf(req), { mobile: queryStr(req, 'mobile'), national_code: queryStr(req, 'national_code') }, queryInt(req, 'except') || null));
}

/**
 * POST /patients — the record and, for a minor, the guardian typed with it (decisions/0299), in one transaction.
 * The app is given at the treatment's start now, from its own type (decisions/0289, 0299).
 */
export async function store(req: Request, res: Response) {
    const id = await createPatientWithGuardian(req.user(), body(req));
    flash(req, { success: 'پرونده بیمار ساخته شد.' });
    redirect(req, res, route('patients.show', id));
}

/**
 * The record without its consultation treatments when the person has a consultation page (decisions/0235):
 * the consultation is worked there, so its steps and bundle leave «درمان‌ها». A record whose consultation was
 * started without a lead keeps them, since it has no other page.
 */
function withoutConsultation(detail: Awaited<ReturnType<typeof patientDetail>>, leadId: number | null) {
    if (!leadId) return detail;
    const hidden = new Set(detail.treatments.filter((t) => t.is_consultation).map((t) => t.id));
    if (!hidden.size) return detail;
    return {
        ...detail,
        treatments: detail.treatments.filter((t) => !hidden.has(t.id)),
        processes: detail.processes.filter((p) => !p.treatment_id || !hidden.has(p.treatment_id)),
        bundles: detail.bundles.map((b) => ({ ...b, treatment_ids: b.treatment_ids.filter((id) => !hidden.has(id)) })).filter((b) => b.treatment_ids.length),
    };
}

/**
 * GET /patients/:patient: the patient's record (Patients/Show). Every prop is lazy, so a partial reload builds only
 * what it asks for, and the independent reads run at once (review 2026-11-15: 209 queries for a reload of `ledger`).
 * A full visit is audited `patient.viewed` (by `patientDetail`); a partial reload is the same opening continuing, so
 * it only checks the patient is this clinic's (404 otherwise) and is not audited again. A consultee is redirected.
 */
export async function show(req: Request, res: Response) {
    const user = req.user();
    const clinicId = clinicOf(req);
    const patientId = idParam(req, 'patient');
    const partial = isPartialReload(req, 'Patients/Show');
    // A consultee is opened on their consultation's page, not a record of empty tabs (decisions/0235);
    // `?file=1` is the way to the light record itself, linked from that page.
    const home = partial || queryStr(req, 'file') === '1' ? null : await consultationHome(clinicId, patientId);
    if (home) return redirect(req, res, route('leads.show', home));
    if (partial) await assertClinicPatient(clinicId, patientId);
    const detail = once(async () => withoutConsultation(await patientDetail(user, patientId, { audited: !partial }), await latestConsultation(clinicId, patientId)));
    // A full visit reads the record first, so a patient of another clinic is a 404 before anything else runs.
    if (!partial) await detail();
    const modules = () => requestModules(req);
    const clinicModule = async <T,>(read: () => Promise<T>, otherwise: T) => ((await modules()).clinic ? read() : otherwise);
    await render(req, res, 'Patients/Show', {
        patient: async () => (await detail()).patient,
        guardians: async () => (await detail()).guardians,
        documents: async () => (await detail()).documents,
        treatments: async () => (await detail()).treatments,
        processes: async () => (await detail()).processes,
        appointments: async () => (await detail()).appointments,
        // A bundle's money only for whoever sees the patient's money (decisions/0199).
        bundles: async () => (await detail()).bundles.map((b) => ({ ...b, money: user.can('payments.record') ? b.money : null })),
        can_reopen_bundles: user.can('settings.manage'),
        services: () => startChoices(clinicId),
        // «پیشنهاد درمان» (decisions/0132): for whoever makes offers or starts treatments from them.
        offers: async () => (user.can('offers.manage') || user.can('treatments.manage') ? clinicModule(() => patientOffers(user, patientId), []) : []),
        clinicians: () => clinicians(clinicId),
        document_kinds: () => kindPicker(clinicId),
        medical: () => patientMedical(clinicId, patientId),
        can_review_medical: !!user.clinic?.isClinician || user.clinic?.role === 'owner',
        // «نامه» on the page (decisions/0086, 0201): requested work picked tooth by tooth, which makes its
        // own referrals, and the other templates switched on, for whoever drafts clinical work.
        letter_templates: async () => (user.can('clinical.draft') ? clinicModule(() => templateChoices(clinicId), []) : []),
        // What each active treatment's own page links (decisions/0211): its letters first, its lab work to start from.
        treatment_links: async () => treatmentLinks(clinicId, (await detail()).treatments.filter((t) => t.status === 'active').map((t) => t.id)),
        // «برچسب بیمار» (decisions/0204): the patient's labels and the clinic's, to suggest.
        patient_tags: async () => {
            const [mine, known] = await Promise.all([tagsOf(clinicId, [patientId]), clinicTags(clinicId)]);
            return { tags: mine.get(patientId) ?? [], known };
        },
        // «کار لابراتوار» (decisions/0203): the patient's lab jobs and the labs to send to.
        lab_jobs: async () => (user.can('labwork.manage') ? clinicModule(() => patientJobs(clinicId, patientId), null) : null),
        dental_labs: async () => (user.can('labwork.manage') ? clinicModule(async () => (await clinicLabs(clinicId)).filter((l) => l.is_active).map((l) => ({ id: l.id, name: l.name, prices: l.prices.filter((x) => x.is_active) })), []) : []),
        letter_work: async () => (user.can('clinical.draft') ? clinicModule(async () => ({ actions: REQUEST_ACTIONS, specialties: REQUEST_SPECIALTIES }), null) : null),
        payments: () => (user.can('payments.record') ? patientPayments(clinicId, patientId) : null),
        plans: async () => (user.can('payments.record') ? clinicModule(() => patientPlans(clinicId, patientId), null) : null),
        ledger: () => (user.can('payments.record') ? ledgerOf(req, clinicId, patientId) : null),
        // Whoever books or takes money sees why a new visit would stop (decisions/0078).
        booking_lock: () => (user.can('appointments.manage') || user.can('payments.record') ? lockNotice(clinicId, patientId) : null),
        types: () => db().selectFrom('appointment_types').select(['id', 'code', 'name', 'duration_min']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('sort').execute(),
        lab: async () => ((await modules()).lab ? { orders: await labOrdersOf(clinicId, patientId), can_order: !!user.clinic?.isClinician || user.clinic?.role === 'owner' } : null),
        lab_services: async () => ((await modules()).lab ? labServices(user) : []),
        instructions: () => instructionsOf(clinicId, patientId),
        // «فرم پیش‌پذیرش» (decisions/0106): the latest form, its answers for review before «ثبت در پرونده».
        intake: () => intakeOfPatient(clinicId, patientId),
        // «فرم‌های مطب» (decisions/0331): the patient's copies and the clinic's active forms to send, for whoever manages records.
        forms: async () => {
            if (!user.can('patients.manage')) return null;
            const [copies, available] = await Promise.all([formsOfPatient(clinicId, patientId), clinicForms(clinicId, true)]);
            return { copies, available: available.map((f) => ({ id: f.id, title: f.title })) };
        },
        // «باشگاه بیماران» (decisions/0335): balance, level and rewards for whoever takes money, as spending can discount.
        club: async () => (user.can('payments.record') ? clinicModule(() => patientClub(clinicId, patientId), null) : null),
        // «نگهدارنده» (decisions/0108): the open plan, the kinds and the clinic's schedule for a new one.
        retention: async () => {
            const [plan, schedule] = await Promise.all([retentionOf(clinicId, patientId), policy(clinicId, 'retention.schedule')]);
            return { plan, kinds: RETAINER_KINDS, months: schedule.months };
        },
        // «بیمه» (decisions/0117): the policy and the clinic's active insurers to pick from.
        insurance: async () => {
            const [policies, insurers] = await Promise.all([patientPolicies(clinicId, patientId), clinicInsurers(clinicId)]);
            return { policies, insurers: insurers.filter((i) => i.is_active).map((i) => ({ id: i.id, name: i.name })) };
        },
        // «چارت دندان» (decisions/0118, 0322): the odontogram, the view its treatment opens with, and each tooth's history.
        tooth_chart: async () => {
            const [chart, view] = await Promise.all([toothChart(clinicId, patientId), chartViewOfPatient(clinicId, patientId)]);
            return { ...chart, view, states: TOOTH_STATES, surfaces: SURFACES };
        },
        // The advice of the patient's treatments to add from (decisions/0289), and the app type their treatment is
        // connected to, the default of «فعال کردن اپلیکیشن».
        instruction_templates: () => adviceChoicesOfPatient(clinicId, patientId),
        app_default_type: () => appTypeOfPatient(clinicId, patientId),
        // «این شماره برای … هم اپ دارد» before linking (decisions/0389): this clinic's other records on the same mobile.
        // «شماره عوض شد» (decisions/0392): by a code to the new number, or in person where this server sends no SMS.
        mobile_change: () => (user.can('patients.manage') ? { by_code: mobileChangeByCode() } : null),
        app_siblings: async () => (user.can('patients.manage') ? appSiblingsOnMobile(clinicId, patientId) : []),
        // The same rights as the sections it reads (decisions/0068).
        timeline: async () => patientTimeline(clinicId, patientId, { payments: user.can('payments.record'), lab: (await modules()).lab, sessionLinks: user.can('clinical.draft'), letters: user.can('clinical.draft'), tasks: user.can('tasks.view'), offers: user.can('offers.manage') || user.can('payments.record') }),
        // «اقدام بعدی» (decisions/0273): the one task this viewer should do next here; null without `tasks.view`.
        next_action: () => nextAction(user, patientId),
        // «کار باز این بیمار» (decisions/0191), by the same rights as its sections.
        open_work: () => openWork(clinicId, patientId, { tasks: user.can('tasks.view'), payments: user.can('payments.record'), offers: user.can('offers.manage') || user.can('payments.record') }),
        // «مشاورهٔ تازه» (decisions/0234): the live consultation to link to, else the treatments a new one may be about.
        consultation: () => clinicModule(() => liveConsultationOf(clinicId, patientId), null),
        // A lead with this mobile and no record: shown for the desk to link, never linked by itself (decisions/0264).
        suggested_lead: () => clinicModule(() => unlinkedLeadByMobile(clinicId, patientId), null),
        consult_treatments: () => leadTreatments(clinicId),
        can_override: async () => {
            const [clinical, document, capacity] = await Promise.all([canOverride(user, 'clinical'), canOverride(user, 'document'), canOverride(user, 'capacity')]);
            return { clinical, document, capacity };
        },
    });
}

/** The «حساب» tab for whoever takes money: the ledger, pending extras, what can be received and on which device, payment links. */
async function ledgerOf(req: Request, clinicId: number, patientId: number) {
    const user = req.user();
    const clinic = (await requestModules(req)).clinic;
    const [ledger, extras, receive, advance_services, pos_devices, pay_links] = await Promise.all([
        patientLedger(clinicId, patientId),
        pendingExtraCharges(clinicId, patientId),
        clinic ? receiveTargets(clinicId, patientId) : null,
        advanceServices(clinicId),
        devicesWith(clinicId, 'pos'),
        // «ارسال لینک پرداخت» (decisions/0351): with the full clinic, like «ثبت دریافت».
        clinic ? payLinksPanel(clinicId, patientId) : null,
    ]);
    return { ...ledger, extras, can_adjust: user.can('payments.adjust') && clinic, receive, advance_services, pos_devices, pay_links };
}

/** 404 unless the patient is this clinic's: the check a partial reload makes in place of reading the whole record. */
async function assertClinicPatient(clinicId: number, patientId: number): Promise<void> {
    const row = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
}

/** `load` run at most once, its promise shared by every caller (the record read by several props). */
function once<T>(load: () => Promise<T>): () => Promise<T> {
    let pending: Promise<T> | undefined;
    return () => (pending ??= load());
}

export async function edit(req: Request, res: Response) {
    const id = idParam(req, 'patient');
    const p = await db().selectFrom('patients').selectAll().where('id', '=', id).where('clinic_id', '=', clinicOf(req)).executeTakeFirstOrThrow();
    await audit('patient.viewed', { type: 'patient', id }, { for: 'edit' });
    const { national_code_hash: _hash, ...patient } = openPatient(p);
    // Companions and their rights are edited here, not on the record (owner 2026-11-01, decisions/0200).
    const guardians = await db().selectFrom('guardians').select([...GUARDIAN_COLUMNS]).where('patient_id', '=', id).where('clinic_id', '=', clinicOf(req)).orderBy('is_primary', 'desc').orderBy('id').execute();
    await render(req, res, 'Patients/Form', { patient, guardians });
}

export async function update(req: Request, res: Response) {
    const id = idParam(req, 'patient');
    await updatePatient(req.user(), id, body(req));
    flash(req, { success: 'پرونده ذخیره شد.' });
    redirect(req, res, route('patients.show', id));
}

/**
 * POST /patients/:patient/mobile/code `{ mobile }` — «شماره عوض شد», step one: an SMS code to the new number
 * (decisions/0392). Flash `otp_sent` with the number and the code's life. Errors: 404, 422 on `mobile`.
 */
export async function mobileCode(req: Request, res: Response) {
    const sent = await sendMobileChangeCode(req.user(), idParam(req, 'patient'), body(req), req.ip ?? null);
    flash(req, { otp_sent: sent });
    back(req, res);
}

const APP_OUTCOME: Record<AppOutcome, string> = {
    none: '',
    moved: ' اپ بیمار هم به شمارهٔ تازه رفت و دستگاه‌های قبلی خارج شدند.',
    unlinked: ' سرور اپلیکیشن در دسترس نبود؛ اتصال اپ قطع شد تا شمارهٔ قبلی به پرونده راه نداشته باشد. بعداً اپ را دوباره فعال کنید.',
};

/**
 * POST /patients/:patient/mobile `{ mobile, code }` (or `{ mobile, in_person: true }` where SMS is off) — «شماره عوض
 * شد», step two (decisions/0392). Errors: 404, 422 on `mobile`, `code` or `in_person`. Side effects: those of
 * `changePatientMobile` (the lab told, payment links cancelled, audit `patient.mobile_changed`).
 */
export async function mobileChange(req: Request, res: Response) {
    const b = body(req);
    const done = await changePatientMobile(req.user(), idParam(req, 'patient'), { mobile: b.mobile, code: b.code, in_person: b.in_person === true });
    flash(req, { success: `شمارهٔ بیمار عوض شد.${APP_OUTCOME[done.app]}${done.pay_links_cancelled ? ' لینک پرداختی که به شمارهٔ قبلی رفته بود لغو شد.' : ''}` });
    back(req, res);
}

export async function guardianStore(req: Request, res: Response) {
    await addGuardian(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'همراه بیمار اضافه شد.' });
    back(req, res);
}

export async function guardianDestroy(req: Request, res: Response) {
    await removeGuardian(req.user(), idParam(req, 'patient'), idParam(req, 'guardian'));
    back(req, res);
}

/** A file upload: the raw bytes in the body, kind and title in the query (JSON answer). */
export async function documentUpload(req: Request, res: Response) {
    const user = req.user();
    const id = await uploadDocument({ clinicId: user.clinic!.clinicId, userId: user.id, source: 'staff' }, idParam(req, 'patient'), { kind: queryStr(req, 'kind'), title: queryStr(req, 'title') || null, taken_on: queryStr(req, 'taken_on') || null, treatment_id: queryStr(req, 'treatment_id') || undefined, phase: queryStr(req, 'phase') || null, view: queryStr(req, 'view') || null }, req.body);
    res.json({ id });
}

export async function documentFileShow(req: Request, res: Response) {
    sendFile(res, await documentFile(clinicOf(req), idParam(req, 'document'), undefined, { original: queryStr(req, 'original') === '1', corrected: queryStr(req, 'corrected') === '1' }));
}

/** POST /documents/:document/correction/accept: show the corrected copy from now on (decisions/0070). Audited. */
export async function correctionAccept(req: Request, res: Response) {
    await acceptCorrection(req.user(), idParam(req, 'document'));
    flash(req, { success: 'نسخهٔ اصلاح‌شده جایگزین شد؛ فایل اصلی نگه داشته شد.' });
    back(req, res);
}

/** POST /documents/:document/correction/reject: keep showing the file as it arrived. Audited. */
export async function correctionReject(req: Request, res: Response) {
    await rejectCorrection(req.user(), idParam(req, 'document'));
    flash(req, { success: 'فایل اصلی نگه داشته شد.' });
    back(req, res);
}

export async function documentAccept(req: Request, res: Response) {
    await acceptDocument(req.user(), idParam(req, 'document'));
    flash(req, { success: 'مدرک تأیید شد.' });
    back(req, res);
}

/** PUT /documents/:document/annotations — replace a scan's rulers and notes (decisions/0119). Audited. */
export async function documentAnnotations(req: Request, res: Response) {
    await saveAnnotations(req.user(), idParam(req, 'document'), body(req));
    flash(req, { success: 'اندازه‌ها و یادداشت‌ها ذخیره شد.' });
    back(req, res);
}

export async function documentStore(req: Request, res: Response) {
    await recordDocument(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'مدرک ثبت شد.' });
    back(req, res);
}

/** Change a companion's details or rights (decisions/0200). */
export async function guardianUpdate(req: Request, res: Response) {
    await updateGuardian(req.user(), idParam(req, 'patient'), idParam(req, 'guardian'), body(req));
    back(req, res);
}

/** Close a general bundle (decisions/0199). */
export async function bundleClose(req: Request, res: Response) {
    await closeBundle(req.user(), idParam(req, 'bundle'), body(req));
    flash(req, { success: 'دورهٔ درمان بسته شد.' });
    back(req, res);
}

/** Reopen a closed bundle: managers only (decisions/0199). */
export async function bundleReopen(req: Request, res: Response) {
    await reopenBundle(req.user(), idParam(req, 'bundle'));
    flash(req, { success: 'دورهٔ درمان دوباره باز شد.' });
    back(req, res);
}

/** Rename a bundle, or back to its default title (decisions/0199). */
export async function bundleRename(req: Request, res: Response) {
    await renameBundle(req.user(), idParam(req, 'bundle'), body(req));
    back(req, res);
}

/** A doctor's request for a new document of a kind (decisions/0198). */
export async function documentRequest(req: Request, res: Response) {
    await requestNewDocument(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'درخواست نسخهٔ تازه ثبت شد.' });
    back(req, res);
}

/** GET /patients/:patient/cover-preview: the patient's insurance for a treatment about to start (decisions/0224). No side effects. */
export async function coverPreviewJson(req: Request, res: Response) {
    res.json(await coverPreview(req.user(), idParam(req, 'patient'), req.query));
}

/**
 * POST /patients/:patient/treatments: «شروع درمان» from the desk (the patient page or the consultation's page).
 * Input: startTreatment's fields, `app` to give the patient the app at once (decisions/0299). The doctor is required
 * and must be allowed for the treatment (guidedStart.ts); a zero price is confirmed (decisions/0295).
 * Result: the patient's file opened on the new treatment, whose «قدم بعدی» names what comes next.
 * Errors: 422 as startTreatment and on `clinician_id`. Side effects: as startTreatment; with `app`, the app access
 * (audit `app.attached`), kept out of the start's transaction: a refused app never undoes a started treatment.
 */
export async function treatmentStore(req: Request, res: Response) {
    const b = body(req);
    const patientId = idParam(req, 'patient');
    const user = req.user();
    // Another clinic's record answers 404 before any rule of the start is told (routePermissions.test.ts).
    if (!(await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicOf(req)).executeTakeFirst())) throw new HttpError(404);
    await assertStartDoctor(clinicOf(req), Number(b.service_id) || 0, Number(b.clinician_id) || null);
    // The whole body: startTreatment's schema keeps only its own fields (the care team and the national code were dropped before).
    // The desk confirms a zero price explicitly (decisions/0295).
    const treatmentId = await startTreatment(user, patientId, b, { askZeroPrice: true });
    const app = boolean(b.app) ? await appAtStart(req, patientId, Number(b.service_id)) : '';
    flash(req, { success: `${b.plan ? 'درمان شروع شد و برنامهٔ اقساط در «مالی» ثبت شد' : 'درمان شروع شد'}${app}.` });
    redirect(req, res, route('patients.show', { patient: patientId, file: 1, tab: `t${treatmentId}` }));
}

/**
 * «فعال کردن اپ و نمایش QR» at the start (decisions/0299; the app type comes from the treatment, decisions/0289, so
 * the new-patient form no longer asks it). Returns the words added to the flash: why it did not happen, or that it did.
 */
async function appAtStart(req: Request, patientId: number, serviceId: number): Promise<string> {
    if (!(await requestModules(req)).app) return '';
    const s = await db().selectFrom('services').select('app_treatment_type').where('id', '=', serviceId).where('clinic_id', '=', clinicOf(req)).executeTakeFirst();
    if (!s?.app_treatment_type) return '';
    try {
        await attachPatient(req.user(), patientId, { treatment_type: s.app_treatment_type });
        return '؛ اپلیکیشن بیمار فعال شد و QR اتصال در «اپلیکیشن و دستورها» است';
    } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        return `؛ اپلیکیشن فعال نشد: ${Object.values(e.errors)[0]}`;
    }
}

/** PUT /treatments/:treatment/team: who fills each role of a care-team treatment (decisions/0202). Audited `treatment.team_updated`. */
export async function treatmentTeam(req: Request, res: Response) {
    await updateTeam(req.user(), idParam(req, 'treatment'), body(req));
    flash(req, { success: 'تیم درمان ذخیره شد.' });
    back(req, res);
}

export async function treatmentStop(req: Request, res: Response) {
    await stopTreatment(req.user(), idParam(req, 'treatment'), String(body(req).reason ?? ''));
    flash(req, { success: 'درمان متوقف شد.' });
    back(req, res);
}

/** POST /stages/:stage/checklist: tick (`done` true) or untick one line of an open stage's checklist (decisions/0295). No audit. */
export async function stageChecklist(req: Request, res: Response) {
    await tickChecklist(req.user(), idParam(req, 'stage'), body(req));
    back(req, res);
}

export async function stageComplete(req: Request, res: Response) {
    const b = body(req);
    await completeStage(req.user(), idParam(req, 'stage'), String(b.outcome ?? ''), { reason: (b.reason as string | null) ?? null });
    flash(req, { success: 'مرحله ثبت شد.' });
    back(req, res);
}

export async function medicalUpdate(req: Request, res: Response) {
    await saveHistory(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'سابقه پزشکی ذخیره شد. پزشک باید دوباره آن را تأیید کند.' });
    back(req, res);
}

export async function medicalReview(req: Request, res: Response) {
    await reviewHistory(req.user(), idParam(req, 'patient'));
    flash(req, { success: 'سابقه پزشکی تأیید شد.' });
    back(req, res);
}

/** The patient's booking lock as the page shows it: its level and words, or null. */
async function lockNotice(clinicId: number, patientId: number) {
    const lock = await bookingLock(db(), clinicId, patientId, null);
    return lock && { level: lock.level, message: lockMessage(lock) };
}
