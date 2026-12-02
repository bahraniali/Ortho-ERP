/**
 * «فیش‌های حقوق من» (decisions/0337): a colleague's own final and paid payslips, each opened to read or print.
 * Drafts stay with finance until they are final.
 */
import { Link } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum, money } from '@/lib/format';
import { JALALI_MONTHS } from '@/lib/jalali';

interface Props { slips: Array<{ id: number; month: string; status: 'final' | 'paid'; net: number }>; states: Record<string, string> }

export default function PayrollMine({ slips, states }: Props) {
    return (
        <AppLayout title="فیش‌های حقوق من">
            <PageHeader title="فیش‌های حقوق من" />
            {!slips.length ? <EmptyState title="هنوز فیش حقوقی برای شما قطعی نشده است." /> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {slips.map((s) => (
                            <li key={s.id}>
                                <Link href={route('payroll.mine.show', s.id)} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
                                    <span className="flex-1 font-medium">{JALALI_MONTHS[Number(s.month.slice(5)) - 1]} {faNum(Number(s.month.slice(0, 4))).replace(/٬/g, '')}</span>
                                    <Badge tone={s.status === 'paid' ? 'ok' : 'brand'}>{states[s.status]}</Badge>
                                    <span className="text-[13px]">خالص {money(s.net)}</span>
                                </Link>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
        </AppLayout>
    );
}
