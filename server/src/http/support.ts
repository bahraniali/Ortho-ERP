/**
 * Small helpers controllers share to read a request: the body, query values, booleans and the signed-in clinic.
 * Never: check business rules here; that is the domain's job.
 */
import type { Request } from 'express';

export function boolean(v: unknown): boolean {
    return v === true || v === 1 || (typeof v === 'string' && ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()));
}

export const body = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' ? req.body : {});
export const queryStr = (req: Request, key: string): string => {
    const v = req.query[key];
    return typeof v === 'string' ? v.trim() : '';
};
export const queryInt = (req: Request, key: string): number => {
    const n = parseInt(queryStr(req, key), 10);
    return Number.isFinite(n) ? n : 0;
};
/** The active clinic of the signed-in user. */
export const clinicOf = (req: Request): number => req.user().clinic!.clinicId;
