/** The number is on file in more than one clinic: pick one. */
import { router } from '@inertiajs/react';
import GuestLayout from '@/Layouts/GuestLayout';
import { Building2, ChevronLeft } from '@/lib/icons';

/** The portal's clinic picker. */
export default function Clinics({ clinics }: { clinics: Array<{ id: number; name: string }> }) {
    return (
        <GuestLayout title="انتخاب مطب">
            <h2 className="mb-3 font-semibold">کدام مطب؟</h2>
            <div className="grid gap-2">
                {clinics.map((c) => (
                    <button key={c.id} type="button" className="btn-secondary min-h-12 justify-between" onClick={() => router.post(route('portal.clinics.choose'), { clinic_id: c.id })}>
                        <span className="flex items-center gap-2"><Building2 size={18} />{c.name}</span>
                        <ChevronLeft size={18} />
                    </button>
                ))}
            </div>
        </GuestLayout>
    );
}
