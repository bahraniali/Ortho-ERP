/**
 * A lab job's money line (decisions/0292): what it owes the lab (the invoice's part once invoiced, else
 * the price list's cost), its invoice number and whether that invoice is settled. Read-only; the figures
 * come from the server.
 */
import { Badge } from '@/Components/ui';
import { money } from '@/lib/format';
import type { JobBillingView } from './types';

const TONE = { unpaid: 'bad', partial: 'warn', paid: 'ok' } as const;

/** One small line: amount · invoice number · its status, or «بدون صورت‌حساب». */
export default function JobBilling({ billing }: { billing: JobBillingView }) {
    return (
        <p className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
            <span>هزینهٔ لابراتوار {money(billing.amount)}</span>
            {billing.invoice ? (
                <>
                    <span>· صورت‌حساب {billing.invoice.number}</span>
                    <Badge tone={TONE[billing.invoice.status]}>{billing.invoice.status_label}</Badge>
                </>
            ) : <span>· بدون صورت‌حساب</span>}
        </p>
    );
}
