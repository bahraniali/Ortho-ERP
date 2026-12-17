/**
 * The worker: one tick a minute that runs every periodic step (timers, reminders, notices, messages, tasks,
 * backups, plugin steps and the rest) and writes the worker's heartbeat.
 * Rules it guarantees: a cloud mirror runs only its own tick; each step returns how much it did, for the log; a
 * long backup runs in the background so the heartbeat stays on time.
 */
import { runAppUsage } from '../app/usage.js';
import { runLabReadiness } from '../lab/readiness.js';
import { syncAppTasks } from '../app/appTasks.js';
import { reportClinicHealth } from './healthReport.js';
import { runCorrections } from '../patients/corrections.js';
import { runInboxOcr } from '../patients/inboxOcr.js';
import { runCompletionNudges } from '../completion/nudges.js';
import { sendGrowthLeads } from '../letters/growth.js';
import { runIncentives } from '../payments/incentives.js';
import { runReceiptReads } from '../payments/receipts.js';
import { runAutomation } from '../automation/runner.js';
import { runTaskWork } from '../tasks/work.js';
import { runDueTimers } from '../bpms/engine.js';
import { expireBookings } from '../scheduling/booking.js';
import { runWaitlist } from '../scheduling/waitlist.js';
import { sendQueuedNotices } from '../messaging/notices.js';
import { requeueStuckSends } from './stuckSends.js';
import { sendDueReminders } from '../messaging/reminders.js';
import { sendQueuedNotifications } from '../notifications/delivery.js';
import { sendQueuedCrmMessages } from '../crm/messages.js';
import { runNotificationWatch } from '../notifications/watch.js';
import { notifyCheques } from '../payments/chequeNotices.js';
import { notifyInstallments } from '../payments/installmentNotices.js';
import { logger } from '../../lib/logger.js';
import { syncProviderCalls } from '../telephony/inbound.js';
import { beat } from './health.js';
import { runEventDeliveries } from '../events/dispatch.js';
import { backfillStageTasks } from '../bpms/stageTasks.js';
import { runClub } from '../club/earn.js';
import { runFintoSync } from '../attendance/finto.js';
import { startDueRestoreTest } from '../backup/restoreTest.js';
import { startDueFilteredBackup } from '../backup/savedFilters.js';
import { startDueBackup } from '../backup/schedule.js';
import { pruneSpentRows, PRUNE_MINUTE } from './prune.js';
import { workerLeaderLock, type LeaderLock } from './leaderLock.js';
import { pushBusyTimes } from '../ortho/orthoIrBusy.js';
import { pullOrthoIrLeads } from '../ortho/orthoIrLeads.js';
import { pushOrthoIrWeeks } from '../ortho/orthoIrWeek.js';
import type { ClinicPlugin } from '../../plugins/api.js';
import { installedPlugins } from '../../plugins/registry.js';
// ---- desktop: core-offline (decisions/0360) ----
import { sendQueuedCoreMessages } from '../messaging/coreOutbox.js';
import { refreshCoreCache } from './coreCache.js';
import { checkPublicUpdate } from './publicUpdates.js';
import { isMirror } from '../edition/edition.js';
import { mirrorTick, type MirrorTickResult } from '../sync/mirror.js';
import { runDueBackup } from '../backup/desktop/backup.js';

