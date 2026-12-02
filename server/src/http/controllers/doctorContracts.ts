import type { Request, Response } from 'express';
import { attachContractFile, contractFile, DOCTOR_ADVANCE_KINDS, DOCTOR_PAY_METHODS, giveDoctorAdvance, paySettlement, saveDoctorContract, settlementStatement, voidDoctorAdvance } from '../../domain/payments/doctorContracts.js';
import { TAX_MODES } from '../../domain/payments/doctorTerms.js';
import { HttpError } from '../../lib/errors.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';
import { sendFile } from './portal.js';

/**
 * «قرارداد پزشک» (decisions/0339): doctors' contracts and their signed files, advances and charges, the settlement
 * statement and its payments, for finance (`payments.adjust`, routes.ts); a doctor reads their own statement. Every rule
 * lives in domain/payments/doctorContracts.ts.
 */

/** POST /earnings/contracts: a new contract term of a doctor. Result: `{ id }` (the page then uploads the file). Audited `doctor_contract.saved`. */
export async function store(req: Request, res: Response) {
    res.json({ id: await saveDoctorContract(req.user(), null, body(req)) });
}

/** PUT /earnings/contracts/:doctor_contract: change a contract term. Result: `{ id }`. Audited `doctor_contract.saved`. */
export async function update(req: Request, res: Response) {
    res.json({ id: await saveDoctorContract(req.user(), idParam(req, 'doctor_contract'), body(req)) });
}

/** POST /earnings/contracts/:doctor_contract/file: the signed contract's photo or PDF (raw body). Audited `doctor_contract.file`. */
export async function upload(req: Request, res: Response) {
    await attachContractFile(req.user(), idParam(req, 'doctor_contract'), req.body);
    res.json({ ok: true });
}

/** GET /earnings/contracts/:doctor_contract/file: the signed contract, never cached. */
export async function file(req: Request, res: Response) {
    sendFile(res, await contractFile(clinicOf(req), idParam(req, 'doctor_contract')));
}

/** POST /earnings/advances: money given to a doctor ahead, or a charge they owe. Audited `doctor_advance.given`. */
export async function giveAdvance(req: Request, res: Response) {
    await giveDoctorAdvance(req.user(), body(req));
    flash(req, { success: 'ثبت شد؛ از تسویه‌های بعدی پزشک کم می‌شود.' });
    back(req, res);
}

/** POST /earnings/advances/:doctor_advance/void: void one recorded by mistake. Audited `doctor_advance.voided`. */
export async function voidAdvance(req: Request, res: Response) {
    await voidDoctorAdvance(req.user(), idParam(req, 'doctor_advance'));
    flash(req, { success: 'باطل شد.' });
    back(req, res);
}

const statementProps = { methods: DOCTOR_PAY_METHODS, tax_modes: TAX_MODES, advance_kinds: DOCTOR_ADVANCE_KINDS };

/** GET /earnings/settlements/:earning_settlement: the settlement statement, its payments and the payment form. */
export async function show(req: Request, res: Response) {
    await render(req, res, 'Earnings/Statement', { statement: await settlementStatement(clinicOf(req), idParam(req, 'earning_settlement')), manage: true, ...statementProps });
}

/** GET /earnings/mine/settlements/:earning_settlement: a provider's own statement, read only; 404 for anyone else's. */
export async function mineShow(req: Request, res: Response) {
    const m = req.user().clinic!;
    if (!m.isProvider) throw new HttpError(403);
    await render(req, res, 'Earnings/Statement', { statement: await settlementStatement(m.clinicId, idParam(req, 'earning_settlement'), m.staffId), manage: false, ...statementProps });
}

/** POST /earnings/settlements/:earning_settlement/payments: a payment of the settlement's net. Audited `earning.paid`. */
export async function pay(req: Request, res: Response) {
    await paySettlement(req.user(), idParam(req, 'earning_settlement'), body(req));
    flash(req, { success: 'پرداخت ثبت شد.' });
    back(req, res);
}
