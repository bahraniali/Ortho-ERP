/**
 * «نامه و ارجاع» (phase 6, decisions/0086): letters about a patient and the clinic's templates.
 * The routes need `clinical.draft` (sending also `clinical.sign`, checked in domain/letters) and the
 * templates `settings.manage`; every rule lives in domain/letters.
 */
import { libraryUse } from '../../domain/services/links.js';
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { deskCode, letterLink } from '../../domain/letters/access.js';
import { attachable, cancelLetter, createLetter, createLettersFromWork, LETTER_STATUSES, letterList, letterView, sendLetter, updateDraft, updateRequest } from '../../domain/letters/letters.js';
import { colleagueReadBack, colleagueReply, isAddressee, openedByColleague } from '../../domain/letters/internal.js';
import { CLEARANCE_OUTCOMES, CLEARANCE_POINTS, closeLetter } from '../../domain/letters/replies.js';
import { REQUEST_ACTIONS, REQUEST_SPECIALTIES, WORK_TEMPLATES } from '../../domain/letters/requests.js';
import { renderLetter } from '../../domain/letters/render.js';
import { printFrame } from '../../domain/clinic/appearance.js';
import { clinicTemplates, PURPOSES, RECIPIENT_KINDS, REPLY_KINDS, saveTemplate, TEMPLATE_WORDS } from '../../domain/letters/templates.js';
import { clinicKinds } from '../../domain/patients/documentKinds.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';
import { sendFile } from './portal.js';

/** Active staff of the clinic, doctors marked, for the recipient and signer pickers. */
const staffOf = (clinicId: number) => db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name', 's.is_clinician']).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 1).orderBy('u.name').execute();

/** GET /letters: the clinic's letters, by status. */
export async function index(req: Request, res: Response) {
    const status = queryStr(req, 'status');
    const mine = queryStr(req, 'mine') === '1';
    const staffId = req.user().clinic!.staffId;
    await render(req, res, 'Letters/Index', { letters: await letterList(clinicOf(req), { status, ...(mine && staffId ? { toStaffId: staffId } : {}) }), statuses: LETTER_STATUSES, status, mine });
}

/**
 * POST /patients/:patient/letters: a new draft from a template, or with `items` the drafts the requested
 * work needs, one per specialty (decisions/0201); then the first one's page. Audited `letter.created`.
 */
export async function store(req: Request, res: Response) {
    const input = body(req) as { items?: unknown };
    const ids = input.items !== undefined ? await createLettersFromWork(req.user(), idParam(req, 'patient'), input) : [await createLetter(req.user(), idParam(req, 'patient'), input)];
    if (ids.length > 1) flash(req, { success: `${ids.length.toLocaleString('fa-IR')} نامه ساخته شد، هر تخصص یک نامه؛ بقیه در «نامه‌ها» و پروندهٔ بیمار است.` });
    redirect(req, res, route('letters.show', ids[0]));
}

/**
 * GET /letters/:letter: the letter, editable while a draft; for the colleague it is addressed to, the
 * read-back and reply forms (decisions/0091). Audited `patient.viewed`; the colleague's first view
 * also `letter.opened`.
 */
export async function show(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await openedByColleague(req.user(), idParam(req, 'letter'));
    const letter = await letterView(req.user(), idParam(req, 'letter'));
    const draft = letter.status === 'draft';
    const addressee = isAddressee(req.user(), letter);
    await render(req, res, 'Letters/Show', {
        letter,
        documents: draft ? await attachable(clinicId, letter.patient.id) : [],
        staff: draft ? (await staffOf(clinicId)).map((s) => ({ id: s.id, name: s.name, clinician: !!s.is_clinician })) : [],
        request_actions: draft ? REQUEST_ACTIONS : [],
        request_specialties: REQUEST_SPECIALTIES,
        can_send: req.user().can('clinical.sign') && letter.clinician?.id === req.user().clinic!.staffId,
        link: letter.sent?.method === 'link' ? await letterLink(req.user(), letter.id) : null,
        addressee,
        read_back_teeth: addressee && letter.requires_ack && !letter.acknowledged ? letter.request.teeth.length : null,
        reply_choices: addressee && letter.reply_kind !== 'none' && !letter.reply && letter.status !== 'closed' ? { kind: letter.reply_kind, outcomes: CLEARANCE_OUTCOMES, points: CLEARANCE_POINTS } : null,
    });
}

