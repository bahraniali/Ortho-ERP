import type { Request, Response } from 'express';
import { audit } from '../../domain/audit/audit.js';
import { lab } from '../../domain/lab/client.js';
import { labStream } from '../../domain/lab/stream.js';
import { ValidationError } from '../../lib/errors.js';
import { back, expectsJson, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, queryStr } from '../support.js';
import { appActor, INCIDENT_KINDS, labCall, labPatients, TREATMENT_LABELS } from './appSupport.js';

/** The clinic's chat with its patients (messages live in the lab), the badges and the live event proxy. */

export const READY_REPLIES = [
    'سلام، پیام شما را دیدیم؛ به‌زودی پاسخ می‌دهیم.',
    'لطفاً برای بررسی حضوری با مطب تماس بگیرید تا نوبت بدهیم.',
    'این حالت در روزهای اول طبیعی است؛ اگر تا ۴۸ ساعت ادامه داشت خبر بدهید.',
    'لطفاً یک عکس از ناحیه بفرستید تا دقیق‌تر بررسی کنیم.',
    'الاینر را طبق برنامه ادامه دهید و حداقل ۲۲ ساعت در روز استفاده کنید.',
];

export async function index(req: Request, res: Response) {
    const patients = await labPatients(await appActor(req));
    const conversations = patients
        .map((p) => ({
            account_id: p.account_id,
            clinic_patient_id: p.clinic_patient_id,
            name: p.name,
            treatment: TREATMENT_LABELS[p.treatment_type] ?? p.treatment_type,
            unread: p.unread_messages ?? 0,
            last_message_at: p.last_message_at ?? p.last_seen_at ?? null,
            last_message: p.last_message ?? null,
        }))
        .sort((a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''));
    const account = Number(queryStr(req, 'account')) || null;
    await render(req, res, 'App/Inbox', { conversations, replies: READY_REPLIES, account });
}

export async function thread(req: Request, res: Response) {
    const account = idParam(req, 'account');
    const after = Number(queryStr(req, 'after')) || 0;
    const a = await appActor(req);
    const messages = await labCall(() => lab(a).get(`/patients/${account}/messages${after ? `?after=${after}` : ''}`));
    // A patient's chat is part of their record: opening it is audited like opening the record (decisions/0046).
    // `after` is the page's own polling of an open chat, not a new look.
    if (!after) await audit('app.chat.viewed', { type: 'app_account', id: account });
    res.json(messages);
}

export async function send(req: Request, res: Response) {
    const account = idParam(req, 'account');
    const text = String(body(req).body ?? '').trim();
    if (!text) throw ValidationError.of('body', 'متن پیام را بنویسید.');
    if (text.length > 2000) throw ValidationError.of('body', 'پیام طولانی است (حداکثر ۲۰۰۰ نویسه).');
    const a = await appActor(req);
    const out = await labCall(() => lab(a).post<{ message: unknown }>(`/patients/${account}/messages`, { body: text }));
    await labCall(() => lab(a).put(`/patients/${account}/messages/read`)).catch(() => undefined);
    if (expectsJson(req)) return void res.json(out);
    flash(req, { success: 'پیام فرستاده شد.' });
    back(req, res);
}

export async function read(req: Request, res: Response) {
    const account = idParam(req, 'account');
    const a = await appActor(req);
    await labCall(() => lab(a).put(`/patients/${account}/messages/read`));
    if (expectsJson(req)) return void res.json({ ok: true });
    back(req, res);
}

/** Counts for the navigation badges. */
export async function badges(req: Request, res: Response) {
    const a = await appActor(req);
    const [patients, incidents, sets] = await Promise.all([
        labPatients(a),
        labCall(() => lab(a).get<{ incidents: Array<{ status: string }> }>('/incidents?status=open')),
        labCall(() => lab(a).get<{ sets: Array<{ review: string | null }> }>('/photos/sets')),
    ]);
    res.json({
        unread: patients.reduce((n, p) => n + (p.unread_messages ?? 0), 0),
        incidents: incidents.incidents.filter((i) => i.status !== 'closed').length,
        photos: sets.sets.filter((s) => !s.review).length,
        kinds: INCIDENT_KINDS,
    });
}

const sleep = (ms: number, signal: { open: boolean }) =>
    new Promise<void>((r) => {
        const t = setInterval(() => {
            if (!signal.open) {
                clearInterval(t);
                r();
            }
        }, 100);
        setTimeout(() => {
            clearInterval(t);
            r();
        }, ms);
    });

/**
 * The lab's `/events` stream for this clinic, behind the staff session. Passes `after` (or the
 * browser's Last-Event-ID) through, reopens the upstream stream when it drops while the browser is
 * still listening, and remembers the last id seen so nothing is replayed twice.
 */
export async function events(req: Request, res: Response) {
    const a = await appActor(req);
    let after = queryStr(req, 'after') || (req.get('Last-Event-ID') ?? '').trim();
    res.status(200).set({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.flushHeaders();
    res.write('retry: 3000\n\n');
    const state = { open: true };
    let current: Awaited<ReturnType<typeof labStream>> | null = null;
    const stop = () => {
        state.open = false;
        current?.close();
    };
    req.on('close', stop);
    res.on('close', stop);
    let tail = '';
    while (state.open) {
        try {
            current = await labStream(a, `/events${after ? `?after=${encodeURIComponent(after)}` : ''}`);
            for await (const chunk of current.chunks) {
                if (!state.open) break;
                res.write(chunk);
                tail = (tail + chunk).slice(-4096);
                const ids = [...tail.matchAll(/(?:^|\n)id: ?([^\n]+)\n/g)];
                if (ids.length) after = ids[ids.length - 1][1].trim();
            }
        } catch {
            // upstream unreachable: wait and try again while the browser is still connected
        }
        current = null;
        if (state.open) await sleep(3000, state);
    }
    res.end();
}
