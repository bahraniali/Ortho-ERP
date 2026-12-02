/**
 * A fresh clinic server for the handover test, in its own process: EDITION=desktop on its own database (already
 * migrated by the test), its own APP_KEY and STORAGE_DIR. A separate process because the edition, APP_KEY and
 * `db()` are one per process, as on two real servers. It runs the whole move with MOVE_INPUT (JSON), prints the
 * final progress as one JSON line and exits.
 */
const { loadDeployment } = await import('../src/domain/edition/edition.js');
const { moveClinicIn } = await import('../src/domain/handover/moveIn.js');
const { closeDb } = await import('../src/db/index.js');

await loadDeployment();
try {
    const result = await moveClinicIn(JSON.parse(process.env.MOVE_INPUT!));
    process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (e) {
    process.stdout.write(`${JSON.stringify({ phase: 'refused', message: (e as Error).message, errors: (e as { errors?: unknown }).errors ?? null })}\n`);
}
await closeDb();
process.exit(0);

export {};
