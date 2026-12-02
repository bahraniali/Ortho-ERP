/**
 * The clinic server announces itself on the clinic's network (docs/desktop/contract.md §13.2,
 * decisions/0368): mDNS/DNS-SD service `_ortho-clinic._tcp`, so the shell on a reception PC finds
 * it without anyone typing an address. The TXT record carries the CA fingerprint the shell pins,
 * the server id, the version and the mode; never a clinic's data beyond its name, which the
 * clinic's own network may see.
 *
 * Desktop edition only (MDNS, on by default there): a cloud server must not announce itself.
 * The address is a convenience: the shell still checks the pinned CA, so a fake announcement on
 * the LAN leads nowhere. Never: block start-up or crash the server when multicast is unavailable.
 */
import os from 'node:os';
import { Bonjour } from 'bonjour-service';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { clinicMode, serverId } from '../edition/edition.js';
import { lanCaFingerprint } from './lan.js';

/** DNS labels hold at most 63 bytes; Persian letters take two each. */
const MAX_LABEL_BYTES = 63;

/** What is published: bonjour-service's service config. */
export interface Announcement {
    name: string;
    type: 'ortho-clinic';
    protocol: 'tcp';
    port: number;
    disableIPv6: true;
    txt: { v: '1'; id: string; fp: string; ver: string; mode: string };
}

/**
 * The service record for these facts. The instance is the clinic's name cut to 63 bytes on a
 * whole letter, or the computer's name when there is none. IPv6 is left out: clinics' routers
 * hand out IPv4, and the certificate names IPv4 addresses only.
 */
export function announcement(p: { instance: string; port: number; serverId: string; fingerprint: string | null; version: string; mode: string }): Announcement {
    return {
        name: fitLabel(p.instance.trim() || os.hostname()),
        type: 'ortho-clinic',
        protocol: 'tcp',
        port: p.port,
        disableIPv6: true,
        txt: { v: '1', id: p.serverId, fp: p.fingerprint ?? '', ver: p.version, mode: p.mode },
    };
}

/**
 * Starts the announcement with the first clinic's name and returns the function that withdraws
 * it (a goodbye packet, so the shells forget it at once). A network without multicast logs a
 * warning and the server carries on.
 */
export async function startLanAnnouncement(): Promise<() => Promise<void>> {
    const first = await db().selectFrom('clinics').select('name').orderBy('id').limit(1).executeTakeFirst();
    const record = announcement({ instance: first?.name ?? '', port: config.port, serverId: serverId(), fingerprint: lanCaFingerprint(), version: config.version, mode: clinicMode() });
    try {
        const bonjour = new Bonjour(undefined, (err: unknown) => logger.warn({ err }, 'mDNS: the network refused the announcement'));
        bonjour.publish(record).on('error', (err: unknown) => logger.warn({ err }, 'mDNS: the announcement failed'));
        logger.info({ name: record.name, port: record.port }, 'mDNS: announcing _ortho-clinic._tcp');
        return () => new Promise<void>((done) => bonjour.unpublishAll(() => bonjour.destroy(() => done())));
    } catch (err) {
        logger.warn({ err }, 'mDNS: could not start; clients connect by address');
        return async () => {};
    }
}

function fitLabel(name: string): string {
    let out = '';
    for (const ch of name) {
        if (Buffer.byteLength(out + ch) > MAX_LABEL_BYTES) break;
        out += ch;
    }
    return out;
}
