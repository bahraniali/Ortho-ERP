/**
 * «پزشکان مجاز» (decisions/0210): which doctors do a treatment, or every treatment of a category, with one
 * switch each. The server keeps it in the same list «پزشکان» edits, so booking reads one rule; a doctor
 * marked «همهٔ نوبت‌ها» takes every type and is already allowed.
 */
import { router, usePage } from '@inertiajs/react';
import { Badge, Toggle } from '@/Components/ui';

/** How a doctor stands: every type, all of these, some, or none (domain/services/treatmentDoctors.ts). */
export type Allowed = 'all' | 'yes' | 'partial' | 'no';
export interface DoctorAllowed { id: number; name: string; color: string | null; allowed: Allowed }

/** The doctors with their switches; `url` builds the PUT address for one doctor. */
export default function AllowedDoctors({ doctors, url }: { doctors: DoctorAllowed[]; url: (staffId: number) => string }) {
    const errors = usePage().props.errors as Record<string, string>;
    if (!doctors.length) return <p className="text-[13px] text-muted">پزشکی تعریف نشده است. از «همکاران مطب» یک نفر را با نقش پزشک اضافه کنید.</p>;
    return (
        <div className="grid gap-2">
            {errors.allowed && <p className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink" role="alert">{errors.allowed}</p>}
            <ul className="divide-y divide-line">
                {doctors.map((d) => (
                    <li key={d.id} className="flex min-h-12 items-center gap-3 py-1">
                        <span className="size-2.5 shrink-0 rounded-full" style={{ background: d.color ?? 'var(--color-brand-500)' }} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{d.name}</span>
                        {d.allowed === 'all' && <Badge>همهٔ نوبت‌ها</Badge>}
                        {d.allowed === 'partial' && <Badge tone="warn">بخشی</Badge>}
                        <Toggle checked={d.allowed !== 'no'} label={<span className="sr-only">{d.name}</span>} onChange={(on) => router.put(url(d.id), { allowed: on }, { preserveScroll: true, preserveState: true })} />
                    </li>
                ))}
            </ul>
        </div>
    );
}
