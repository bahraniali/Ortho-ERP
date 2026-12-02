/**
 * A stand-in SFTP server for tests, on 127.0.0.1 and a free port: ssh2's own Server with a host key made per run,
 * password and public-key sign-in for one user, and the SFTP requests the backup destination uses, served from a
 * temporary folder (the remote '/' is that folder). Plain SFTP v3: no posix-rename extension, like many NAS boxes.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import ssh2 from 'ssh2';
import type { Attributes, SFTPWrapper } from 'ssh2';

const { STATUS_CODE } = ssh2.utils.sftp;

/** A public key's SSH wire blob, what its fingerprint is taken over. */
function publicBlob(publicKey: string): Buffer {
    const parsed = ssh2.utils.parseKey(publicKey);
    if (parsed instanceof Error) throw parsed;
    return parsed.getPublicSSH();
}

/** Starts the fake SFTP server; `stop()` closes it and deletes its folder. */
export async function startFakeSftp(username: string, password: string) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ortho-fake-sftp-'));
    const hostKey = ssh2.utils.generateKeyPairSync('ed25519');
    const clientKey = ssh2.utils.generateKeyPairSync('ed25519');
    const allowedKey = ssh2.utils.parseKey(clientKey.public);
    if (allowedKey instanceof Error) throw allowedKey;

    const clients = new Set<ssh2.Connection>();
    const server = new ssh2.Server({ hostKeys: [hostKey.private] }, (client) => {
        clients.add(client);
        client.on('close', () => clients.delete(client));
        // Present at runtime (lib/server.js) though missing from @types/ssh2.
        (client as unknown as { setNoDelay(on: boolean): void }).setNoDelay(true);
        client.on('authentication', (ctx) => {
            if (ctx.username !== username) return ctx.reject();
            if (ctx.method === 'password' && ctx.password === password) return ctx.accept();
            if (ctx.method === 'publickey'
                && ctx.key.algo === allowedKey.type && ctx.key.data.equals(allowedKey.getPublicSSH())
                && (!ctx.signature || allowedKey.verify(ctx.blob!, ctx.signature, ctx.hashAlgo) === true)) {
                return ctx.accept();
            }
            return ctx.reject(['password', 'publickey']);
        });
        client.on('ready', () => {
            client.on('session', (accept) => {
                accept().on('sftp', (acceptSftp) => serve(acceptSftp(), root));
            });
        });
        client.on('error', () => undefined);
    });
    server.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    return {
        port: (server.address() as AddressInfo).port,
        root,
        clientPrivateKey: clientKey.private,
        /** The server's host key fingerprint as `ssh-keygen -lf` prints it, without `SHA256:`. */
        hostKeySha256: createHash('sha256').update(publicBlob(hostKey.public)).digest('base64').replace(/=+$/, ''),
        stop: () => new Promise<void>((resolve) => {
            server.close(() => resolve());
            // The destination keeps its connection open while idle; end it so close() does not wait for it.
            for (const client of clients) client.end();
            fs.rmSync(root, { recursive: true, force: true });
        }),
    };
}