/** PUT /letters/:letter: change a draft. Audited `letter.updated`. */
export async function update(req: Request, res: Response) {
    await updateDraft(req.user(), idParam(req, 'letter'), body(req));
    flash(req, { success: 'پیش‌نویس ذخیره شد.' });
    back(req, res);
}

/** PUT /letters/:letter/request: set the draft's request block (decisions/0087). Audited `letter.updated`. */
export async function request(req: Request, res: Response) {
    await updateRequest(req.user(), idParam(req, 'letter'), body(req));
    flash(req, { success: 'درخواست ذخیره شد.' });
    back(req, res);
}

/**
 * POST /letters/:letter/send: lock and send, printed (`method: print`) or by a secure link (`link`,
 * decisions/0088, texted to the recipient when the clinic's SMS works). Audited `letter.sent`.
 */
export async function send(req: Request, res: Response) {
    const r = await sendLetter(req.user(), idParam(req, 'letter'), body(req));
    const how = r.link ? (r.sms ? ' پیوند به گیرنده پیامک شد.' : ' پیوند را از همین صفحه برای گیرنده بفرستید.') : '';
    flash(req, { success: `نامه ارسال شد و دیگر تغییر نمی‌کند.${how}` });
    back(req, res);
}

/** POST /letters/:letter/access-code: a one-time code to read out to the recipient, shown once. Audited `letter.code_given`. */
export async function accessCode(req: Request, res: Response) {
    flash(req, { letter_code: await deskCode(req.user(), idParam(req, 'letter')) });
    back(req, res);
}

/** POST /letters/:letter/close: close a sent letter; one still waiting for its reply needs a `reason` (decisions/0089). Audited `letter.closed`. */
export async function close(req: Request, res: Response) {
    await closeLetter(req.user(), idParam(req, 'letter'), body(req));
    flash(req, { success: 'نامه بسته شد.' });
    back(req, res);
}

/** POST /letters/:letter/read-back: the addressed colleague's read-back (decisions/0091). Audited `letter.acknowledged`. */
export async function readBack(req: Request, res: Response) {
    await colleagueReadBack(req.user(), idParam(req, 'letter'), body(req));
    flash(req, { success: 'تأیید شما ثبت شد.' });
    back(req, res);
}

/** POST /letters/:letter/reply: the addressed colleague's reply (decisions/0091). Audited `letter.answered`. */
export async function reply(req: Request, res: Response) {
    await colleagueReply(req.user(), idParam(req, 'letter'), body(req));
    flash(req, { success: 'پاسخ شما ثبت شد.' });
    back(req, res);
}

/** POST /letters/:letter/cancel: cancel a draft. Audited `letter.cancelled`. */
export async function cancel(req: Request, res: Response) {
    await cancelLetter(req.user(), idParam(req, 'letter'));
    flash(req, { success: 'پیش‌نویس لغو شد.' });
    back(req, res);
}

/** GET /letters/:letter/print: the printable page, in a sandbox. Audited `patient.viewed`. */
export async function print(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const letter = await letterView(req.user(), idParam(req, 'letter'));
    const frame = await printFrame(clinicId, { doctor: letter.clinician?.id });
    sendFile(res, { body: Buffer.from(renderLetter(letter, frame), 'utf8'), mime: 'text/html', name: `letter-${letter.id}.html` });
}

/** GET /settings/letter-templates: the clinic's templates and the choices a template takes. */
export async function templates(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const kinds = (await clinicKinds(clinicId)).filter((k) => !k.hidden);
    await render(req, res, 'Settings/LetterTemplates', {
        templates: await clinicTemplates(clinicId),
        purposes: PURPOSES,
        recipient_kinds: RECIPIENT_KINDS,
        reply_kinds: REPLY_KINDS,
        placeholders: TEMPLATE_WORDS,
        kinds: kinds.map((k) => ({ code: k.code, label: k.label })),
        // «استفاده در» (decisions/0211): the treatments that suggest each template; work letters are never linked.
        used_in: (await libraryUse(clinicId)).letters,
        work_codes: WORK_TEMPLATES,
    });
}

/** PUT /settings/letter-templates: save a new version of the template `code`, or a new template without one. Audited. */
export async function saveTemplateRoute(req: Request, res: Response) {
    const { code, ...definition } = body(req);
    const r = await saveTemplate(req.user(), typeof code === 'string' && code ? code : null, definition);
    flash(req, { success: `الگو ذخیره شد (نسخهٔ ${r.version.toLocaleString('fa-IR')}).` });
    back(req, res);
}
