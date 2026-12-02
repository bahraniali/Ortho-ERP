/**
 * ZKTeco attendance device driver (decisions/0336): reads the punches a ZKTeco (or compatible) fingerprint or face
 * device keeps, over its own TCP protocol on the clinic's network (port 4370 by default). Only the user number and the
 * time of each punch are read; fingerprints and faces stay on the device.
 *
 * The protocol is ZKTeco's standalone SDK protocol as the open pyzk and node-zklib libraries speak it: frames of
 * `50 50 82 7d` + length, then command, checksum, session and reply numbers, then data. A device with a communication
 * password («Comm Key») is opened with `options.password`.
 * Never: write to the device (no clearing of its log, no users, no time change); the device stays the clinic's record.
 *
 * `createDriver({ host, port = 4370, password = 0, timeout_ms = 10000 })` → `{ readPunches() }`, which answers
 * `[{ user, time: 'YYYY-MM-DD HH:MM:SS' }]` in the device's own clock.
 */
import net from 'node:net';

const CMD = { CONNECT: 1000, EXIT: 1001, AUTH: 1102, ACK_OK: 2000, ACK_UNAUTH: 2005, PREPARE_DATA: 1500, DATA: 1501, FREE_DATA: 1502, PREPARE_BUFFER: 1503, READ_BUFFER: 1504, GET_FREE_SIZES: 50, ATTLOG_RRQ: 13 };
const USHRT_MAX = 65535;
const MAX_CHUNK = 0xffc0;
const MAGIC = Buffer.from([0x50, 0x50, 0x82, 0x7d]);

/** The protocol's checksum: the 16-bit little-endian words summed, folded and inverted. */
export function checksum(buf) {
    let sum = 0;
    let i = 0;
    for (; i + 1 < buf.length; i += 2) {
        sum += buf.readUInt16LE(i);
        if (sum > USHRT_MAX) sum -= USHRT_MAX;
    }
    if (i < buf.length) sum += buf[buf.length - 1];
    while (sum > USHRT_MAX) sum -= USHRT_MAX;
    sum = ~sum;
    while (sum < 0) sum += USHRT_MAX;
    return sum & 0xffff;
}

/** One frame to the device. The checksum covers the old reply number, then the number moves on, as devices expect. */
export function frame(command, session, reply, data = Buffer.alloc(0)) {
    const body = Buffer.alloc(8 + data.length);
    body.writeUInt16LE(command, 0);
    body.writeUInt16LE(0, 2);
    body.writeUInt16LE(session, 4);
    body.writeUInt16LE(reply, 6);
    data.copy(body, 8);
    body.writeUInt16LE(checksum(body), 2);
    body.writeUInt16LE((reply + 1) % USHRT_MAX, 6);
    const head = Buffer.alloc(8);
    MAGIC.copy(head, 0);
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
}

/** The key a device with a communication password asks for, from the password and the session. */
export function commKey(password, session, ticks = 50) {
    let k = 0;
    for (let i = 0; i < 32; i++) k = (Number(password) & (2 ** i)) !== 0 ? (k * 2 + 1) >>> 0 : (k * 2) >>> 0;
    k = (k + session) >>> 0;
    const b = Buffer.alloc(4);
    b.writeUInt32LE(k);
    const x = Buffer.from([b[0] ^ 0x5a, b[1] ^ 0x4b, b[2] ^ 0x53, b[3] ^ 0x4f]);
    const swapped = Buffer.from([x[2], x[3], x[0], x[1]]);
    const t = ticks & 0xff;
    return Buffer.from([swapped[0] ^ t, swapped[1] ^ t, t, swapped[3] ^ t]);
}

/** A device time: seconds since 2000 in the device's packed calendar (31-day months). */
export function decodeTime(n) {
    const sec = n % 60; n = Math.floor(n / 60);
    const min = n % 60; n = Math.floor(n / 60);
    const hour = n % 24; n = Math.floor(n / 24);
    const day = (n % 31) + 1; n = Math.floor(n / 31);
    const month = (n % 12) + 1; n = Math.floor(n / 12);
    const p = (v) => String(v).padStart(2, '0');
    return `${n + 2000}-${p(month)}-${p(day)} ${p(hour)}:${p(min)}:${p(sec)}`;
}

/** The punches of an attendance log, by its record size (8, 16 or 40 bytes, by firmware). */
export function readRecords(data, count) {
    const total = data.readUInt32LE(0);
    const body = data.subarray(4, 4 + total);
    const size = count ? Math.round(body.length / count) : 40;
    const out = [];
    for (let at = 0; at + size <= body.length; at += size) {
        const r = body.subarray(at, at + size);
        if (size === 8) out.push({ user: String(r.readUInt16LE(0)), time: decodeTime(r.readUInt32LE(3)) });
        else if (size === 16) out.push({ user: String(r.readUInt32LE(0)), time: decodeTime(r.readUInt32LE(4)) });
        else out.push({ user: r.subarray(2, 26).toString('latin1').replace(/\0.*$/s, '').trim() || String(r.readUInt16LE(0)), time: decodeTime(r.readUInt32LE(27)) });
    }
    return out;
}

