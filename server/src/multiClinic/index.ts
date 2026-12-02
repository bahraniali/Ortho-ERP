/**
 * The open build's stand-in for the multi-clinic package (decisions/0372): one clinic per server. The public snapshot
 * copies this file over index.ts and drops the package's other files.
 *
 * Responsible for: the same names as index.ts, doing nothing. Guarantees: no sign-up route, no extra clinic, no cloud
 * handover; a person Core signed in who has no user here is told to ask the clinic's manager. Never: import a file
 * of the package other than api.ts.
 */
import { ValidationError } from '../lib/errors.js';
import type { MultiClinic } from './api.js';

export type { MultiClinic, Newcomer, SignInAs } from './api.js';

export const multiClinic: MultiClinic = {
    available: false,
    registerGuestRoutes() {},
    registerSyncRoutes() {},
    async welcomeNewcomer(_req, _res, _mobile, _person, field) {
        throw ValidationError.of(field, 'این شماره در این مطب حساب ندارد. مدیر مطب باید شما را به کارکنان اضافه کند.');
    },
    commands: {},
};
