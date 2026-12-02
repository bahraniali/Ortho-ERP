/** «مسیرهای درمان»: every treatment's path in one list, named by its treatment (decisions/0287). */
import { Link } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import { Workflow } from '@/lib/icons';

interface Row { id: number; code: string; name: string; summary: string | null; is_active: number; published_no: number | null; has_draft: boolean; active_instances: number; service_id: number | null; service_name: string | null }

/**
 * «مسیرهای درمان»: every treatment's path in one list (decisions/0287). Each treatment owns its path, so a
 * path is made with its treatment («درمان جدید») and the list names the treatment first; there is no
 * «مسیر درمان جدید» any more.
 */
export default function ProcessesIndex({ processes }: { processes: Row[] }) {
    return (
        <AppLayout title="مسیرهای درمان">
            <PageHeader title="مسیرهای درمان" subtitle="هر درمان مسیر خودش را دارد: ترتیب ویزیت‌ها، کارهای کادر، تصمیم‌ها و یادآورها. مسیر تازه با «درمان جدید» ساخته می‌شود. هر تغییر یک نسخهٔ تازه است و درمان‌های در جریان را خودبه‌خود عوض نمی‌کند." />
            <Card padded={false}>
                {processes.length ? (
                    <ul className="divide-y divide-line">
                        {processes.map((p) => (
                            <li key={p.id}>
                                <Link href={route('processes.edit', p.id)} className="flex min-h-16 flex-wrap items-center gap-3 px-4 py-3 hover:bg-canvas sm:px-5">
                                    <Workflow size={20} className="shrink-0 text-brand-600" />
                                    <div className="min-w-0 flex-1">
                                        <p className="font-medium">{p.service_name ?? p.name}</p>
                                        <p className="truncate text-[13px] text-muted">{p.service_name ? p.name : 'مسیر بدون درمان'}{p.summary ? ` · ${p.summary}` : ''}</p>
                                    </div>
                                    <span className="text-[13px] text-muted">{faNum(p.active_instances)} درمان در حال درمان</span>
                                    {p.published_no ? <Badge tone="brand">نسخه {faNum(p.published_no)}</Badge> : <Badge tone="warn">فعال نشده</Badge>}
                                    {p.has_draft && <Badge tone="warn">پیش‌نویس</Badge>}
                                    {!p.is_active && <StatusDot tone="idle">غیرفعال</StatusDot>}
                                </Link>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <EmptyState title="مسیر درمانی تعریف نشده است." />
                )}
            </Card>
        </AppLayout>
    );
}
