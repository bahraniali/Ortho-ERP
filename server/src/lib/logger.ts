/**
 * The app's one logger (pino). Rules: never log request bodies, codes, keys, tokens or patient data; an error whose
 * message may carry them (a remote URL with a token, a query with its values) is logged through `errorSummary`.
 */
import pino from 'pino';
import { config } from '../config.js';

export const logger = pino({
    level: process.env.LOG_LEVEL ?? (config.isTest ? 'silent' : config.isProduction ? 'info' : 'debug'),
    // Never log request bodies: they can carry OTP codes or patient data.
    redact: ['req.headers.cookie', 'req.headers.authorization', '*.code'],
});

/**
 * What can be logged of an error whose message is not safe to log: its class, the database's error name and an
 * HTTP status, never the message or the SQL. Pure.
 */
export function errorSummary(e: unknown): { type: string; db_error?: string; status?: number } {
    const err = (e ?? {}) as { constructor?: { name?: string }; code?: unknown; status?: unknown };
    return {
        type: e == null ? String(e) : (err.constructor?.name ?? typeof e),
        ...(typeof err.code === 'string' ? { db_error: err.code } : {}),
        ...(typeof err.status === 'number' ? { status: err.status } : {}),
    };
}
