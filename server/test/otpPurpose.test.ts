import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { sendOtp, verifyOtp } from '../src/domain/identity/otp.js';
import { lastLoggedCode } from '../src/domain/identity/sms.js';
import { World } from './world.js';

/** One-time codes are checked only for the purpose and subject they were sent for (decisions/0390). */
let w: World;
beforeAll(async () => {
    w = await World.build();
});

/** Send a code and make the number ready for another one at once (the resend wait is not under test here). */
async function sent(mobile: string, use: Parameters<typeof sendOtp>[2]): Promise<string> {
    lastLoggedCode.delete(mobile);
    await sendOtp(mobile, null, use);
    await db().updateTable('otp_codes').set({ created_at: new Date(Date.now() - 3600_000) }).where('mobile', '=', mobile).execute();
    return lastLoggedCode.get(mobile)!;
}

describe('one-time codes by purpose', () => {
    it('never lets a staff sign-in code confirm a patient number, or the other way round', async () => {
        const mobile = '09121231001';
        const staff = await sent(mobile, { purpose: 'staff_sign_in' });
        expect(await verifyOtp(mobile, staff, { purpose: 'patient_mobile_change', subject: 'patient:1' })).toBe(false);
        expect(await verifyOtp(mobile, staff, { purpose: 'staff_sign_in' })).toBe(true);

        const patient = await sent(mobile, { purpose: 'patient_mobile_change', subject: 'patient:1' });
        expect(await verifyOtp(mobile, patient, { purpose: 'staff_sign_in' })).toBe(false);
        // Bound to its patient too: the same clinic's other record cannot take it.
        expect(await verifyOtp(mobile, patient, { purpose: 'patient_mobile_change', subject: 'patient:2' })).toBe(false);
        expect(await verifyOtp(mobile, patient, { purpose: 'patient_mobile_change', subject: 'patient:1' })).toBe(true);
        // Spent once used.
        expect(await verifyOtp(mobile, patient, { purpose: 'patient_mobile_change', subject: 'patient:1' })).toBe(false);
    });

    it('keeps a staff code usable while a patient code for the same number is newer', async () => {
        const mobile = '09121231002';
        const staff = await sent(mobile, { purpose: 'staff_sign_in' });
        await sent(mobile, { purpose: 'patient_mobile_change', subject: 'patient:7' });
        expect(await verifyOtp(mobile, staff, { purpose: 'staff_sign_in' })).toBe(true);
    });

    it('never accepts a code written before purposes existed', async () => {
        const mobile = '09121231003';
        const code = await sent(mobile, { purpose: 'staff_sign_in' });
        await db().updateTable('otp_codes').set({ purpose: 'legacy' }).where('mobile', '=', mobile).execute();
        expect(await verifyOtp(mobile, code, { purpose: 'staff_sign_in' })).toBe(false);
    });

    it('counts every purpose of a number together for the resend wait', async () => {
        const mobile = '09121231004';
        await sendOtp(mobile, null, { purpose: 'staff_sign_in' });
        await expect(sendOtp(mobile, null, { purpose: 'patient_mobile_change', subject: 'patient:3' })).rejects.toMatchObject({ errors: { mobile: expect.any(String) } });
    });
});
