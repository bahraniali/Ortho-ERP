/**
 * Which network addresses an outside connection the clinic makes on a person's say-so may reach (security review
 * 2026-12-18): a backup destination's S3 endpoint or SFTP host is typed by a clinic's manager, and on a server that
 * holds many clinics it must never become a way to reach the server itself, its private network or the cloud's
 * metadata service.
 *
 * Guarantees: an address is checked after the name is resolved (every address the name has, not just the first);
 * loopback, private (RFC 1918, unique-local, CGNAT), link-local, unspecified, multicast and reserved ranges are
 * refused, IPv4-mapped IPv6 addresses by their IPv4 address. Every error is in Persian and names only the host typed.
 * Never: log or return the addresses a name resolved to, or follow a name a second time after it was checked
 * (callers connect to the address `publicAddressOf` returns when their client allows it).
 */
import dns from 'node:dns/promises';
import net from 'node:net';

const blocked = new net.BlockList();
for (const [range, bits] of [
    ['0.0.0.0', 8], // "this network"
    ['10.0.0.0', 8],
    ['100.64.0.0', 10], // carrier-grade NAT
    ['127.0.0.0', 8],
    ['169.254.0.0', 16], // link-local, the cloud metadata service
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4], // multicast
    ['240.0.0.0', 4], // reserved and broadcast
] as const) blocked.addSubnet(range, bits, 'ipv4');
for (const [range, bits] of [
    ['::', 128],
    ['::1', 128],
    ['64:ff9b::', 96], // NAT64 can reach IPv4 private ranges
    ['100::', 64],
    ['2001:db8::', 32],
    ['fc00::', 7], // unique local
    ['fe80::', 10], // link-local
    ['ff00::', 8], // multicast
] as const) blocked.addSubnet(range, bits, 'ipv6');

/** True when `ip` (a literal IPv4 or IPv6 address) is loopback, private, link-local or otherwise not public. Pure. */
export function isNonPublicAddress(ip: string): boolean {
    const family = net.isIP(ip);
    if (family === 4) return blocked.check(ip, 'ipv4');
    if (family !== 6) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped) return blocked.check(mapped[1], 'ipv4');
    return blocked.check(ip, 'ipv6');
}

/**
 * Names that are the server itself or a local network by their spelling alone, checked without resolving them (a
 * saved setting is checked before anyone connects). Pure.
 */
export function isLocalName(host: string): boolean {
    const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (net.isIP(h)) return isNonPublicAddress(h);
    return h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || !h.includes('.');
}

/** The error for a host that leads inside; the same words for the form and for a run. */
export function nonPublicHostError(host: string): Error {
    return new Error(`نشانی «${host}» به خود سرور یا شبکهٔ داخلی می‌رسد؛ اینجا فقط نشانی‌های اینترنتی پذیرفته می‌شود.`);
}

/** Resolves a name to its addresses; replaced in tests, which never reach a real DNS server. */
export type Resolver = (host: string) => Promise<string[]>;

const systemResolver: Resolver = async (host) => (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/**
 * The address to connect to for `host`: the literal address itself, else the first address the name resolves to,
 * once every address it resolves to is public.
 * @throws Error (Persian) when the name does not resolve, or when any of its addresses is not public.
 */
export async function publicAddressOf(host: string, resolve: Resolver = systemResolver): Promise<string> {
    const bare = host.trim().replace(/^\[|\]$/g, '');
    if (net.isIP(bare)) {
        if (isNonPublicAddress(bare)) throw nonPublicHostError(host);
        return bare;
    }
    let addresses: string[];
    try {
        addresses = await resolve(bare);
    } catch {
        throw new Error(`نشانی «${host}» پیدا نشد؛ نام سرور را بررسی کنید.`);
    }
    if (!addresses.length) throw new Error(`نشانی «${host}» پیدا نشد؛ نام سرور را بررسی کنید.`);
    if (addresses.some(isNonPublicAddress)) throw nonPublicHostError(host);
    return addresses[0];
}