function serve(sftp: SFTPWrapper, root: string) {
    const handles = new Map<number, { fd?: number; dir?: string; listed?: boolean }>();
    let nextHandle = 1;
    const local = (remote: string) => path.join(root, path.posix.normalize(`/${remote}`));
    const handleOf = (buffer: Buffer) => handles.get(buffer.readUInt32BE(0));
    const newHandle = (entry: { fd?: number; dir?: string }) => {
        const id = nextHandle++;
        handles.set(id, entry);
        const buffer = Buffer.alloc(4);
        buffer.writeUInt32BE(id);
        return buffer;
    };
    const attrs = (stats: fs.Stats): Attributes => ({
        mode: stats.mode, uid: stats.uid, gid: stats.gid, size: stats.size,
        atime: Math.floor(stats.atimeMs / 1000), mtime: Math.floor(stats.mtimeMs / 1000),
    });
    const guarded = (reqid: number, work: () => void) => {
        try {
            work();
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            sftp.status(reqid, code === 'ENOENT' ? STATUS_CODE.NO_SUCH_FILE : code === 'EACCES' ? STATUS_CODE.PERMISSION_DENIED : STATUS_CODE.FAILURE);
        }
    };

    sftp.on('OPEN', (reqid, filename, flags, attributes) => guarded(reqid, () => {
        const mode = ssh2.utils.sftp.flagsToString(flags) ?? 'r';
        const fd = fs.openSync(local(filename), mode, attributes.mode ?? 0o644);
        sftp.handle(reqid, newHandle({ fd }));
    }));
    sftp.on('WRITE', (reqid, handle, offset, data) => guarded(reqid, () => {
        fs.writeSync(handleOf(handle)!.fd!, data, 0, data.length, offset);
        sftp.status(reqid, STATUS_CODE.OK);
    }));
    sftp.on('READ', (reqid, handle, offset, length) => guarded(reqid, () => {
        const buffer = Buffer.alloc(length);
        const read = fs.readSync(handleOf(handle)!.fd!, buffer, 0, length, offset);
        if (read === 0) sftp.status(reqid, STATUS_CODE.EOF);
        else sftp.data(reqid, buffer.subarray(0, read));
    }));
    sftp.on('FSTAT', (reqid, handle) => guarded(reqid, () => sftp.attrs(reqid, attrs(fs.fstatSync(handleOf(handle)!.fd!)))));
    sftp.on('FSETSTAT', (reqid) => sftp.status(reqid, STATUS_CODE.OK));
    sftp.on('SETSTAT', (reqid) => sftp.status(reqid, STATUS_CODE.OK));
    sftp.on('CLOSE', (reqid, handle) => guarded(reqid, () => {
        const entry = handleOf(handle);
        if (entry?.fd !== undefined) fs.closeSync(entry.fd);
        handles.delete(handle.readUInt32BE(0));
        sftp.status(reqid, STATUS_CODE.OK);
    }));
    const stat = (reqid: number, file: string) => guarded(reqid, () => sftp.attrs(reqid, attrs(fs.statSync(local(file)))));
    sftp.on('STAT', stat);
    sftp.on('LSTAT', stat);
    sftp.on('OPENDIR', (reqid, dir) => guarded(reqid, () => {
        if (!fs.statSync(local(dir)).isDirectory()) throw Object.assign(new Error(), { code: 'ENOTDIR' });
        sftp.handle(reqid, newHandle({ dir: local(dir) }));
    }));
    sftp.on('READDIR', (reqid, handle) => guarded(reqid, () => {
        const entry = handleOf(handle)!;
        if (entry.listed) return sftp.status(reqid, STATUS_CODE.EOF);
        entry.listed = true;
        sftp.name(reqid, fs.readdirSync(entry.dir!).map((name) => ({
            filename: name, longname: name, attrs: attrs(fs.statSync(path.join(entry.dir!, name))),
        })));
    }));
    sftp.on('MKDIR', (reqid, dir, attributes) => guarded(reqid, () => {
        fs.mkdirSync(local(dir), { mode: attributes.mode ?? 0o755 });
        sftp.status(reqid, STATUS_CODE.OK);
    }));
    sftp.on('REMOVE', (reqid, file) => guarded(reqid, () => {
        fs.unlinkSync(local(file));
        sftp.status(reqid, STATUS_CODE.OK);
    }));
    sftp.on('RENAME', (reqid, from, to) => guarded(reqid, () => {
        // SFTP v3 semantics: renaming onto an existing file fails.
        if (fs.existsSync(local(to))) throw new Error('exists');
        fs.renameSync(local(from), local(to));
        sftp.status(reqid, STATUS_CODE.OK);
    }));
    sftp.on('REALPATH', (reqid, file) => {
        const resolved = path.posix.normalize(`/${file}`);
        sftp.name(reqid, [{ filename: resolved, longname: resolved, attrs: {} as Attributes }]);
    });
}
