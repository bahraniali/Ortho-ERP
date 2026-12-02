/**
 * One line on the pages that used to hold reminders on their own («اعلان‌ها», «کارهای تکراری», the clinic's rules,
 * «قوانین مطب»): all of them are switched on one page now, «یادآورها و کارهای خودکار» (decisions/0300, owner's go
 * 2026-11-09). Shown only to whoever may open that page (`settings.manage`); the server checks it again.
 */
import { Link, usePage } from '@inertiajs/react';
import { ArrowLeft, Bell } from '@/lib/icons';
import type { SharedProps } from '@/types';

export default function RemindersLink() {
    const { auth } = usePage<SharedProps>().props;
    if (!auth?.permissions.includes('settings.manage')) return null;
    return (
        <Link href={route('settings.reminders')} className="mb-4 flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-[13px] hover:border-brand-500">
            <Bell size={18} className="shrink-0 text-brand-700" />
            <span className="min-w-0 flex-1">همهٔ یادآورها و کارهای خودکار مطب، روشن و خاموش و نقش هرکدام، در یک صفحه</span>
            <ArrowLeft size={16} className="text-muted" />
        </Link>
    );
}
