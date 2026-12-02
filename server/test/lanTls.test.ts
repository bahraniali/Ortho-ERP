import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { connectLink, ensureLanCertificates, groupFingerprint, lanCaFingerprint } from '../src/domain/system/lan.js';

const names = { dns: ['localhost', 'reception', 'reception.local'], ips: ['127.0.0.1', '192.168.1.20'] };
let dir: string;

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortho-lan-'));
    config.desktop.tlsDir = dir;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const read = (f: string) => new X509Certificate(fs.readFileSync(f));
const days = (n: number) => n * 86_400_000;

describe('LAN certificates (contract §13.2)', () => {
    it('makes a private CA and a server certificate for every LAN name and address', async () => {
        expect(lanCaFingerprint()).toBeNull();
        const now = new Date('2026-11-07T06:00:00Z');
        const r = await ensureLanCertificates(now, names);

        const ca = read(path.join(dir, 'ca.crt'));
        expect(ca.ca).toBe(true);
        expect(r.caFingerprint).toMatch(/^[0-9a-f]{64}$/);
        expect(r.caFingerprint).toBe(ca.fingerprint256.replaceAll(':', '').toLowerCase());
        expect(lanCaFingerprint()).toBe(r.caFingerprint);
        expect(new Date(ca.validTo).getTime() - now.getTime()).toBeGreaterThan(days(3640));

        const server = read(r.certFile);
        expect(server.ca).toBe(false);
        expect(server.verify(ca.publicKey)).toBe(true);
        expect(server.checkHost('reception.local')).toBe('reception.local');
        expect(server.checkIP('192.168.1.20')).toBe('192.168.1.20');
        expect(server.checkIP('127.0.0.1')).toBe('127.0.0.1');
        expect(Math.round((new Date(server.validTo).getTime() - now.getTime()) / days(1))).toBe(825);
        expect(fs.readFileSync(r.keyFile, 'utf8')).toContain('PRIVATE KEY');
        expect(r.serverIssued).toBe(true);
    });

    it('keeps both certificates while nothing changed', async () => {
        const now = new Date('2026-11-07T06:00:00Z');
        const first = await ensureLanCertificates(now, names);
        const pem = fs.readFileSync(first.certFile, 'utf8');
        const again = await ensureLanCertificates(new Date(now.getTime() + days(10)), names);
        expect(again.serverIssued).toBe(false);
        expect(fs.readFileSync(again.certFile, 'utf8')).toBe(pem);
    });

    it('reissues the server certificate for a new address or 30 days before it ends, never the CA', async () => {
        const now = new Date('2026-11-07T06:00:00Z');
        const first = await ensureLanCertificates(now, names);

        const moved = await ensureLanCertificates(now, { ...names, ips: [...names.ips, '10.0.0.7'] });
        expect(moved.serverIssued).toBe(true);
        expect(moved.caFingerprint).toBe(first.caFingerprint);
        expect(read(moved.certFile).checkIP('10.0.0.7')).toBe('10.0.0.7');

        const late = await ensureLanCertificates(new Date(now.getTime() + days(825 - 29)), { ...names, ips: [...names.ips, '10.0.0.7'] });
        expect(late.serverIssued).toBe(true);
        expect(late.caFingerprint).toBe(first.caFingerprint);
    });

    it('serves TLS that a client pinning only the CA accepts', async () => {
        const r = await ensureLanCertificates(new Date(), names);
        const server = https.createServer({ cert: fs.readFileSync(r.certFile), key: fs.readFileSync(r.keyFile) }, (_req, res) => res.end('ok'));
        await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
        try {
            const port = (server.address() as AddressInfo).port;
            const body = await new Promise<string>((resolve, reject) => {
                https
                    .get({ host: '127.0.0.1', port, ca: fs.readFileSync(path.join(dir, 'ca.crt')) }, (res) => {
                        let text = '';
                        res.on('data', (c) => (text += c));
                        res.on('end', () => resolve(text));
                    })
                    .on('error', reject);
            });
            expect(body).toBe('ok');
        } finally {
            server.close();
        }
    });

    it('shows the fingerprint grouped and builds the shell\'s connect link', () => {
        expect(groupFingerprint('abcdef0123')).toBe('AB:CD:EF:01:23');
        expect(connectLink({ url: 'https://192.168.1.20:8100', fingerprint: 'ab'.repeat(32), serverId: 'f'.repeat(32) })).toBe(
            `orthoclinic://connect?url=https%3A%2F%2F192.168.1.20%3A8100&fp=${'ab'.repeat(32)}&id=${'f'.repeat(32)}`,
        );
    });
});
