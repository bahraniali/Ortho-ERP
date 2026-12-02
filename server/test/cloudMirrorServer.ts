/**
 * A cloud mirror for the activation test, in its own process as on a real cloud server: the app on its own
 * database, STORAGE_DIR and ENV_FILE (all from the environment), its mode read from the database. It listens on
 * PORT and prints `{"url": "http://127.0.0.1:<port>"}` on one line; it exits by itself after a pairing (as the
 * real mirror does, to restart with the clinic's APP_KEY), and the test starts it again.
 */
import http from 'node:http';

const { loadDeployment } = await import('../src/domain/edition/edition.js');
const { createApp } = await import('../src/http/app.js');

await loadDeployment();
const server = http.createServer(createApp());
const port = Number(process.env.PORT);
server.listen(port, '127.0.0.1', () => {
    process.stdout.write(`${JSON.stringify({ url: `http://127.0.0.1:${port}` })}\n`);
});
