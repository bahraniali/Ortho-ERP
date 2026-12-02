/**
 * Outgoing SMS for sign-in codes, by driver: 'log' writes to the log (development, tests), 'smsir' sends through
 * sms.ir's template API, 'off' sends nothing and sign-in by code is not offered.
 * Never: send a message to a patient from here; patient messages go through domain/messaging.
 */
import { config } from '../../config.js';
import { logger } from '../../lib/logger.js';

/**
 * Outgoing SMS. The 'log' driver (development, tests) writes the message to the log instead of
 * sending it; 'smsir' sends verification codes through sms.ir's template API; 'off' sends
 * nothing, and sign-in by code is not offered (staff use passwords).
 */
export const smsEnabled = () => config.smsDriver === 'log' || config.smsDriver === 'smsir';

export async function sendOtpSms(mobile: string, code: string): Promise<boolean> {
    if (config.smsDriver === 'log') {
        logger.info({ mobile, otp: code }, 'otp (log driver)');
        lastLoggedCode.set(mobile, code);
        return true;
    }
    if (config.smsDriver === 'smsir') {
        try {
            const r = await fetch('https://api.sms.ir/v1/send/verify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-api-key': config.smsApiKey },
                body: JSON.stringify({ mobile, templateId: Number(config.smsOtpTemplate), parameters: [{ name: 'CODE', value: code }] }),
                signal: AbortSignal.timeout(10_000),
            });
            return r.ok;
        } catch (err) {
            logger.warn({ err }, 'sms send failed');
            return false;
        }
    }
    return false;
}

/** The last code the log driver "sent" (tests and local development only). */
export const lastLoggedCode = new Map<string, string>();
