import { describe, expect, it } from 'vitest';
import { backupState, dumpFileName, expiredBackupFiles, isBackupDue, lastScheduledAt, LATE_AFTER_HOURS } from '../src/domain/backup/desktop/schedule.js';

/** The backup's pure rules (docs/desktop/contract.md §13.4, decisions/0369); Tehran is UTC+03:30. */
describe('backup rules', () => {
    const hour = 3600_000;
    const day = 24 * hour;

    describe('the scheduled time', () => {
        it('is today at the hour once the hour has passed in Tehran', () => {
            // 2026-11-07 03:00 Tehran = 2026-11-06T23:30Z
            expect(lastScheduledAt(new Date('2026-11-07T00:00:00Z'), 2).toISOString()).toBe('2026-11-06T22:30:00.000Z');
        });

        it('is yesterday at the hour before the hour', () => {
            // 01:30 Tehran on 2026-11-07 is before 02:00, so the last one was 2026-11-06 02:00 Tehran.
            expect(lastScheduledAt(new Date('2026-11-06T22:00:00Z'), 2).toISOString()).toBe('2026-11-05T22:30:00.000Z');
        });
    });

    describe('due', () => {
        const now = new Date('2026-11-07T10:00:00Z');
        const scheduled = lastScheduledAt(now, 2);
        it('is not due without a folder', () => {
            expect(isBackupDue({ now, folderSet: false, hour: 2, lastOkStartedAt: null, lastAttemptAt: null })).toBe(false);
        });

        it('is due when nothing succeeded since the last scheduled time (a PC that was off at 2 o\'clock)', () => {
            expect(isBackupDue({ now, folderSet: true, hour: 2, lastOkStartedAt: new Date(scheduled.getTime() - hour), lastAttemptAt: null })).toBe(true);
            expect(isBackupDue({ now, folderSet: true, hour: 2, lastOkStartedAt: null, lastAttemptAt: null })).toBe(true);
        });

        it('is not due after a success since the scheduled time, manual ones included', () => {
            expect(isBackupDue({ now, folderSet: true, hour: 2, lastOkStartedAt: new Date(scheduled.getTime() + hour), lastAttemptAt: new Date(scheduled.getTime() + hour) })).toBe(false);
        });

        it('waits an hour after any attempt, so a missing USB disk is not retried every minute', () => {
            expect(isBackupDue({ now, folderSet: true, hour: 2, lastOkStartedAt: null, lastAttemptAt: new Date(now.getTime() - 30 * 60_000) })).toBe(false);
            expect(isBackupDue({ now, folderSet: true, hour: 2, lastOkStartedAt: null, lastAttemptAt: new Date(now.getTime() - 61 * 60_000) })).toBe(true);
        });
    });

    describe('state and the warning', () => {
        const now = new Date('2026-11-07T10:00:00Z');
        const base = { desktop: true, folderSet: true, configuredAt: new Date(now.getTime() - 10 * day), lastOkAt: new Date(now.getTime() - hour), lastFinishedFailed: false, now };
        it('is off on the cloud edition', () => {
            expect(backupState({ ...base, desktop: false })).toBe('off');
        });
        it('is unset without a folder', () => {
            expect(backupState({ ...base, folderSet: false })).toBe('unset');
        });
        it('is failed when the last run failed', () => {
            expect(backupState({ ...base, lastFinishedFailed: true })).toBe('failed');
        });
        it(`is ok within ${LATE_AFTER_HOURS} hours of the last success and late after`, () => {
            expect(LATE_AFTER_HOURS).toBe(36);
            expect(backupState({ ...base, lastOkAt: new Date(now.getTime() - 35 * hour) })).toBe('ok');
            expect(backupState({ ...base, lastOkAt: new Date(now.getTime() - 37 * hour) })).toBe('late');
        });
        it('gives a newly chosen folder 36 hours before it is late', () => {
            expect(backupState({ ...base, lastOkAt: null, configuredAt: new Date(now.getTime() - 2 * hour) })).toBe('ok');
            expect(backupState({ ...base, lastOkAt: null, configuredAt: new Date(now.getTime() - 37 * hour) })).toBe('late');
        });
    });

    describe('retention', () => {
        const now = new Date('2026-11-20T10:00:00Z');
        const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * day);
        it('deletes dumps older than keep_days and leftovers of killed runs', () => {
            const files = [
                { name: 'ortho-clinic-20261119-0200.sql.gz', mtime: at(1) },
                { name: 'ortho-clinic-20261101-0200.sql.gz', mtime: at(19) },
                { name: 'ortho-clinic-20261102-0200.sql.gz.7.part', mtime: at(18) },
                { name: 'ortho-clinic-20261119-0300.sql.gz.9.part', mtime: at(0.1) },
                { name: 'notes.txt', mtime: at(100) },
            ];
            expect(expiredBackupFiles(files, 14, now).sort()).toEqual(['ortho-clinic-20261101-0200.sql.gz', 'ortho-clinic-20261102-0200.sql.gz.7.part']);
        });
        it('always keeps the newest dump, however old', () => {
            const files = [
                { name: 'ortho-clinic-20260101-0200.sql.gz', mtime: at(300) },
                { name: 'ortho-clinic-20260102-0200.sql.gz', mtime: at(299) },
            ];
            expect(expiredBackupFiles(files, 14, now)).toEqual(['ortho-clinic-20260101-0200.sql.gz']);
        });
    });

    it('names the dump by Tehran time', () => {
        expect(dumpFileName(new Date('2026-11-06T22:30:00Z'))).toBe('ortho-clinic-20261107-0200.sql.gz');
    });
});
