/**
 * «پیگیری‌ها», the second tab of «فضای کار» (decisions/0320, owner's go 2026-11-13): the clinic's follow-up lists side by
 * side, each with how much waits in it, each opening its own page as it is (owner's answer 2026-11-12: «فقط متقاضیان
 * تابلو»; «پیگیری بیماران» and «فهرست انتظار» stay their own pages). The server sends only the lists this person may open.
 * Never: list the people themselves here; their pages do, with their own permissions and audits.
 */
import { Link } from '@inertiajs/react';
import { Card, EmptyState, PageHeader } from '@/Components/ui';
import WorkspaceTabs from '@/Components/WorkspaceTabs';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import { ArrowLeft } from '@/lib/icons';

interface Door { key: string; label: string; hint: string; count: number; due: number | null; route: string }

export default function FollowUps({ doors }: { doors: Door[] }) {
    return (
        <AppLayout title="پیگیری‌ها">
            <WorkspaceTabs />
            <PageHeader title="پیگیری‌ها" subtitle="متقاضیان، بیماران بی‌نوبت و فهرست انتظار؛ هرکدام در صفحهٔ خودش" />
            {doors.length ? (
                <ul className="grid gap-3 sm:grid-cols-3">
                    {doors.map((d) => (
                        <li key={d.key}>
                            <Link href={route(d.route)} className="press flex h-full flex-col gap-1 rounded-xl border border-line bg-surface p-4 hover:border-brand-500">
                                <span className="flex items-center justify-between gap-2">
                                    <span className="font-semibold">{d.label}</span>
                                    <span className="text-xl font-semibold">{faNum(d.count)}</span>
                                </span>
                                <span className="text-[13px] text-muted">{d.hint}</span>
                                {d.due ? <span className="text-[13px] font-medium text-bad">{faNum(d.due)} پیگیری امروز یا گذشته</span> : null}
                                <span className="mt-auto inline-flex items-center gap-1 pt-2 text-[13px] text-brand-700"><ArrowLeft size={14} />باز کردن</span>
                            </Link>
                        </li>
                    ))}
                </ul>
            ) : (
                <Card><EmptyState title="فهرست پیگیری برای شما نیست." /></Card>
            )}
        </AppLayout>
    );
}
