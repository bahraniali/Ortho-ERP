/** Page speed reports from the browser (domain/system/pageTimings.ts). */
import type { Request, Response } from 'express';
import { recordPageTimings } from '../../domain/system/pageTimings.js';
import { parse, z } from '../../lib/validate.js';

const Reports = z.object({
    timings: z
        .array(z.object({ kind: z.enum(['open', 'visit']), ms: z.number().finite(), page: z.string().regex(/^[A-Za-z0-9/]{1,80}$/).optional() }))
        .max(20),
});

/**
 * POST /timings: up to 20 measurements from one browser, signed in or not (the sign-in page's
 * speed counts too). Answers 204; a malformed body is a 422 like any other form.
 */
export function store(req: Request, res: Response) {
    recordPageTimings(parse(Reports, req.body).timings);
    res.status(204).end();
}
