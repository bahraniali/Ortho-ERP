/**
 * «بخش‌های درمانی مطب» (decisions/0280): the branches of dentistry a practice works in, as checkable chips.
 * Orthodontics is one choice among the others; «عمومی» is always on and not offered. Used when a clinic is
 * made (Install, «ساخت مطب») and on «مشخصات مطب».
 * Never: decide anything itself; the server normalizes the list and switches what follows from it.
 */
import { Check } from '@/lib/icons';

/** One branch as the server lists it (server/src/domain/services/branches.ts BRANCH_OPTIONS). */
export interface BranchOption {
    value: string;
    label: string;
    color: string;
}

/** The chips; `value` is the chosen codes. */
export default function BranchPicker({ options, value, onChange, disabled = false }: { options: BranchOption[]; value: string[]; onChange: (next: string[]) => void; disabled?: boolean }) {
    const toggle = (code: string) => onChange(value.includes(code) ? value.filter((v) => v !== code) : [...value, code]);
    return (
        <div className="flex flex-wrap gap-2" role="group" aria-label="بخش‌های درمانی مطب">
            {options
                .filter((o) => o.value !== 'general')
                .map((o) => {
                    const on = value.includes(o.value);
                    return (
                        <button
                            key={o.value}
                            type="button"
                            disabled={disabled}
                            aria-pressed={on}
                            onClick={() => toggle(o.value)}
                            className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-[13px] transition ${on ? 'border-transparent text-white' : 'border-line bg-surface text-ink hover:bg-subtle'}`}
                            style={on ? { backgroundColor: o.color } : undefined}
                        >
                            {on ? <Check size={16} /> : <span className="size-2.5 rounded-full" style={{ backgroundColor: o.color }} />}
                            {o.label}
                        </button>
                    );
                })}
        </div>
    );
}
