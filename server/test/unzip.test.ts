import { zipSync } from 'fflate';
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ValidationError } from '../src/lib/errors.js';
import { unzipAsync, ZipError } from '../src/lib/unzip.js';

/** lib/unzip.ts (decisions/0238): a ZIP inflated off the event loop, sizes and CRCs checked. */
describe('unzipAsync', () => {
    const big = (seed: number) => Uint8Array.from({ length: 3 * 1024 * 1024 }, (_, i) => (i * seed) % 251);
    const central = (zip: Buffer, nth = 0) => {
        let at = -4;
        for (let i = 0; i <= nth; i++) at = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), at + 4);
        return at;
    };

    /** One stored entry with every size in ZIP64 form; `count` forges the ZIP64 record's entry count. */
    const zip64 = (count = 1) => {
        const data = Buffer.from('zip64 stored');
        const name = Buffer.from('z.txt');
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt32LE(crc32(data), 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        const extra = Buffer.alloc(28);
        extra.writeUInt16LE(0x0001, 0);
        extra.writeUInt16LE(24, 2);
        extra.writeBigUInt64LE(BigInt(data.length), 4);
        extra.writeBigUInt64LE(BigInt(data.length), 12);
        extra.writeBigUInt64LE(0n, 20);
        const dir = Buffer.alloc(46);
        dir.writeUInt32LE(0x02014b50, 0);
        dir.writeUInt32LE(crc32(data), 16);
        dir.writeUInt32LE(0xffffffff, 20);
        dir.writeUInt32LE(0xffffffff, 24);
        dir.writeUInt16LE(name.length, 28);
        dir.writeUInt16LE(extra.length, 30);
        dir.writeUInt32LE(0xffffffff, 42);
        const dirAt = local.length + name.length + data.length;
        const dirBytes = dir.length + name.length + extra.length;
        const z64 = Buffer.alloc(56);
        z64.writeUInt32LE(0x06064b50, 0);
        z64.writeBigUInt64LE(BigInt(count), 32);
        z64.writeBigUInt64LE(BigInt(dirBytes), 40);
        z64.writeBigUInt64LE(BigInt(dirAt), 48);
        const locator = Buffer.alloc(20);
        locator.writeUInt32LE(0x07064b50, 0);
        locator.writeBigUInt64LE(BigInt(dirAt + dirBytes), 8);
        const end = Buffer.alloc(22);
        end.writeUInt32LE(0x06054b50, 0);
        end.writeUInt16LE(0xffff, 8);
        end.writeUInt16LE(0xffff, 10);
        end.writeUInt32LE(0xffffffff, 12);
        end.writeUInt32LE(0xffffffff, 16);
        return Buffer.concat([local, name, data, dir, name, extra, z64, locator, end]);
    };

    it('inflates deflated and stored entries, keeping only what the filter keeps', async () => {
        const zip = zipSync({ 'a.bin': big(7), 'b.bin': [big(13), { level: 0 }], 'skip.txt': new Uint8Array([1, 2, 3]) });
        const seen: string[] = [];
        const files = await unzipAsync(zip, (f) => (seen.push(`${f.name}:${f.compression}`), f.name.endsWith('.bin')));
        expect(seen).toEqual(['a.bin:8', 'b.bin:0', 'skip.txt:8']);
        expect(Object.keys(files)).toEqual(['a.bin', 'b.bin']);
        expect(Buffer.from(files['a.bin']).equals(Buffer.from(big(7)))).toBe(true);
        expect(Buffer.from(files['b.bin']).equals(Buffer.from(big(13)))).toBe(true);
    });

    it('reads entries with a data descriptor (sizes only in the central directory), as Python streams them', async () => {
        const zip = Buffer.from('UEsDBBQACAAIANNSZl0AAAAAAAAAAAAAAAAIAAAAZGQvYi50eHRLSS1OLsosKMkvUkgZbkwAUEsHCIr0mrUQAAAA3AAAAFBLAQIUAxQACAAIANNSZl2K9Jq1EAAAANwAAAAIAAAAAAAAAAAAAACAAQAAAABkZC9iLnR4dFBLBQYAAAAAAQABADYAAABGAAAAAAA=', 'base64');
        expect(Buffer.from((await unzipAsync(zip, () => true))['dd/b.txt']).toString()).toBe('descriptor '.repeat(20));
    });

    it('reads ZIP64 sizes and offsets from the extra field and the ZIP64 end record', async () => {
        const files = await unzipAsync(zip64(), (f) => (expect(f.originalSize).toBe(12), true));
        expect(Buffer.from(files['z.txt']).toString()).toBe('zip64 stored');
    });

    it('rejects with the error the filter throws, before inflating anything', async () => {
        const refusal = ValidationError.of('file', 'too many');
        const zip = zipSync({ 'a.bin': big(3), 'b.bin': big(5) });
        await expect(unzipAsync(zip, (f) => { if (f.name === 'b.bin') throw refusal; return true; })).rejects.toBe(refusal);
    });

    it('refuses a broken ZIP, a lying size either way, a wrong CRC and an unknown method', async () => {
        await expect(unzipAsync(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), () => true)).rejects.toBeInstanceOf(ZipError);
        const patched = (offset: number, value: number, bits: 16 | 32 = 32) => {
            const zip = Buffer.from(zipSync({ 'bomb.bin': new Uint8Array(50 * 1024 * 1024) }));
            if (bits === 32) zip.writeUInt32LE(value, central(zip) + offset);
            else zip.writeUInt16LE(value, central(zip) + offset);
            return zip;
        };
        const liar = patched(24, 1);
        const started = Date.now();
        await expect(unzipAsync(liar, () => true)).rejects.toThrow(/past its declared size/);
        expect(Date.now() - started).toBeLessThan(500);
        await expect(unzipAsync(patched(24, 60 * 1024 * 1024), () => true)).rejects.toThrow(/short of its declared size/);
        await expect(unzipAsync(patched(16, 12345), () => true)).rejects.toThrow(/CRC/);
        await expect(unzipAsync(patched(10, 12, 16), () => true)).rejects.toThrow(/unknown compression/);
        const stored = Buffer.from(zipSync({ 's.bin': [new Uint8Array([1, 2, 3]), { level: 0 }] }));
        stored.writeUInt32LE(7, central(stored) + 16);
        await expect(unzipAsync(stored, () => true)).rejects.toThrow(/CRC/);
    });

    it('refuses a directory bomb by its declared count, before reading an entry', async () => {
        const seen: string[] = [];
        await expect(unzipAsync(zip64(2_500_000), (f) => (seen.push(f.name), true))).rejects.toThrow(/more than 65535 entries/);
        const small = Buffer.from(zipSync({ 'a.txt': new Uint8Array([1]) }));
        small.writeUInt16LE(5000, small.length - 12);
        await expect(unzipAsync(small, (f) => (seen.push(f.name), true))).rejects.toThrow(/directory is smaller/);
        expect(seen).toEqual([]);
    });

    it('gives the event loop a turn while reading a long directory', async () => {
        const folders = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`d${i}/`, new Uint8Array(0)]));
        const zip = zipSync(folders);
        let turned = false;
        let turnedBeforeTheEnd = false;
        setImmediate(() => { turned = true; });
        let n = 0;
        expect(await unzipAsync(zip, () => { if (++n === 5000) turnedBeforeTheEnd = turned; return false; })).toEqual({});
        expect(turnedBeforeTheEnd).toBe(true);
    });

    it('caps the entries kept, and unpacks empty files without an inflater', async () => {
        const many = Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`e${i}.txt`, new Uint8Array(0)]));
        await expect(unzipAsync(zipSync(many), () => true)).rejects.toThrow(/more than 1000 entries to unpack/);
        const files = await unzipAsync(zipSync({ 'a.txt': new Uint8Array(0), 'b.txt': [new Uint8Array(0), { level: 0 }] }), () => true);
        expect([files['a.txt'].length, files['b.txt'].length]).toEqual([0, 0]);
    });

    it('unpacks a name listed twice once, keeping the last entry', async () => {
        const zip = Buffer.from(zipSync({ 'a.txt': Buffer.from('first'), 'b.txt': Buffer.from('second') }));
        for (let at = zip.indexOf('b.txt'); at >= 0; at = zip.indexOf('b.txt', at + 1)) zip.write('a', at);
        const seen: string[] = [];
        const files = await unzipAsync(zip, (f) => (seen.push(f.name), true));
        expect(seen).toEqual(['a.txt', 'a.txt']);
        expect(Object.keys(files)).toEqual(['a.txt']);
        expect(Buffer.from(files['a.txt']).toString()).toBe('second');
    });

    it('refuses an encrypted entry only when the filter keeps it', async () => {
        const zip = Buffer.from(zipSync({ '.DS_Store': new Uint8Array([1, 2]), 'p.txt': Buffer.from('page') }));
        zip.writeUInt16LE(1, central(zip) + 8);
        const files = await unzipAsync(zip, (f) => !f.name.startsWith('.'));
        expect(Object.keys(files)).toEqual(['p.txt']);
        await expect(unzipAsync(zip, () => true)).rejects.toThrow(/encrypted/);
    });
});
