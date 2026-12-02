/**
 * A cloud mirror for sync tests, in its own process: the same app on its own database (DB_DATABASE, already
 * migrated by the test), in mirror mode and paired with SYNC_TEST_LINK / SYNC_TEST_SECRET. A separate process
 * because the mode, the link and `db()` are one per process, as on two real servers. It prints
 * `{"url": "http://127.0.0.1:<port>"}` on one line once it listens on a free port, and runs until killed.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const { saveSyncLink, setClinicMode } = await import('../src/domain/edition/edition.js');
const { createApp } = await import('../src/http/app.js');

await setClinicMode('mirror');
await saveSyncLink({ role: 'mirror', linkId: process.env.SYNC_TEST_LINK!, secret: process.env.SYNC_TEST_SECRET!, state: 'live', peerUrl: null });
const server = http.createServer(createApp());
server.listen(0, '127.0.0.1', () => {
    process.stdout.write(`${JSON.stringify({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })}\n`);
});
