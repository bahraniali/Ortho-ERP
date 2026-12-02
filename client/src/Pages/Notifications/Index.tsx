/**
 * «اعلان‌ها» (phase 8.1, decisions/0101): the signed-in person's own notifications, newest first.
 * Tapping one marks it read and opens where it leads; «همه خوانده شد» clears the menu's badge.
 */
import { Link, router, usePage } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime } from '@/lib/format';
import { Check, Settings2 } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Row { id: number; event: string; urgent: number; title: string; body: string | null; url: string | null; created_at: string; read_at: string | null }

export default function Notifications({ notifications }: { notifications: Row[] }) {
    const { auth } = usePage<SharedProps>().props;
    const unread = notifications.some((n) => !n.read_at);
    return (
        <AppLayout title="اعلان‌ها">
            <PageHeader
                title="اعلان‌ها"
                subtitle="آنچه مطب برای شما فرستاده است. مدیر مطب در «تنظیمات ← اعلان‌ها» تعیین می‌کند هر رویداد به چه کسی برسد."
                actions={
                    <span className="flex gap-2">
                        {auth?.permissions.includes('settings.manage') && <Link href={route('settings.notifications')} className="btn-ghost"><Settings2 size={16} />تنظیم</Link>}
                        <button type="button" className="btn-secondary" disabled={!unread} onClick={() => router.post(route('notifications.read_all'), {}, { preserveScroll: true })}><Check size={16} />همه خوانده شد</button>
                    </span>
                }
            />
            {!notifications.length ? <EmptyState title="اعلانی ندارید">وقتی رویدادی برای شما پیش بیاید، اینجا می‌آید.</EmptyState> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {notifications.map((n) => (
                            <li key={n.id}>
                                <button type="button" className="flex w-full items-start gap-3 px-4 py-3 text-right hover:bg-canvas" onClick={() => router.post(route('notifications.open', n.id))}>
                                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read_at ? 'bg-transparent' : 'bg-brand-600'}`} aria-hidden />
                                    <span className="min-w-0 flex-1">
                                        <span className={`block ${n.read_at ? 'text-muted' : 'font-semibold'}`}>{!!n.urgent && <><Badge tone="bad">فوری</Badge>{' '}</>}{n.title}</span>
                                        {n.body && <span className="block whitespace-pre-line text-[13px] text-muted">{n.body}</span>}
                                        <span className="block text-[12px] text-faint">{faDateTime(n.created_at)}{!n.read_at && <span className="sr-only"> · خوانده‌نشده</span>}</span>
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
        </AppLayout>
    );
}
