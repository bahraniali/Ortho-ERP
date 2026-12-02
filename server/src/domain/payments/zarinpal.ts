/**
 * ZarinPal payment gateway (REST v4). Amounts are in rials, as everywhere in the app. The
 * 'fake' driver, for development and tests, sends the patient straight back as paid.
 */
import { randomBytes } from 'node:crypto';
import { config } from '../../config.js';
import { logger } from '../../lib/logger.js';

/** Where to send the patient to pay, and the gateway's reference for the payment. */
export interface StartResult {
    authority: string;
    url: string;
}
export interface VerifyResult {
    ok: boolean;
    refId: string | null;
    cardPan: string | null;
    code: number;
}

const host = () => (config.zarinpalSandbox ? 'https://sandbox.zarinpal.com' : 'https://payment.zarinpal.com');

async function call(path: string, body: Record<string, unknown>): Promise<{ data?: Record<string, unknown> | unknown[]; errors?: unknown }> {
    const res = await fetch(host() + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
    });
    return (await res.json().catch(() => ({}))) as { data?: Record<string, unknown>; errors?: unknown };
}

export async function startPayment(o: { merchant: string; amountRial: number; description: string; callbackUrl: string; mobile?: string | null }): Promise<StartResult | null> {
    if (config.paymentDriver === 'fake') {
        const authority = 'FAKE' + randomBytes(16).toString('hex');
        return { authority, url: `${o.callbackUrl}?Authority=${authority}&Status=OK` };
    }
    try {
        const r = await call('/pg/v4/payment/request.json', {
            merchant_id: o.merchant,
            amount: o.amountRial,
            description: o.description.slice(0, 250),
            callback_url: o.callbackUrl,
            metadata: o.mobile ? { mobile: o.mobile } : undefined,
        });
        const data = r.data as { code?: number; authority?: string } | undefined;
        if (data?.code === 100 && data.authority) return { authority: data.authority, url: `${host()}/pg/StartPay/${data.authority}` };
        logger.warn({ errors: r.errors }, 'zarinpal request refused');
        return null;
    } catch (err) {
        logger.warn({ err }, 'zarinpal request failed');
        return null;
    }
}

/** Ask the gateway whether the payment went through. 101 means it was verified before (still paid). */
export async function verifyPayment(o: { merchant: string; amountRial: number; authority: string }): Promise<VerifyResult> {
    if (config.paymentDriver === 'fake') return { ok: o.authority.startsWith('FAKE'), refId: o.authority.slice(4, 14), cardPan: '6037********1234', code: 100 };
    try {
        const r = await call('/pg/v4/payment/verify.json', { merchant_id: o.merchant, amount: o.amountRial, authority: o.authority });
        const data = r.data as { code?: number; ref_id?: number | string; card_pan?: string } | undefined;
        const code = data?.code ?? -1;
        return { ok: code === 100 || code === 101, refId: data?.ref_id !== undefined ? String(data.ref_id) : null, cardPan: data?.card_pan ?? null, code };
    } catch (err) {
        logger.warn({ err }, 'zarinpal verify failed');
        return { ok: false, refId: null, cardPan: null, code: -1 };
    }
}
