/**
 * Hashing of short secrets (sign-in codes, local passwords) with bcrypt.
 * Never: compare a secret with `===`; verifySecret is the only check.
 */
import bcrypt from 'bcryptjs';

export const hashSecret = (plain: string) => bcrypt.hash(plain, 10);
export const verifySecret = (plain: string, hash: string) => bcrypt.compare(plain, hash);
