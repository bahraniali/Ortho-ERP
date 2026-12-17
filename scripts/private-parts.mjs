/**
 * The multi-clinic package's private files (decisions/0372), shared by scripts/public-snapshot.mjs (which removes
 * them) and scripts/check-open-build.mjs (which compiles the server without them). `api.ts`, `on.ts` and `open.ts`
 * stay: the open build copies open.ts over index.ts.
 * Never: list a file the app imports other than through server/src/multiClinic/index.ts.
 */
export const MULTI_CLINIC_DIR = 'server/src/multiClinic';
export const MULTI_CLINIC_PRIVATE = ['signup.ts', 'labArrival.ts', 'orthoIrArrival.ts', 'signUpPages.ts', 'handoverCloud.ts', 'handoverRoutes.ts'].map((f) => `${MULTI_CLINIC_DIR}/${f}`);
