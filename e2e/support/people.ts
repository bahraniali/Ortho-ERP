/**
 * The people of the e2e clinic, shared by the seed (serve.mts) and the specs. Mobiles are made-up test
 * numbers; the password is the one every seeded staff account gets in the e2e database only.
 * Never: reuse these accounts or this password outside the throw-away `*_e2e` database.
 */
export const E2E_PASSWORD = 'e2e-pass-1234';

/** A staff account: its mobile, its display name and the role it signs in with. */
export interface StaffAccount {
    key: 'manager' | 'reception' | 'doctorB' | 'assistant';
    mobile: string;
    name: string;
}

/** The owner: the clinic's manager and its first doctor (doctor A, an orthodontist), as a pilot clinic runs. */
export const MANAGER: StaffAccount = { key: 'manager', mobile: '09120000101', name: 'دکتر سارا احمدی' };
/** The front desk. */
export const RECEPTION: StaffAccount = { key: 'reception', mobile: '09120000102', name: 'مریم پذیرش' };
/** A second doctor (general dentist), for the combined scenario's filling. */
export const DOCTOR_B: StaffAccount = { key: 'doctorB', mobile: '09120000103', name: 'دکتر بهرام نیکو' };

/** A chairside assistant, for «دانشنامه» (decisions/0340): assigned to doctor A, reads the doctor's essentials. */
export const ASSISTANT: StaffAccount = { key: 'assistant', mobile: '09120000104', name: 'نگار دستیار' };

export const STAFF: StaffAccount[] = [MANAGER, RECEPTION, DOCTOR_B, ASSISTANT];
