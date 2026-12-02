/**
 * An amount field in the clinic's unit (toman or rial, decisions/0074), kept in rials: the server
 * stores and checks whole rials everywhere. In tomans it shows the rials under the field, so what a
 * card reader or a bank slip says (rials) can be checked against it.
 */
import { NumberInput } from '@/Components/ui';
import { faNum, moneyUnit } from '@/lib/format';

export default function MoneyInput({ value, onChange, autoFocus }: { value: number; onChange: (rials: number) => void; autoFocus?: boolean }) {
    const factor = moneyUnit() === 'rial' ? 1 : 10;
    return (
        <span className="grid gap-1">
            <NumberInput className="input" autoFocus={autoFocus} value={value ? value / factor : ''} onChange={(e) => onChange(Math.round(Number(e.target.value || 0) * factor))} />
            {factor === 10 && value > 0 && <span className="text-[11px] text-faint">= {faNum(value)} ریال</span>}
        </span>
    );
}
