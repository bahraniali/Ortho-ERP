/**
 * Signing a contract, a consent or a contract's addendum with an SMS code (phase 4.4, decisions/0076), or by drawing
 * the signature on the clinic's tablet (decisions/0332), as the clinic's `signature.method` allows.
 *
 * The flow: reception shows the page (generated.ts) → «ارسال کد امضا» sends a six-digit code to the
 * patient's mobile, or a guardian's → the patient, having read the page, says or types the code →
 * the document is issued, locked, with the signature printed on it, into «مدارک» (and so into the
 * patient app).
 *
 * Rules:
 * - what is signed is exactly what was shown: the page's data is kept sealed with the request and
 *   its fingerprint; nothing is gathered again at signing;
 * - the code is never stored or logged, only its keyed hash; 15 minutes, 5 tries, a new request
 *   voids the older ones for the same page; a code is used once;
 * - the code goes only to the patient's own mobile or a guardian's on file; a patient under 18 signs
 *   through a guardian unless the clinic allows otherwise (`signature.minor_signer`, decisions/0173);
 * - the message goes through the clinic's wallet in Ortho Core (decisions/0008), so SMS must be
 *   connected (the phase's gate);
 * - an addendum never changes the contract: it is its own signed document that names it;
 * - a tablet signature is drawn in front of the desk by the patient or a guardian on file (a mobile is not needed);
 *   the drawing is printed on the page and kept with it, sealed.
 * Never: issue a signed template without a matching code or a drawing; send a code to a number not on file.
 */
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { db, transaction } from '../../db/index.js';
import { blindIndex, open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { localDate } from '../../lib/time.js';
import { policy } from '../policies/policies.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { CoreApiError, sendClinicMessage } from '../messaging/core.js';
import { onContractSigned } from '../payments/contractCharge.js';
import { assertConsentBeforeContract, CONSENT_TEMPLATE, onConsentSigned } from '../payments/insuranceChoice.js';
import { recordCitations } from '../payments/incentives.js';
import { gather, isSigned, issuedPage, storeIssued, type Issued } from './generated.js';
import { afterConditionChange } from '../services/conditionTasks.js';

const VALID_MINUTES = 15;
const MAX_TRIES = 5;

/** A mobile as the page prints it: the last four digits only. */
export const masked = (mobile: string) => `${mobile.slice(0, 4)}•••${mobile.slice(-4)}`;

/** A drawn signature: a PNG data URL, 300 KB at most (far above a signature's size; it keeps the page small). */
const drawingSchema = z.string({ required_error: 'امضا کنید.' }).max(300_000, 'امضا بیش از اندازه بزرگ است.').regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/, 'امضا کنید.');

const codeHash = (requestId: number, code: string) => blindIndex(`signature:${requestId}:${code}`)!;

