/**
 * Web server entry: `node dist/main.js` (production) or `npm run dev` (Vite middleware, hot reload).
 * Pending migrations run at start; with RUN_WORKER (default) timers and expiry run in this process,
 * and so does the Ortho Core agent (decisions/0030), when ORTHO_CORE_AGENT_KEY is set.
 */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { config } from './config.js';
import { closeDb, db } from './db/index.js';
import { isWriter, loadDeployment, startDeploymentRefresh } from './domain/edition/edition.js';
import { moveSessionTemplates } from './domain/clinical/treatmentTemplates.js';
import { giveEveryTreatmentItsPath } from './domain/services/ownPath.js';
import { linkEveryClinicsForms } from './domain/services/visitForms.js';
import { upgradeEveryClinicsLabWorks } from './domain/services/labWorks.js';
import { giveEveryTreatmentItsActions } from './domain/services/ownActions.js';
import { moveEveryClinicsTemplates } from './domain/services/treatmentAdvice.js';
import { giveEveryTreatmentItsSessions } from './domain/services/treatmentSessions.js';
import { giveEveryTreatmentItsTeeth } from './domain/treatments/planMove.js';
import { applyConditionsEverywhere } from './domain/services/treatmentConditions.js';
import { migrate } from './db/migrator.js';
import { dropCaptureBeforeMigrations, matchCaptureToMode } from './domain/sync/capture.js';
import { sealLegacyPatients } from './domain/patients/patients.js';
import { moveRecordAlerts } from './domain/medical/medical.js';
import { startCoreAgent } from './domain/system/coreAgent.js';
import { loadCachedCoreSettings } from './domain/system/coreSettings.js';
import { refreshCoreSignInLock } from './domain/identity/coreSignIn.js';
import { startDataKeys } from './domain/system/dataKeys.js';
import { ensureLanCertificates } from './domain/system/lan.js';
import { startLanAnnouncement } from './domain/system/mdns.js';
import { startWorker } from './domain/system/worker.js';
import { startSyncLoop } from './domain/sync/loop.js';
import { createApp } from './http/app.js';
import { backgroundSettled } from './lib/background.js';
import { logger } from './lib/logger.js';

if (!config.appKey) {
    if (config.isProduction) throw new Error('APP_KEY is not set. Generate one with `node dist/cli.js key:generate`.');
    // A fixed development key, so encrypted patient fields stay readable across restarts.
    config.appKey = 'unsafe-dev-key';
    logger.warn('APP_KEY is empty; using the insecure development key.');
}

if (config.isProduction && config.smsDriver === 'log') {
    throw new Error('SMS_DRIVER=log writes login codes to the log; set SMS_DRIVER=smsir (or off, passwords only) in production.');
}
if (config.isProduction && config.paymentDriver === 'fake') {
    throw new Error('PAYMENT_DRIVER=fake approves every payment; set PAYMENT_DRIVER=zarinpal in production.');
}

// sync-capture (decisions/0361): a migration's own changes are not captured; the triggers then match the new
// schema and exist only on a primary.
await dropCaptureBeforeMigrations();
await migrate(db(), (m) => logger.info(m));
// The clinic mode before anything asks it (decisions/0358); re-read so the worker's process and this one agree.
const mode = await loadDeployment();
logger.info(`edition ${config.edition}, mode ${mode}`);
const stopDeploymentRefresh = startDeploymentRefresh();
const capture = await matchCaptureToMode();
if (capture.tables) logger.info(`capturing changes of ${capture.tables} tables for the cloud mirror`);
// Before anything seals: a rotated data key must be known here (decisions/0125).
const stopDataKeys = await startDataKeys();
// One-time data moves write captured tables, so only a writer makes them: a cloud mirror is updated before its
// clinic server and gets the moved rows from it by sync; there the writes would be refused and stop the start
// (decisions/0364).
if (isWriter()) {
    const sealed = await sealLegacyPatients();
    if (sealed) logger.info(`encrypted ${sealed} patient records`);
    // Medical information is asked once, in the structured history (decisions/0299): the record's old free-text warning
    // moves into the history's note, once.
    const movedAlerts = await moveRecordAlerts();
    if (movedAlerts) logger.info(`moved the medical warnings of ${movedAlerts} records into their history`);
    // Session templates moved from the clinical preferences into each treatment (decisions/0227); once.
    const movedTemplates = await moveSessionTemplates();
    if (movedTemplates) logger.info(`moved ${movedTemplates} session templates into treatments`);
    // Each treatment owns its «مسیر درمان» (decisions/0287); a path several shared is copied, once.
    const copiedPaths = await giveEveryTreatmentItsPath();
    if (copiedPaths) logger.info(`gave ${copiedPaths} treatments a path of their own`);
    // Each session form belongs to its visit (decisions/0287); once.
    const linkedForms = await linkEveryClinicsForms();
    if (linkedForms) logger.info(`linked the session forms of ${linkedForms} treatment versions to their visits`);
    // A treatment's single lab becomes its first lab work (decisions/0290); once.
    const labWorks = await upgradeEveryClinicsLabWorks();
    if (labWorks) logger.info(`turned the lab of ${labWorks} treatment versions into lab works`);
    // Each treatment owns its session actions (decisions/0288); copied from the clinic's catalogue once.
    const ownedActions = await giveEveryTreatmentItsActions();
    if (ownedActions) logger.info(`gave ${ownedActions} treatment versions their own session actions`);
    // The old instruction templates and stage choices become each treatment's advice (decisions/0289); once, after
    // the paths are the treatments' own so a stage names its treatment's visit.
    const movedAdvice = await moveEveryClinicsTemplates();
    if (movedAdvice) logger.info(`copied ${movedAdvice} instruction templates into treatments as advice`);
    // «جلسه‌های درمان» (decisions/0296): every treatment takes a shape and a session list, its visit forms become
    // actions; once, after its actions and advice are its own.
    const sessionVersions = await giveEveryTreatmentItsSessions();
    if (sessionVersions) logger.info(`moved ${sessionVersions} treatment versions into sessions`);
    // «شرط‌ها و خودکارها» (decisions/0297): every path that follows its sessions takes the clinic's conditions as a new
    // published version; running treatments stay on theirs, so a default never blocks one already running.
    const conditionPaths = await applyConditionsEverywhere();
    if (conditionPaths) logger.info(`gave ${conditionPaths} treatment paths their conditions`);
    // «طرح درمان» (decisions/0298): teeth live on the treatment; those started before take their «دندان‌ها» answer, once.
    const teethMoved = await giveEveryTreatmentItsTeeth();
    if (teethMoved) logger.info(`gave ${teethMoved} treatments their teeth`);
}
// Core's last applied settings go over .env before the app is built, so they hold while Core is away.
const coreSettingsVersion = config.core.agentKey ? await loadCachedCoreSettings() : null;
// Passwords already in Core keep sign-in on Core whatever CORE_SIGN_IN says (decisions/0386); warns once if so.
await refreshCoreSignInLock();

