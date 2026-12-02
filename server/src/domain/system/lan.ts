/**
 * HTTPS on the clinic's network for the Windows desktop edition (docs/desktop/contract.md §13.2,
 * decisions/0368): the clinic server makes its own private CA once and, from it, the certificate
 * it serves on the LAN. The shell and trust-server.ps1 pin the **CA's** fingerprint, so the server
 * certificate can be reissued (a new IP address from the router, the end of its 825 days) without
 * any client noticing.
 *
 * Rules: the CA is made once and kept (10 years); a missing or broken CA is the only reason to make
 * a new one, and then every client must pin again. The server certificate names localhost,
 * 127.0.0.1, the computer's name, `<name>.local` and every current IPv4 address, and is reissued
 * when one is missing or 30 days before it ends. Keys are written before certificates, each by a
 * rename, mode 600 (on Windows the data folder's ACL is what protects them).
 *
 * Why a JavaScript library (node-forge) and not OpenSSL: Windows has no OpenSSL binary and Node
 * can check certificates but not make them. Keys come from Node's own crypto.
 *
 * Never: send a private key anywhere, or make a certificate for a name that is not this computer's.
 */
import { createPrivateKey, generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import forge from 'node-forge';
import { config } from '../../config.js';

const DAY_MS = 86_400_000;
const CA_DAYS = 3650;
/** The longest life Apple's and Chrome's clients accept for a server certificate. */
const SERVER_DAYS = 825;
const RENEW_BEFORE_DAYS = 30;

/** The names and addresses the server certificate must cover. */
export interface LanNames {
    dns: string[];
    ips: string[];
}

/** Where the certificates are and the CA's fingerprint to pin; `serverIssued` says this call made a new server certificate. */
export interface LanCertificates {
    caFingerprint: string;
    certFile: string;
    keyFile: string;
    serverIssued: boolean;
}

const file = (name: string) => path.join(config.desktop.tlsDir, name);

/**
 * Makes the CA when there is none and the server certificate when it is missing, lacks a name or
 * address of `names`, or ends within 30 days. Called at start and every few minutes by main.ts,
 * and by `cli lan:cert`. Side effect: writes ca.crt, ca.key, server.crt and server.key in TLS_DIR.
 */
export async function ensureLanCertificates(now = new Date(), names = lanNames()): Promise<LanCertificates> {
    fs.mkdirSync(config.desktop.tlsDir, { recursive: true, mode: 0o700 });
    const ca = loadCa(now) ?? makeCa(now);
    const serverIssued = !serverCertificateCovers(ca.x509, names, now);
    if (serverIssued) issueServerCertificate(ca, names, now);
    return { caFingerprint: fingerprintOf(ca.x509), certFile: file('server.crt'), keyFile: file('server.key'), serverIssued };
}

/** Lowercase hex SHA-256 of the CA certificate's DER, or null before the CA exists. */
export function lanCaFingerprint(): string | null {
    try {
        return fingerprintOf(new X509Certificate(fs.readFileSync(file('ca.crt'))));
    } catch {
        return null;
    }
}

/** The CA certificate (PEM) for GET /api/desktop/v1/ca.crt, or null before it exists. */
export function lanCaCertificate(): string | null {
    try {
        return fs.readFileSync(file('ca.crt'), 'utf8');
    } catch {
        return null;
    }
}

/** This computer's names and IPv4 addresses as they are now. */
export function lanNames(): LanNames {
    const host = os.hostname().toLowerCase();
    // A Windows computer name may hold characters a DNS name cannot; then only the addresses name it.
    const dns = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(host) ? ['localhost', host, `${host}.local`] : ['localhost'];
    return { dns, ips: ['127.0.0.1', ...lanAddresses()] };
}

/** The IPv4 addresses other PCs in the clinic can reach this one at. */
export function lanAddresses(): string[] {
    const found = Object.values(os.networkInterfaces())
        .flat()
        .filter((a): a is os.NetworkInterfaceInfo => !!a && a.family === 'IPv4' && !a.internal)
        .map((a) => a.address);
    return [...new Set(found)];
}

/** `ab12…` as `AB:12:…`, the way the page shows it for reading aloud. */
export function groupFingerprint(hex: string): string {
    return (hex.toUpperCase().match(/.{1,2}/g) ?? []).join(':');
}

/** The QR and manual link the shell understands (contract §13.2). */
export function connectLink(p: { url: string; fingerprint: string; serverId: string }): string {
    return `orthoclinic://connect?url=${encodeURIComponent(p.url)}&fp=${p.fingerprint}&id=${encodeURIComponent(p.serverId)}`;
}

interface Ca {
    x509: X509Certificate;
    cert: forge.pki.Certificate;
    key: forge.pki.rsa.PrivateKey;
}

function fingerprintOf(cert: X509Certificate): string {
    return cert.fingerprint256.replaceAll(':', '').toLowerCase();
}

/** The CA on disk when it is whole: certificate and key match, it is a CA and it has not ended. */
function loadCa(now: Date): Ca | null {
    try {
        const certPem = fs.readFileSync(file('ca.crt'), 'utf8');
        const keyPem = fs.readFileSync(file('ca.key'), 'utf8');
        const x509 = new X509Certificate(certPem);
        if (!x509.ca || !x509.checkPrivateKey(createPrivateKey(keyPem)) || new Date(x509.validTo) <= now) return null;
        return { x509, cert: forge.pki.certificateFromPem(certPem), key: forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey };
    } catch {
        return null;
    }
}

function makeCa(now: Date): Ca {
    const { key, publicKey, pem } = newRsaKey();
    const cert = forge.pki.createCertificate();
    cert.publicKey = publicKey;
    cert.serialNumber = serialNumber();
    cert.validity.notBefore = new Date(now.getTime() - DAY_MS);
    cert.validity.notAfter = new Date(now.getTime() + CA_DAYS * DAY_MS);
    const subject = [
        { name: 'commonName', value: 'Ortho Clinic LAN CA' },
        { name: 'organizationName', value: 'Ortho Clinic' },
    ];
    cert.setSubject(subject);
    cert.setIssuer(subject);
    cert.setExtensions([
        { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
        { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
        { name: 'subjectKeyIdentifier' },
    ]);
    cert.sign(key, forge.md.sha256.create());
    const certPem = forge.pki.certificateToPem(cert);
    writeAtomically(file('ca.key'), pem);
    writeAtomically(file('ca.crt'), certPem);
    return { x509: new X509Certificate(certPem), cert, key };
}

/** True when server.crt is signed by this CA, matches server.key, covers every name and lives 30 more days. */
function serverCertificateCovers(ca: X509Certificate, names: LanNames, now: Date): boolean {
    try {
        const x509 = new X509Certificate(fs.readFileSync(file('server.crt')));
        if (!x509.verify(ca.publicKey) || !x509.checkPrivateKey(createPrivateKey(fs.readFileSync(file('server.key'))))) return false;
        if (new Date(x509.validTo).getTime() - now.getTime() < RENEW_BEFORE_DAYS * DAY_MS) return false;
        return names.dns.every((n) => x509.checkHost(n) === n) && names.ips.every((ip) => x509.checkIP(ip) === ip);
    } catch {
        return false;
    }
}

function issueServerCertificate(ca: Ca, names: LanNames, now: Date): void {
    const { key, publicKey, pem } = newRsaKey();
    const cert = forge.pki.createCertificate();
    cert.publicKey = publicKey;
    cert.serialNumber = serialNumber();
    // An hour back for a client whose clock is a little behind; the whole life stays 825 days.
    cert.validity.notBefore = new Date(now.getTime() - 3_600_000);
    cert.validity.notAfter = new Date(cert.validity.notBefore.getTime() + SERVER_DAYS * DAY_MS);
    cert.setSubject([{ name: 'commonName', value: names.dns.find((n) => n !== 'localhost') ?? 'localhost' }]);
    cert.setIssuer(ca.cert.subject.attributes);
    cert.setExtensions([
        { name: 'basicConstraints', cA: false, critical: true },
        { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames: [...names.dns.map((value) => ({ type: 2, value })), ...names.ips.map((ip) => ({ type: 7, ip }))] },
        { name: 'subjectKeyIdentifier' },
        { name: 'authorityKeyIdentifier', keyIdentifier: ca.cert.generateSubjectKeyIdentifier().getBytes() },
    ]);
    cert.sign(ca.key, forge.md.sha256.create());
    writeAtomically(file('server.key'), pem);
    writeAtomically(file('server.crt'), forge.pki.certificateToPem(cert));
}

/** RSA 2048 made by Node (fast, native) and handed to forge for signing. */
function newRsaKey(): { key: forge.pki.rsa.PrivateKey; publicKey: forge.pki.rsa.PublicKey; pem: string } {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }) as string;
    const key = forge.pki.privateKeyFromPem(pem) as forge.pki.rsa.PrivateKey;
    return { key, publicKey: forge.pki.setRsaPublicKey(key.n, key.e), pem };
}

/** A random positive serial (the leading 01 keeps it positive in DER). */
function serialNumber(): string {
    return `01${randomBytes(15).toString('hex')}`;
}

function writeAtomically(target: string, text: string): void {
    const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, target);
}
