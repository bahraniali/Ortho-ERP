/** Treatment visits waiting for a booking, nearest deadline first. */
import { Link } from '@inertiajs/react';
import { StatusDot } from '@/Components/ui';
import type { ToBook } from '@/lib/appointments';
import { faDayShort } from '@/lib/format';
import { CalendarPlus } from '@/lib/icons';

/** The list of treatment visits waiting for a booking. */
export default function ToBookList({ items, onBook }: { items: ToBook[]; onBook?: (i: ToBook) => void }) {
    if (!items.length) return <p className="px-5 py-8 text-center text-muted">همه ویزیت‌های درمان نوبت دارند.</p>;
    return (
        <ul className="divide-y divide-line">
            {items.map((i) => (
                <li key={i.stage_instance_id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                    <div className="min-w-0 flex-1">
                        <Link href={route('patients.show', i.patient.id)} className="font-medium hover:text-brand-700">{i.patient.name}</Link>
                        <p className="truncate text-[12px] text-muted">
                            {i.label}
                            {i.window && <> · {faDayShort(i.window.from)} تا {faDayShort(i.window.to)}</>}
                        </p>
                    </div>
                    {i.overdue && <StatusDot tone="bad">عقب افتاده</StatusDot>}
                    {onBook && (
                        <button type="button" className="btn-secondary min-h-10 px-3" onClick={() => onBook(i)} aria-label={`نوبت برای ${i.patient.name}`}>
                            <CalendarPlus size={16} /><span className="hidden sm:inline">نوبت</span>
                        </button>
                    )}
                </li>
            ))}
        </ul>
    );
}
