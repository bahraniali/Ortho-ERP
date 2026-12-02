/** The public terms of use (/terms) and privacy notice (/privacy); text in domain/system/legal.ts. */
import type { Request, Response } from 'express';
import { LEGAL_VERSION, PRIVACY, TERMS } from '../../domain/system/legal.js';
import { render } from '../inertia.js';

/** GET /terms */
export async function terms(req: Request, res: Response) {
    await render(req, res, 'Legal', { title: 'شرایط استفاده', version: LEGAL_VERSION, sections: TERMS });
}

/** GET /privacy */
export async function privacy(req: Request, res: Response) {
    await render(req, res, 'Legal', { title: 'حریم خصوصی', version: LEGAL_VERSION, sections: PRIVACY });
}
