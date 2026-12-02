/**
 * «جستجو» (Ctrl+K, decisions/0274): the global search's JSON for the dialog. Parses and answers only;
 * which groups a person may search and how each matches live in domain/search/globalSearch.ts.
 */
import type { Request, Response } from 'express';
import { globalSearch } from '../../domain/search/globalSearch.js';
import { requestModules } from '../requestClinic.js';
import { queryStr } from '../support.js';

/**
 * GET /search?q=: the hits for `q` in each group the person may search (patients, leads, tasks,
 * payments); a group they may not see is left out of the JSON. No side effects.
 */
export async function index(req: Request, res: Response) {
    const modules = await requestModules(req);
    res.json(await globalSearch(req.user(), queryStr(req, 'q'), { clinicModule: !!modules.clinic }));
}
