/**
 * «حضور من» (decisions/0336): a colleague's own month, and the «ثبت ورود یا خروج» button when the clinic clocks in
 * from the app (taken only on the clinic's internet; the server checks the address). Read only otherwise: corrections
 * are the manager's.
 */
import { Link, router } from '@inertiajs/react';
import { Card, EmptyState, PageHeader } from '@/Components/ui';
import { Days, Totals, type Report } from './Index';
import AppLayout from '@/Layouts/AppLayout';
import { MonthSwitch, punchTime } from '@/Components/attendance/month';
import { Clock } from '@/lib/icons';
import type { AttendanceSource } from '../../../../shared/attendance';

interface Props { enabled: boolean; source: AttendanceSource; clock: boolean; today: string[]; report: Report | null }

export default function AttendanceMine({ enabled, clock, today, report }: Props) {
    const me = report?.people[0];
    const tap = () => router.post(route('attendance.clock'), {}, { preserveScroll: true });
    return (
        <AppLayout title="حضور من">
            <PageHeader title="حضور من" subtitle={enabled ? 'ورود و خروج‌ها و کارکرد ماه شما. اگر چیزی جا افتاده یا اشتباه است، به مدیر مطب بگویید.' : undefined} actions={<Link href={route('payroll.mine')} className="btn-ghost text-[13px]">فیش‌های حقوق من</Link>} />
            {!enabled ? (
                <EmptyState title="حضور و غیاب در این مطب روشن نیست." />
            ) : (
                <div className="grid gap-5">
                    {clock && (
                        <Card>
                            <div className="flex flex-wrap items-center gap-4">
                                <button type="button" className="btn-primary min-h-12 px-6 text-base" onClick={tap}><Clock size={20} />{today.length % 2 ? 'ثبت خروج' : 'ثبت ورود'}</button>
                                <p className="text-[13px] text-muted">{today.length ? `امروز: ${today.map(punchTime).join('، ')}` : 'امروز هنوز ورودی ثبت نشده است.'} فقط روی اینترنت مطب پذیرفته می‌شود.</p>
                            </div>
                        </Card>
                    )}
                    {report && (
                        <Card title={<MonthSwitch month={report.month} routeName="attendance.mine" />} padded={false}>
                            {me ? (
                                <>
                                    <div className="px-4 py-3"><Totals p={me} /></div>
                                    <Days days={me.days} editable={false} />
                                </>
                            ) : (
                                <p className="px-4 py-3 text-[13px] text-muted">{report.source === 'finto' ? 'هنوز فرد شما در فینتو به حسابتان وصل نشده است.' : 'کارکردی برای این ماه ثبت نشده است.'}</p>
                            )}
                        </Card>
                    )}
                </div>
            )}
        </AppLayout>
    );
}
