/**
 * What the specs ask the harness (serve.mts) while a scenario runs: the base address and the SMS messages the
 * fake Ortho Core took, so a spec can read a signature code the way the patient reads it on their phone.
 * Never: reach anything but the harness's own control server on 127.0.0.1.
 */
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect } from 'playwright/test';

/** e2e/.out: the harness's address file, metrics and storage of one run. */
export const OUT_DIR = path.join(__dirname, '..', '.out');

interface HarnessFile {
    baseURL: string;
    control: string;
    clinicId: number;
}

function harness(): HarnessFile {
    return JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'harness.json'), 'utf8')) as HarnessFile;
}

/** The SMS messages sent to this mobile so far: the last one's text and how many there were. */
export async function smsTo(mobile: string): Promise<{ text: string; count: number }> {
    const res = await fetch(`${harness().control}/sms?mobile=${encodeURIComponent(mobile)}`);
    return (await res.json()) as { text: string; count: number };
}

/**
 * The six-digit signature code of the next message to this mobile after `countBefore` messages. Fails the test
 * when no new message comes within the expect timeout: the code went to someone else, or nowhere.
 */
export async function signatureCodeSentTo(mobile: string, countBefore: number): Promise<string> {
    let code = '';
    await expect
        .poll(async () => {
            const sms = await smsTo(mobile);
            code = sms.count > countBefore ? (sms.text.match(/کد امضای[^\n]*?(\d{6})/)?.[1] ?? '') : '';
            return code;
        }, { message: `a signature code SMS to ${mobile}` })
        .not.toBe('');
    return code;
}

const handedOut = new Set<string>();

/**
 * A made-up mobile no other scenario uses in this run (the database is shared by the whole run), so the SMS a
 * spec reads is the one its own patient or guardian got.
 */
export function uniqueMobile(): string {
    for (;;) {
        const mobile = `0935${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;
        if (!handedOut.has(mobile)) {
            handedOut.add(mobile);
            return mobile;
        }
    }
}
