/**
 * «لابراتوار»: the doctor's ORTHO Lab cases and lab account in the clinic (phase 3, decisions/0034).
 * The lab's doctor panel sends doctors and secretaries here (`/lab`). Every handler is one call into
 * domain/lab/desk.ts or domain/lab/account.ts; all answer 404 when the clinic has no lab module.
 * Any staff member may open the desk (the lab lets a secretary see, write and ask; deciding and paying
 * stay with a clinician or the owner, checked here and again by the lab).
 */
import type { Request, Response } from 'express';
import { labModuleOn } from '../../domain/app/modules.js';
import { askSupport, buyPackage, deleteAddress, labAccount, labSettings, payByCard, saveAddress, savePreferences, useCredit } from '../../domain/lab/account.js';
import * as desk from '../../domain/lab/desk.js';
import { HttpError } from '../../lib/errors.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';

async function gate(req: Request) {
    if (!(await labModuleOn(clinicOf(req)))) throw new HttpError(404);
    desk.assertDeskUser(req.user());
    return desk.deskActor(req);
}

const done = (req: Request, res: Response, success: string) => {
    flash(req, { success });
    back(req, res);
};

/** GET /lab — where the lab's old doctor panel sends people: the case list. */
export async function home(req: Request, res: Response) {
    await gate(req);
    redirect(req, res, route('lab.cases'));
}

/** GET /lab/cases — the doctor's lab cases: waiting for them, drafts, in progress, finished. */
export async function cases(req: Request, res: Response) {
    const actor = await gate(req);
    await render(req, res, 'Lab/Cases', {
        cases: await desk.deskCases(actor),
        doctors: await desk.deskDoctors(clinicOf(req)),
        doctor: actor.doctorUserId,
    });
}

/** POST /lab/doctor — which of the clinic's doctors the desk works for (several clinicians). */
export async function pickDoctor(req: Request, res: Response) {
    await gate(req);
    await desk.pickDoctor(req, Number(body(req).doctor));
    redirect(req, res, route('lab.cases'));
}

/** GET /lab/cases/:case — one lab case as the doctor sees it (the lab marks its messages read). */
export async function show(req: Request, res: Response) {
    const actor = await gate(req);
    const data = await desk.deskCase(actor, idParam(req, 'case'));
    const canPay = !!req.user().clinic && (req.user().clinic!.isClinician || req.user().clinic!.role === 'owner');
    // The lab's card details only for those who may pay; a lab hiccup there must not hide the case.
    const card = canPay && data.billing?.invoices.some((i) => i.due_rials > 0) ? ((await labAccount(actor).catch(() => null))?.card ?? null) : null;
    await render(req, res, 'Lab/Case', { ...data, canPay, card });
}

export async function saveOrder(req: Request, res: Response) {
    await desk.saveOrder(await gate(req), idParam(req, 'case'), body(req));
    done(req, res, 'پیش‌نویس سفارش ذخیره شد.');
}

export async function submit(req: Request, res: Response) {
    await desk.submitCase(await gate(req), idParam(req, 'case'));
    done(req, res, 'سفارش برای لابراتوار ارسال شد.');
}

export async function destroy(req: Request, res: Response) {
    await desk.deleteDraft(await gate(req), idParam(req, 'case'));
    flash(req, { success: 'پیش‌نویس حذف شد.' });
    redirect(req, res, route('lab.cases'));
}

export async function message(req: Request, res: Response) {
    await desk.sendMessage(await gate(req), idParam(req, 'case'), body(req));
    done(req, res, 'پیام برای لابراتوار فرستاده شد.');
}

/** POST /lab/cases/:case/documents?name=&kind= — one file as the raw body (fetch), sent on to the lab. */
export async function upload(req: Request, res: Response) {
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    await desk.uploadDocument(await gate(req), idParam(req, 'case'), queryStr(req, 'name'), queryStr(req, 'kind') || null, data);
    res.json({ ok: true });
}