/** Under 18 on `today`; false when the birth date is unknown (the desk is not stopped by a missing date). */
export function isMinor(birthDate: string | null, today = localDate()): boolean {
    if (!birthDate) return false;
    const [y, m, d] = today.split('-').map(Number);
    return birthDate > `${y - 18}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * The people who may sign: the patient and each guardian on file, with their mobile when there is one (a code needs
 * it, the tablet does not). A patient under 18 is left out while the clinic's `signature.minor_signer` is «فقط ولی»
 * (decisions/0173); `minor` says so, for the page to explain an empty list.
 */
export async function signersOf(clinicId: number, patientId: number) {
    const p = await db().selectFrom('patients').select(['first_name', 'last_name', 'mobile', 'birth_date']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    const guardians = await db().selectFrom('guardians').select(['id', 'name', 'mobile', 'relation']).where('patient_id', '=', patientId).orderBy('id').execute();
    const minor = isMinor(p.birth_date) && (await policy(clinicId, 'signature.minor_signer')) === 'guardian';
    const signers = [
        ...(!minor ? [{ key: 'patient', name: `${p.first_name} ${p.last_name}`, relation: null as string | null, mobile: p.mobile || null }] : []),
        ...guardians.map((g) => ({ key: `guardian:${g.id}`, name: g.name, relation: g.relation ?? 'ولی', mobile: g.mobile || null })),
    ];
    return Object.assign(signers, { minor });
}

type Way = 'sms' | 'tablet';

/**
 * The page to sign and who may sign it, once the clinic's `signature.method` allows this way. Errors: 404 another
 * clinic's patient; 422 a way the clinic does not use, a template that is not signed, a page generated.ts refuses, or a
 * contract whose insurance consent is not signed yet.
 */
async function pageToSign(user: AuthUser, patientId: number, input: unknown, way: Way) {
    const clinicId = user.clinic!.clinicId;
    const signers = await signersOf(clinicId, patientId);
    const method = await policy(clinicId, 'signature.method');
    if (method !== 'both' && method !== way) throw ValidationError.of('signer', way === 'sms' ? 'مطب امضا را روی تبلت مطب می‌گیرد، نه با کد پیامکی.' : 'مطب امضا را فقط با کد پیامکی می‌گیرد.');
    const data = await gather(user, patientId, input);
    if (!isSigned(data.template)) throw ValidationError.of('template', 'این سند امضای بیمار نمی‌خواهد؛ آن را مستقیم صادر کنید.');
    // The difference above the insurer's tariff is owed only after its own consent (decisions/0224).
    if (data.source.type === 'treatment' && data.template.split('@')[0] === 'treatment_contract') await assertConsentBeforeContract(clinicId, data.source.id);
    return { data, signers };
}

/** The signer the input names (`patient` or `guardian:<id>`); 422 `signer` for anyone else. */
function pickSigner(signers: Awaited<ReturnType<typeof signersOf>>, input: unknown) {
    const { signer: key } = parse(z.object({ signer: z.string().min(1, 'امضاکننده را انتخاب کنید.') }), input);
    const signer = signers.find((s) => s.key === key);
    if (!signer) throw ValidationError.of('signer', key === 'patient' && signers.minor ? 'بیمار زیر ۱۸ سال است؛ ولی او امضا می‌کند.' : 'امضاکننده را انتخاب کنید.');
    return signer;
}

/**
 * Show the page and send the code. Input: the page's request (template, source_id, text) and
 * `signer` (`patient` or `guardian:<id>`). Result: the request's id and where the code went
 * (masked). Errors: 404 another clinic's patient; 422 a template that is not signed, a page
 * generated.ts refuses, a contract whose insurance consent is not signed yet, an unknown signer, or SMS not connected or refused (field `signer`).
 * Side effects: an SMS from the clinic's wallet; older open requests for the same page cancelled;
 * audit `signature.requested`.
 */
export async function requestSignature(user: AuthUser, patientId: number, input: unknown): Promise<{ id: number; sent_to: string }> {
    const clinicId = user.clinic!.clinicId;
    const { data, signers } = await pageToSign(user, patientId, input, 'sms');
    const signer = pickSigner(signers, input);
    if (!signer.mobile) throw ValidationError.of('signer', `برای ${signer.name} شمارهٔ همراهی ثبت نشده است؛ روی تبلت مطب امضا کند یا شماره را در پرونده بنویسید.`);
    const mobile = signer.mobile;
    const code = String(randomInt(100000, 1000000));
    const page = await issuedPage(clinicId, data);
    const id = await transaction(async (tx) => {
        // A new code voids the older ones for the same page.
        await tx.updateTable('signature_requests').set({ status: 'cancelled' }).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('template', '=', data.template).where('status', '=', 'sent').execute();
        const r = await tx
            .insertInto('signature_requests')
            .values({ clinic_id: clinicId, patient_id: patientId, template: data.template, data: seal(JSON.stringify(data))!, page_hash: createHash('sha256').update(page).digest('hex'), signer_name: signer.name, signer_mobile: mobile, signer_relation: signer.relation, code_hash: '-', expires_at: new Date(Date.now() + VALID_MINUTES * 60_000), created_by: user.id })
            .executeTakeFirstOrThrow();
        const requestId = Number(r.insertId);
        await tx.updateTable('signature_requests').set({ code_hash: codeHash(requestId, code) }).where('id', '=', requestId).execute();
        return requestId;
    });
    const clinic = await db().selectFrom('clinics').select('name').where('id', '=', clinicId).executeTakeFirstOrThrow();
    try {
        await sendClinicMessage(clinicId, { to: mobile, key: `signature-${id}`, channel: 'sms', urgent: true, text: `${clinic.name}\nکد امضای «${data.content.title}»: ${code}\nبا گفتن این کد، متنی را که در مطب خواندید امضا می‌کنید. اعتبار: ${VALID_MINUTES} دقیقه.` });
    } catch (e) {
        await db().updateTable('signature_requests').set({ status: 'cancelled' }).where('id', '=', id).execute();
        if (e instanceof ValidationError) throw ValidationError.of('signer', 'پیامک مطب وصل نیست؛ کیف پول پیام‌رسانی را در تنظیمات وصل کنید.');
        if (e instanceof CoreApiError) throw ValidationError.of('signer', 'پیامک ارسال نشد. موجودی کیف پول پیام‌رسانی را بررسی کنید یا کمی بعد دوباره بفرستید.');
        throw e;
    }
    await audit('signature.requested', { type: 'patient', id: patientId }, { request: id, template: data.template, signer: signer.relation ?? 'patient' });
    return { id, sent_to: masked(mobile) };
}

/**
 * The code the patient gave: issue the document with the signature on it. Result: the document's
 * id. Errors: 404 another clinic's request; 422 (field `code`) a wrong code, too many tries, an
 * expired, cancelled or already used request. Side effects: the locked document (generated.ts);
 * a treatment contract activates and charges the treatment's waiting plans (contractCharge.ts), and so
 * does an insurance consent where the clinic charges without a contract (insuranceChoice.ts);
 * audit `document.signed`; a wrong code counts a try.
 */
export async function confirmSignature(user: AuthUser, requestId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const exists = await db().selectFrom('signature_requests').select('id').where('id', '=', requestId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!exists) throw new HttpError(404);
    const { code } = parse(z.object({ code: z.string().transform((v) => latinDigits(v).replace(/\s/g, '')).pipe(z.string().regex(/^\d{6}$/, 'کد شش‌رقمی را بنویسید.')) }), input);
    const outcome = await transaction(async (tx) => {
        const r = await tx.selectFrom('signature_requests').selectAll().where('id', '=', requestId).forUpdate().executeTakeFirstOrThrow();
        if (r.status !== 'sent') return { error: r.status === 'signed' ? 'این سند قبلاً امضا شده است.' : 'این کد دیگر معتبر نیست؛ کد تازه بفرستید.' };
        if (r.expires_at.getTime() < Date.now()) {
            await tx.updateTable('signature_requests').set({ status: 'expired' }).where('id', '=', r.id).execute();
            return { error: 'کد منقضی شده است؛ کد تازه بفرستید.' };
        }
        const right = timingSafeEqual(Buffer.from(codeHash(r.id, code)), Buffer.from(r.code_hash));
        if (!right) {
            const tries = r.attempts + 1;
            await tx.updateTable('signature_requests').set({ attempts: tries, ...(tries >= MAX_TRIES ? { status: 'cancelled' } : {}) }).where('id', '=', r.id).execute();
            return { error: tries >= MAX_TRIES ? 'کد چند بار اشتباه وارد شد؛ کد تازه بفرستید.' : 'کد درست نیست.' };
        }
        await tx.updateTable('signature_requests').set({ status: 'signing' }).where('id', '=', r.id).execute();
        return { request: r };
    });
    if ('error' in outcome) throw ValidationError.of('code', outcome.error!);
    const r = outcome.request;
    const data = JSON.parse(open(r.data)!) as Issued;
    const signedAt = new Date();
    let documentId: number;
    try {
        documentId = await storeIssued(user, r.patient_id, { ...data, signature: { method: 'sms', name: r.signer_name, relation: r.signer_relation, mobile: masked(r.signer_mobile), signed_at: signedAt.toISOString(), request: r.id } });
    } catch (e) {
        // Storing failed (storage full, Core down): the right code stays usable for another try.
        await db().updateTable('signature_requests').set({ status: 'sent' }).where('id', '=', r.id).execute();
        throw e;
    }
    await afterSigned(user, 'sms', r, data, documentId, signedAt);
    return documentId;
}

/**
 * The patient or a guardian signs on the clinic's tablet: the page is issued with the drawing on it. Input: the page's
 * request (template, source_id, text), `signer` (`patient` or `guardian:<id>`) and `drawing` (a PNG data URL).
 * Result: the document's id. Errors: 404 another clinic's patient; 422 as pageToSign, an unknown signer or no drawing.
 * Side effects: the locked document and what a signature sets off (as confirmSignature); audit `document.signed`.
 */
export async function signOnTablet(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const { data, signers } = await pageToSign(user, patientId, input, 'tablet');
    const signer = pickSigner(signers, input);
    const { drawing } = parse(z.object({ drawing: drawingSchema }), input);
    const page = await issuedPage(clinicId, data);
    const signedAt = new Date();
    const r = await transaction(async (tx) => {
        // A code still open for the same page is not needed any more.
        await tx.updateTable('signature_requests').set({ status: 'cancelled' }).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('template', '=', data.template).where('status', '=', 'sent').execute();
        const row = { clinic_id: clinicId, patient_id: patientId, template: data.template, method: 'tablet', data: seal(JSON.stringify(data))!, page_hash: createHash('sha256').update(page).digest('hex'), signer_name: signer.name, signer_mobile: signer.mobile ?? '', signer_relation: signer.relation, code_hash: '-', status: 'signing', expires_at: signedAt, created_by: user.id };
        const id = Number((await tx.insertInto('signature_requests').values(row).executeTakeFirstOrThrow()).insertId);
        return { ...row, id };
    });
    let documentId: number;
    try {
        documentId = await storeIssued(user, patientId, { ...data, signature: { method: 'tablet', image: drawing, name: signer.name, relation: signer.relation, mobile: signer.mobile ? masked(signer.mobile) : '', signed_at: signedAt.toISOString(), request: r.id } });
    } catch (e) {
        await db().updateTable('signature_requests').set({ status: 'cancelled' }).where('id', '=', r.id).execute();
        throw e;
    }
    await afterSigned(user, 'tablet', r, data, documentId, signedAt);
    return documentId;
}

/** What a signature sets off, whichever way it was given: the request closes, the treatment moves on, the cited rules apply. */
async function afterSigned(user: AuthUser, method: Way, r: { id: number; clinic_id: number; patient_id: number; template: string; page_hash: string }, data: Issued, documentId: number, signedAt: Date): Promise<void> {
    await transaction(async (tx) => {
        await tx.updateTable('signature_requests').set({ status: 'signed', signed_at: signedAt, document_id: documentId }).where('id', '=', r.id).execute();
        // The treatment's plan becomes owed only now (decisions/0171).
        const signedTemplate = r.template.split('@')[0];
        if (data.source.type === 'treatment' && signedTemplate === 'treatment_contract') await onContractSigned(tx, r.clinic_id, data.source.id, user.id);
        // Where the clinic charges without a contract, the consent to the insurance difference is what makes it owed (decisions/0224).
        if (data.source.type === 'treatment' && signedTemplate === CONSENT_TEMPLATE) await onConsentSigned(tx, r.clinic_id, data.source.id, user.id);
        // The signed plan or contract (and a guardian's signature) may meet the treatment's conditions: the contract
        // stage closes itself and their tasks close (decisions/0297).
        await afterConditionChange(tx, r.clinic_id, r.patient_id, user.id);
    });
    // The penalty and reward rules the page cited apply to this patient from now (decisions/0080).
    await recordCitations(r.clinic_id, r.patient_id, documentId, data.content.incentives);
    await audit('document.signed', { type: 'patient', id: r.patient_id }, { request: r.id, document: documentId, template: r.template, page_hash: r.page_hash, method });
}