/** A TCP link to the device that hands out whole frames as they arrive. */
function link(host, port, timeoutMs) {
    return new Promise((resolve, reject) => {
        const socket = net.connect({ host, port });
        let pending = Buffer.alloc(0);
        const frames = [];
        const waiters = [];
        const fail = (e) => {
            while (waiters.length) waiters.shift().reject(e);
            reject(e);
        };
        socket.setTimeout(timeoutMs, () => socket.destroy(new Error('دستگاه حضور و غیاب جواب نداد')));
        socket.on('error', fail);
        socket.on('close', () => fail(new Error('اتصال دستگاه حضور و غیاب بسته شد')));
        socket.on('data', (chunk) => {
            pending = Buffer.concat([pending, chunk]);
            while (pending.length >= 8 && pending.readUInt32LE(4) + 8 <= pending.length) {
                const len = pending.readUInt32LE(4);
                const body = pending.subarray(8, 8 + len);
                pending = pending.subarray(8 + len);
                const f = { command: body.readUInt16LE(0), session: body.readUInt16LE(4), data: body.subarray(8) };
                if (waiters.length) waiters.shift().resolve(f);
                else frames.push(f);
            }
        });
        socket.on('connect', () =>
            resolve({
                send: (buf) => socket.write(buf),
                next: () => (frames.length ? Promise.resolve(frames.shift()) : new Promise((res, rej) => waiters.push({ resolve: res, reject: rej }))),
                close: () => socket.end(),
            }),
        );
    });
}

/** One talk with the device: connect (and authenticate), run `work`, say goodbye. */
async function session(options, work) {
    const c = await link(options.host, options.port ?? 4370, options.timeout_ms ?? 10_000);
    let id = 0;
    let reply = 0;
    const ask = async (command, data) => {
        c.send(frame(command, id, reply, data));
        reply = (reply + 1) % USHRT_MAX;
        return c.next();
    };
    try {
        let r = await ask(CMD.CONNECT);
        id = r.session;
        if (r.command === CMD.ACK_UNAUTH) r = await ask(CMD.AUTH, commKey(options.password ?? 0, id));
        if (r.command !== CMD.ACK_OK) throw new Error(r.command === CMD.ACK_UNAUTH ? 'رمز ارتباط دستگاه (Comm Key) درست نیست' : `دستگاه اتصال را نپذیرفت (${r.command})`);
        return await work({ ask, next: c.next });
    } finally {
        await ask(CMD.EXIT).catch(() => undefined);
        c.close();
    }
}

/** A buffered read of a whole table (the attendance log): its size first, then chunk by chunk. */
async function readBuffer({ ask, next }, table) {
    const req = Buffer.alloc(11);
    req.writeInt8(1, 0);
    req.writeInt16LE(table, 1);
    const first = await ask(CMD.PREPARE_BUFFER, req);
    if (first.command === CMD.DATA) return first.data;
    if (first.command !== CMD.ACK_OK) throw new Error(`دستگاه خواندن گزارش را نپذیرفت (${first.command})`);
    const size = first.data.readUInt32LE(1);
    const parts = [];
    for (let start = 0; start < size; start += MAX_CHUNK) {
        const want = Math.min(MAX_CHUNK, size - start);
        const at = Buffer.alloc(8);
        at.writeInt32LE(start, 0);
        at.writeInt32LE(want, 4);
        let r = await ask(CMD.READ_BUFFER, at);
        if (r.command === CMD.DATA) {
            parts.push(r.data);
            continue;
        }
        if (r.command !== CMD.PREPARE_DATA) throw new Error(`دستگاه بخشی از گزارش را نفرستاد (${r.command})`);
        let got = 0;
        while (got < want) {
            r = await next();
            if (r.command !== CMD.DATA) break;
            parts.push(r.data);
            got += r.data.length;
        }
        if (r.command === CMD.DATA) r = await next();
    }
    await ask(CMD.FREE_DATA);
    return Buffer.concat(parts);
}

/** The driver: `readPunches()` reads every punch the device keeps. */
export function createDriver(options = {}) {
    if (!options.host) throw new Error('نشانی دستگاه حضور و غیاب (host) را در bridge.json بنویسید');
    return {
        async readPunches() {
            return session(options, async (talk) => {
                const sizes = await talk.ask(CMD.GET_FREE_SIZES);
                const records = sizes.data.length >= 36 ? sizes.data.readInt32LE(32) : 0;
                if (!records) return [];
                return readRecords(await readBuffer(talk, CMD.ATTLOG_RRQ), records);
            });
        },
    };
}