/** What one tick did, for the log. */
export interface TickResult {
    timers: number;
    expired: number;
    offered: number;
    reminders: number;
    notices: number;
    appMonths: number;
    corrections: number;
    ocr: number;
    receipts: number;
    incentives: number;
    /** «باشگاه بیماران» points given (decisions/0335). */
    club: number;
    /** Days read from Finto for «حضور و غیاب» (decisions/0336). */
    attendance: number;
    nudges: number;
    installments: number;
    /** Cheque due-date notices (decisions/0330). */
    cheques: number;
    watched: number;
    appTasks: number;
    labReady: number;
    healthReports: number;
    notified: number;
    /** Messages to enquiries sent (decisions/0302). */
    crmMessages: number;
    leads: number;
    /** Automation rules' runs that acted (decisions/0134). */
    rules: number;
    /** Recurring tasks made and late tasks told (decisions/0151). */
    tasks: number;
    /** Domain events handed to their consumers (decisions/0266). */
    events: number;
    /** Tasks given to human stages opened before decisions/0267, once after the worker starts. */
    stageTasks: number;
    /** Telefonchy calls no post brought, read from its call list (decisions/0140). */
    calls: number;
    /** desktop: core-offline — messages from the outbox that reached Core (decisions/0360). */
    coreQueued: number;
    /** desktop: core-offline — Core's answers refreshed in `core_cache` (decisions/0360). */
    coreCache: number;
    /** Desktop edition: backups made this tick, the nightly one or a late one (decisions/0369). */
    desktopBackups: number;
    /** Messages left `sending` by a stopped process, put back in their queue (stuckSends.ts, review 2026-11-15). */
    requeued: number;
    /**
     * Clinic backups started, each running on in the background: the nightly full one (decisions/0342), else a saved
     * filter's (decisions/0346), else a weekly restore test (decisions/0346).
     */
    backups: number;
    /** Clinics whose busy times Ortho.ir took (decisions/0350): sent when the calendar changed or every few minutes. */
    busyTimes: number;
    /** Ortho.ir enquiries brought into «متقاضیان» by themselves (decisions/0383). */
    orthoIrLeads: number;
    /** Office weeks written to Ortho.ir from the clinic's hours (decisions/0383). */
    orthoIrWeeks: number;
    /** Spent sign-in codes, links, request keys and delivered events deleted, once an hour (prune.ts). */
    pruned: number;
    /** A server without Ortho Core asked the public repository for its newest version (decisions/0376): 1 or 0. */
    publicUpdate: number;
    /** What each plugin's worker step did, by `<plugin>.<step>` (decisions/0354); only steps that did something. */
    plugins: Record<string, number>;
}

/**
 * Background ticks: messages a stopped process left `sending` back to their queues (review 2026-11-15), process timers (SLA, waits), domain events to their consumers (decisions/0266) and the stage
 * tasks of stages opened before decisions/0267, the clinic's automation rules (decisions/0134), recurring and late tasks (decisions/0151), booking expiry, waitlist offers, due reminders
 * and queued notices, in that order so a freed visit is offered and announced in the same tick;
 * then the patient app's monthly usage (decisions/0019), a few pictures' automatic correction
 * (decisions/0070) and the inbox pages' and waiting receipts' reading (decisions/0071, 0075; slow work, so a handful per tick), penalty and reward suggestions (decisions/0080), the patient club's points (decisions/0335), Finto's attendance days hourly (decisions/0336), the record-completion reminders (decisions/0085), installment notifications, unanswered letters and reorders (decisions/0104), the patient app's reports and unanswered chats as tasks every five minutes (decisions/0110), lab orders and the visits waiting for them every half hour (decisions/0111), each clinic's daily counts to Core's «سلامت مشتری‌ها» (decisions/0114) and the sending of queued notifications (decisions/0102) and messages to enquiries (decisions/0302), consented letter responders to Core's CRM (decisions/0092), Telefonchy's call list for calls no post brought (decisions/0140), the clinicians' busy times to Ortho.ir (decisions/0350), the next clinic's nightly backup, else a due saved filter's backup, else a due weekly restore test, started in the background (decisions/0342, 0346), once an hour the pruning of spent rows (prune.ts), the plugins' steps (decisions/0354), the heartbeat /health reads
 * (decisions/0028), so a tick that fails part way shows as a stopped worker; last the desktop's nightly backup (decisions/0369), started in the background so a long dump never delays the next ticks.
 * Every step is safe to repeat.
 * On a cloud mirror none of this runs: the clinic server does it and its results arrive by sync (decisions/0364).
 */
