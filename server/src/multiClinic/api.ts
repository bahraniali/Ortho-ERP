/**
 * The seam between the app and the multi-clinic package (decisions/0372): what a server that hosts many clinics adds
 * on top of a single-clinic install. The package itself (`index.ts` and the files beside it) is private; the open
 * build has `open.ts` in its place, so Self Hosted and every desktop clinic server keeps exactly one clinic.
 *
 * Responsible for: the types both sides agree on. Never: import the package's own files, so the open build compiles
 * with only this file and `open.ts` in the folder.
 */
import type { Request, Response, Router as ExpressRouter } from 'express';
import type { CorePerson } from '../connector/index.js';
import type { Routes } from '../http/router.js';

/** Who Core vouched for, kept in the session between sign-in (or sign-up) and «ساخت مطب». */
export interface Newcomer {
    sub: string;
    name: string;
    /** Their primary verified mobile, in the clinic's form (09…). */
    mobile: string;
    at: number;
}

/** How the package signs a person in: http/controllers/auth.ts's `signIn`, handed over so the package never re-implements it. */
export type SignInAs = (req: Request, res: Response, mobile: string, userId: number, method: 'core_register' | 'lab_arrival' | 'ortho_ir_arrival', passwordWeak?: boolean, arrival?: { clinicId: number; landing: string; welcome: string }) => Promise<void>;

/** One CLI command, as server/src/cli.ts runs them. */
export type CliCommand = (args: string[]) => Promise<void>;

/** What a multi-clinic server adds. */
export interface MultiClinic {
    /** False in the open build: nothing below is registered or offered. */
    readonly available: boolean;
    /** «ساخت مطب» at /clinic/new (guest routes). */
    registerGuestRoutes(g: Routes, signInAs: SignInAs): void;
    /** The cloud side of a clinic's move to its own clinic server, on the sync router (decisions/0367). */
    registerSyncRoutes(r: ExpressRouter): void;
    /**
     * A person Core signed in who has no user here: a lab arrival gets their clinic at once, anyone else goes on to
     * «ساخت مطب». Throws ValidationError on `field` when this person may not go on.
     */
    welcomeNewcomer(req: Request, res: Response, mobile: string, person: CorePerson, field: string, signInAs: SignInAs): Promise<void>;
    /** Server commands only a multi-clinic server has (`create-clinic`, `clinic:handover-code`). */
    readonly commands: Readonly<Record<string, CliCommand>>;
}