function sendRelayed(res: Response, f: { body: Buffer; mime: string; name: string; inline: boolean }) {
    res.set({
        'Content-Type': f.mime,
        'Content-Disposition': `${f.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'sandbox',
    }).send(f.body);
}

export async function document(req: Request, res: Response) {
    sendRelayed(res, await desk.deskDocument(await gate(req), idParam(req, 'case'), idParam(req, 'document')));
}

export async function destroyDocument(req: Request, res: Response) {
    await desk.deleteDocument(await gate(req), idParam(req, 'case'), idParam(req, 'document'));
    done(req, res, 'مدرک حذف شد.');
}

export async function recordsSupplied(req: Request, res: Response) {
    await desk.recordsSupplied(await gate(req), idParam(req, 'case'), body(req));
    done(req, res, 'به لابراتوار اطلاع داده شد.');
}

export async function revise(req: Request, res: Response) {
    await desk.revise(await gate(req), idParam(req, 'case'), body(req));
    done(req, res, 'درخواست اصلاح ثبت شد.');
}

export async function reorder(req: Request, res: Response) {
    const id = await desk.reorder(await gate(req), idParam(req, 'case'));
    flash(req, { success: 'سفارش تازه با پاسخ‌های سفارش قبلی ساخته شد. مدارک را بفرستید و ارسال کنید.' });
    redirect(req, res, route('lab.cases.show', id));
}

export async function unapprove(req: Request, res: Response) {
    await desk.unapprove(await gate(req), idParam(req, 'case'));
    done(req, res, 'طرح دوباره منتظر تصمیم شماست.');
}

const DECIDED: Record<string, string> = { approve: 'طرح درمان تأیید شد.', question: 'سؤال شما برای لابراتوار فرستاده شد.', revision: 'درخواست اصلاح طرح ثبت شد.', reject: 'رد طرح ثبت شد.' };

export async function decidePlan(req: Request, res: Response) {
    await desk.decidePlan(await gate(req), idParam(req, 'case'), idParam(req, 'plan'), body(req));
    done(req, res, DECIDED[String(body(req).decision)] ?? 'ثبت شد.');
}

export async function video(req: Request, res: Response) {
    sendRelayed(res, await desk.deskAnimation(await gate(req), idParam(req, 'case'), idParam(req, 'plan')));
}

export async function decideActions(req: Request, res: Response) {
    await desk.decideActions(await gate(req), idParam(req, 'case'), idParam(req, 'set'), body(req));
    done(req, res, DECIDED[String(body(req).decision)] ?? 'ثبت شد.');
}

export async function approveBatch(req: Request, res: Response) {
    await desk.approveBatch(await gate(req), idParam(req, 'case'), idParam(req, 'batch'));
    done(req, res, 'شروع ساخت بستهٔ بعدی تأیید شد.');
}

export async function requestDate(req: Request, res: Response) {
    await desk.requestBatchDate(await gate(req), idParam(req, 'case'), idParam(req, 'batch'), body(req));
    done(req, res, 'درخواست شما برای لابراتوار فرستاده شد.');
}

export async function delivered(req: Request, res: Response) {
    await desk.confirmDelivery(await gate(req), idParam(req, 'case'), idParam(req, 'shipment'));
    done(req, res, 'تحویل مرسوله ثبت شد.');
}

/** GET /lab/account — packages, addresses, preferences and support with the lab. */
export async function account(req: Request, res: Response) {
    const actor = await gate(req);
    await render(req, res, 'Lab/Account', { account: await labAccount(actor), settings: await labSettings(actor), cases: await desk.deskCases(actor).catch(() => []) });
}

export async function buy(req: Request, res: Response) {
    const actor = await gate(req);
    await buyPackage(req.user(), actor, body(req));
    flash(req, { success: 'صورت‌حساب بسته صادر شد. پس از پرداخت، بسته فعال می‌شود.' });
    redirect(req, res, route('lab.finance'));
}

/** POST /lab/invoices/:invoice/card?reference=&paid_on=&note= — the receipt file, if any, as the raw body. */
export async function card(req: Request, res: Response) {
    const actor = await gate(req);
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    await payByCard(req.user(), actor, idParam(req, 'invoice'), { reference: queryStr(req, 'reference'), paid_on: queryStr(req, 'paid_on'), note: queryStr(req, 'note') || null }, data.length ? { name: queryStr(req, 'name') || 'receipt', data } : null);
    flash(req, { success: 'رسید ثبت شد و پس از تأیید واحد مالی لابراتوار ثبت می‌شود.' });
    res.json({ ok: true });
}

export async function credit(req: Request, res: Response) {
    const actor = await gate(req);
    const applied = await useCredit(req.user(), actor, idParam(req, 'installment'));
    done(req, res, `${(applied / 10).toLocaleString('fa-IR')} تومان از اعتبار شما ثبت شد.`);
}

export async function storeAddress(req: Request, res: Response) {
    await saveAddress(await gate(req), null, body(req));
    done(req, res, 'نشانی ذخیره شد.');
}

export async function updateAddress(req: Request, res: Response) {
    await saveAddress(await gate(req), idParam(req, 'address'), body(req));
    done(req, res, 'نشانی ذخیره شد.');
}

export async function destroyAddress(req: Request, res: Response) {
    await deleteAddress(await gate(req), idParam(req, 'address'));
    done(req, res, 'نشانی حذف شد.');
}

export async function preferences(req: Request, res: Response) {
    const actor = await gate(req);
    await savePreferences(req.user(), actor, body(req));
    done(req, res, 'ترجیحات ذخیره شد.');
}

export async function support(req: Request, res: Response) {
    const by = await askSupport(await gate(req), body(req));
    done(req, res, by ? `درخواست شما به لابراتوار رسید؛ پاسخ تا ${new Date(by).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'short', timeStyle: 'short' })}.` : 'درخواست شما به لابراتوار رسید.');
}
