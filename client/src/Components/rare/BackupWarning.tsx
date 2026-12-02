/**
 * The desktop's backup warning on «خانه» (decisions/0369): shown when the last successful backup is older than
 * 36 hours, none was ever made, or the last run failed. In Components/rare/: only a desktop with a missed backup
 * draws it, so the dashboard loads it with `lazy()` and the first page of every other server stays as small
 * (decisions/0106).
 * Never: show on the cloud edition (the server sends no warning there).
 */
import { Link } from '@inertiajs/react';
import { faDate } from '@/lib/format';
import { AlertTriangle } from '@/lib/icons';

/** What the server sends as the dashboard's `backup` prop; null when backups are fine or on the cloud edition. */
export interface BackupWarningProps { state: 'late' | 'failed' | 'unset'; last_success_at: string | null }

const BACKUP_REASON: Record<BackupWarningProps['state'], string> = {
    unset: 'هنوز پوشهٔ پشتیبان انتخاب نشده است.',
    failed: 'آخرین پشتیبان‌گیری ناموفق بود؛ دیسک یا فلش پشتیبان وصل است؟',
    late: 'دیسک یا فلش پشتیبان را وصل کنید یا «پشتیبان‌گیری الان» را بزنید.',
};

/** The warning card with the reason and a link to «پشتیبان‌گیری». */
export default function BackupWarning({ state, last_success_at }: BackupWarningProps) {
    return (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-[14px] leading-7 lg:col-span-3">
            <AlertTriangle size={20} className="shrink-0 text-warn" />
            <div className="min-w-0 flex-1">
                <p className="font-bold">پشتیبان‌گیری بیش از ۳۶ ساعت است انجام نشده است</p>
                <p className="text-[13px]">{BACKUP_REASON[state]}{last_success_at && <> آخرین پشتیبان موفق: {faDate(last_success_at)}</>}</p>
            </div>
            <Link href={route('settings.desktop_backup')} className="btn-secondary text-[13px]">پشتیبان‌گیری</Link>
        </div>
    );
}
