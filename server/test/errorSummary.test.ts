import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/lib/errors.js';
import { errorSummary } from '../src/lib/logger.js';

describe('errorSummary', () => {
    it('keeps the class, the database error name and the status, never the message', () => {
        const db = Object.assign(new Error("Lock wait timeout exceeded; UPDATE patients SET mobile='09120000000'"), { code: 'ER_LOCK_WAIT_TIMEOUT' });
        expect(errorSummary(db)).toEqual({ type: 'Error', db_error: 'ER_LOCK_WAIT_TIMEOUT' });
        expect(errorSummary(new HttpError(503, 'https://x/?token=secret'))).toEqual({ type: 'HttpError', status: 503 });
        expect(JSON.stringify(errorSummary(db))).not.toContain('0912');
        expect(errorSummary(undefined)).toEqual({ type: 'undefined' });
    });
});