let vite: { middlewares: import('express').RequestHandler; close(): Promise<void> } | undefined;
if (!config.isProduction && process.env.VITE_DEV !== '0') {
    const { createServer } = await import('vite');
    vite = await createServer({ configFile: new URL('../../client/vite.config.ts', import.meta.url).pathname, server: { middlewareMode: true }, appType: 'custom' });
}

const app = createApp({ vite });
// ---- desktop: windows-runtime (decisions/0368) ----
// On the clinic's network the server speaks HTTPS with the certificate its own CA issued
// (contract §13.2); the certificate is checked again every few minutes, so a new address from
// the router is covered without a restart.
const lanTls = config.desktop.lanTls ? await ensureLanCertificates() : null;
const tlsOptions = (c: { certFile: string; keyFile: string }) => ({ cert: fs.readFileSync(c.certFile), key: fs.readFileSync(c.keyFile) });
const server = lanTls ? https.createServer(tlsOptions(lanTls), app) : http.createServer(app);
const lanTlsRefresh = lanTls
    ? setInterval(() => {
          ensureLanCertificates()
              .then((c) => c.serverIssued && (server as https.Server).setSecureContext(tlsOptions(c)))
              .catch((err) => logger.error({ err }, 'LAN certificate renewal failed'));
      }, 5 * 60_000)
    : undefined;
lanTlsRefresh?.unref();
const stopAnnouncement = config.desktop.mdns ? await startLanAnnouncement() : async () => {};
// ---- end desktop: windows-runtime ----
server.listen(config.port, config.host, () => logger.info(`listening on ${lanTls ? 'https' : 'http'}://${config.host}:${config.port} (${config.env})`));

const stopWorker = config.runWorker ? startWorker() : async () => {};
// The clinic server's push to its cloud mirror (decisions/0362): beside the worker; idle unless this server syncs.
const stopSync = config.runWorker ? startSyncLoop() : () => {};
// One agent per server, in the process that runs the worker (else `cli worker` starts it).
const coreAgent = config.runWorker ? startCoreAgent({ appliedSettingsVersion: coreSettingsVersion }) : null;

/** How long a stop waits for requests, the worker's tick and background sends; under systemd's TimeoutStopSec=30. */
const SHUTDOWN_GRACE_MS = 20_000;

/**
 * Stop taking requests, then wait (at most SHUTDOWN_GRACE_MS) for the requests in flight, the worker's tick and
 * the work they started in the background before closing the database: a send cut between its claim and its
 * result stayed `sending` for ever (review 2026-11-15; the worker now also requeues such rows after a crash).
 */
async function shutdown(signal: string) {
    logger.info(`${signal}: shutting down`);
    stopSync();
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeIdleConnections();
    const settled = Promise.all([closed, stopWorker(), backgroundSettled()]).then(() => true);
    const grace = new Promise<false>((resolve) => setTimeout(() => resolve(false), SHUTDOWN_GRACE_MS).unref());
    if (!(await Promise.race([settled, grace]))) logger.warn('shutdown: stopped before the work in flight finished');
    stopDataKeys();
    stopDeploymentRefresh();
    await coreAgent?.stop();
    clearInterval(lanTlsRefresh);
    await stopAnnouncement();
    await vite?.close();
    await closeDb();
    process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
// Windows has no SIGTERM: WinSW stops the service with Ctrl+C (SIGINT); Ctrl+Break is SIGBREAK.
process.on('SIGBREAK', () => void shutdown('SIGBREAK'));
