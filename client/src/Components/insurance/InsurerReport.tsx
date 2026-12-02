/**
 * «حساب بیمه‌ها» (decisions/0225): each insurer's open claims by age, what it paid in each of the last six
 * Persian months and its shortfall rate, as the server computes them (domain/payments/insurerReport.ts).
 * A wide table scrolls inside its card on a phone, so the page never scrolls sideways.
 */
import { Card } from '@/Components/ui';
import { faNum, money } from '@/lib/format';

export interface InsurerAccount {
    insurer_id: number;
    insurer: string;
    open_claims: number;
    owed: number;
    aging: { upTo30: number; upTo60: number; upTo90: number; older: number };
    waiting: number;
    received: number[];
    closed_amount: number;
    shortfall: number;
    shortfall_rate: number | null;
}
export interface InsurerReportData { months: string[]; insurers: InsurerAccount[] }

const cell = 'px-3 py-2 text-start whitespace-nowrap';

export default function InsurerReport({ report }: { report: InsurerReportData }) {
    if (!report.insurers.length) return null;
    return (
        <Card title="حساب بیمه‌ها" padded={false} className="mb-4">
            <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                    <thead className="bg-canvas text-muted">
                        <tr>
                            <th className={cell}>بیمه</th>
                            <th className={cell}>ماندهٔ طلب</th>
                            <th className={cell}>تا ۳۰ روز</th>
                            <th className={cell}>۳۱ تا ۶۰</th>
                            <th className={cell}>۶۱ تا ۹۰</th>
                            <th className={cell}>بیش از ۹۰</th>
                            <th className={cell}>منتظر قرارداد</th>
                            <th className={cell}>نرخ کسور</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                        {report.insurers.map((a) => (
                            <tr key={a.insurer_id}>
                                <td className={`${cell} font-medium`}>{a.insurer}<span className="block text-[12px] font-normal text-faint">{faNum(a.open_claims)} طلب باز</span></td>
                                <td className={`${cell} font-semibold`}>{money(a.owed)}</td>
                                <td className={cell}>{money(a.aging.upTo30)}</td>
                                <td className={cell}>{money(a.aging.upTo60)}</td>
                                <td className={cell}>{money(a.aging.upTo90)}</td>
                                <td className={`${cell} ${a.aging.older ? 'text-bad' : ''}`}>{money(a.aging.older)}</td>
                                <td className={`${cell} text-muted`}>{money(a.waiting)}</td>
                                <td className={cell}>{a.shortfall_rate === null ? '—' : `${faNum(a.shortfall_rate)}٪`}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div className="overflow-x-auto border-t border-line">
                <table className="w-full text-[13px]">
                    <thead className="bg-canvas text-muted">
                        <tr>
                            <th className={cell}>واریز بیمه</th>
                            {report.months.map((m) => <th key={m} className={cell}>{m}</th>)}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                        {report.insurers.map((a) => (
                            <tr key={a.insurer_id}>
                                <td className={`${cell} font-medium`}>{a.insurer}</td>
                                {a.received.map((r, i) => <td key={report.months[i]} className={cell}>{r ? money(r) : '—'}</td>)}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Card>
    );
}