export async function tick(now = new Date()): Promise<TickResult | MirrorTickResult> {
    if (isMirror()) return mirrorTick(now);
    // First, so no send of this tick is in flight while abandoned claims go back to the queues.
    const requeued = await requeueStuckSends(now);
    const timers = await runDueTimers(now);
    const events = await runEventDeliveries(now);
    const stageTasks = await backfillStageTasks();
    const automation = await runAutomation(now);
    const tasks = await runTaskWork(now);
    const expired = await expireBookings(now);
    const { offered } = await runWaitlist(now);
    const reminders = await sendDueReminders(now);
    const notices = await sendQueuedNotices(now);
    const appMonths = await runAppUsage(now);
    const corrections = await runCorrections();
    const ocr = await runInboxOcr();
    const receipts = await runReceiptReads();
    const incentives = await runIncentives(now);
    const club = await runClub(now);
    const attendance = await runFintoSync(now);
    const nudges = await runCompletionNudges(now);
    const installments = await notifyInstallments(now);
    const cheques = await notifyCheques(now);
    const watched = await runNotificationWatch(now);
    const appTasks = await syncAppTasks(now);
    const labReady = await runLabReadiness(now);
    const healthReports = await reportClinicHealth(now);
    const notified = await sendQueuedNotifications(now);
    const crmMessages = await sendQueuedCrmMessages(now);
    const leads = await sendGrowthLeads();
    const calls = await syncProviderCalls(now);
    // desktop: core-offline (decisions/0360): both are no-ops on a mirror and while Core is away.
    const coreQueued = await sendQueuedCoreMessages(now);
    const coreCache = await refreshCoreCache(now);
    const busyTimes = await pushBusyTimes(now);
    const orthoIrLeads = await pullOrthoIrLeads(now);
    const orthoIrWeeks = await pushOrthoIrWeeks(now);
    const backups = (await startDueBackup(now)) || (await startDueFilteredBackup(now)) || (await startDueRestoreTest(now)) ? 1 : 0;
    const pruned = now.getMinutes() === PRUNE_MINUTE ? await pruneSpentRows(now) : 0;
    // A slow or unreachable GitHub must not hold up the tick's beat: the check has its own timeout and never throws.
    const publicUpdate = await checkPublicUpdate(now);
    const plugins = await runPluginSteps(now);
    await beat('worker', now);
    // Started, not awaited: a dump takes minutes, longer than /health allows between beats.
    const desktopBackups = await runDueBackup(now, { background: true });
    return { plugins, timers, expired, offered, reminders, notices, appMonths, corrections, ocr, receipts, incentives, club, attendance, nudges, installments, cheques, watched, appTasks, labReady, healthReports, notified, crmMessages, leads, rules: automation.acted + automation.closed, tasks, calls, busyTimes, orthoIrLeads, orthoIrWeeks, events, stageTasks, backups, requeued, pruned, publicUpdate, coreQueued, coreCache, desktopBackups };
}

/**
 * Every plugin's worker steps, in the registry's order (decisions/0354). A failing step is logged and skipped, unlike
 * the app's own steps: a plugin's fault must not stop reminders, sends or the heartbeat of every clinic.
 * Input: the time of the tick and the plugins (this build's by default). Result: counts of the steps that did something.
 */
export async function runPluginSteps(now: Date, plugins: readonly ClinicPlugin[] = installedPlugins()): Promise<Record<string, number>> {
    const done: Record<string, number> = {};
    for (const plugin of plugins) {
        for (const step of plugin.worker ?? []) {
            try {
                const n = await step.run(now);
                if (n) done[`${plugin.key}.${step.name}`] = n;
            } catch (err) {
                logger.error({ err, plugin: plugin.key, step: step.name }, 'plugin worker step failed');
            }
        }
    }
    return done;
}

/**
 * Run `run` (the worker's `tick`) every `intervalMs`, never two at once, and only while this process holds the
 * worker's leader lock (decisions/0377): during a blue-green switch two versions run, and only one may send.
 * Returns `stop`: no tick starts after it, its promise settles once the tick in flight has finished, so a shutdown
 * does not cut a send between its claim and its result (review 2026-11-15), and then the lock is released so the
 * next process leads at its next tick. A failing tick is logged and the next one runs as usual.
 */
export function startWorker(intervalMs = 60_000, run: () => Promise<Partial<TickResult> | MirrorTickResult | void> = tick, leader: LeaderLock = workerLeaderLock()): () => Promise<void> {
    let current: Promise<void> | null = null;
    let stopped = false;
    const t = setInterval(() => {
        if (current) return;
        current = leader
            .holds()
            .then((leads) => (leads && !stopped ? runOnce(run) : undefined))
            .finally(() => (current = null));
    }, intervalMs);
    t.unref();
    return async () => {
        stopped = true;
        clearInterval(t);
        await current;
        await leader.release();
    };
}

async function runOnce(run: () => Promise<Partial<TickResult> | MirrorTickResult | void>): Promise<void> {
    try {
        const r = await run();
        // `plugins` is an object, empty when no plugin step did anything.
        if (r && Object.values(r).some((v) => (typeof v === 'object' ? Object.keys(v).length > 0 : !!v))) logger.info(r, 'worker tick');
    } catch (err) {
        logger.error({ err }, 'worker tick failed');
    }
}
