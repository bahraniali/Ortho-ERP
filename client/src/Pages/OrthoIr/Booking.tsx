/**
 * «ارتو» → تنظیمات نوبت‌دهی (decisions/0032): for a doctor, whether patients book at the office
 * and whether the profile offers the clinics the doctor works in; for a clinic manager, the
 * clinic's consultation days. Ortho.ir keeps the rule that a clinic without an orthodontist takes no bookings.
 */
import { useForm } from '@inertiajs/react';
import { Card, ChoiceCards, Field, Toggle } from '@/Components/ui';
import OrthoIrShell, { type OrthoIrFrame, refusal, SaveBar } from '@/Components/OrthoIrShell';

/** A doctor's switches or a clinic's booking settings, as Ortho.ir answers for the user's role. */
interface Settings { officeBookingEnabled?: boolean; allowClinicBookingOnProfile?: boolean; isBookingActive?: boolean; consultationDays?: string[]; consultationShiftDescription?: string }

export default function OrthoIrBooking({ ortho, settings, days }: { ortho: OrthoIrFrame; settings?: Settings; days?: string[] }) {
    return (
        <OrthoIrShell ortho={ortho} title="تنظیمات نوبت‌دهی ارتو">
            {settings && days && (ortho.me?.role === 'clinic_manager' ? <ClinicDays settings={settings} days={days} /> : <DoctorSwitches settings={settings} />)}
        </OrthoIrShell>
    );
}

function DoctorSwitches({ settings }: { settings: Settings }) {
    const form = useForm({ officeBookingEnabled: settings.officeBookingEnabled ?? true, allowClinicBookingOnProfile: settings.allowClinicBookingOnProfile ?? false });
    return (
        <div className="grid max-w-2xl gap-5">
            <Card title="کجا نوبت بگیرند؟">
                <div className="grid gap-4">
                    <Toggle checked={form.data.officeBookingEnabled} onChange={(v) => form.setData('officeBookingEnabled', v)} label="نوبت مشاورهٔ اول در مطب شخصی" />
                    <Toggle checked={form.data.allowClinicBookingOnProfile} onChange={(v) => form.setData('allowClinicBookingOnProfile', v)} label="نوبت در کلینیک‌های همکار از صفحهٔ من" />
                    <p className="text-[13px] text-muted">اگر دومی خاموش باشد، صفحهٔ شما فقط نوبت مطب را نشان می‌دهد؛ بیماران هنوز می‌توانند از صفحهٔ خود کلینیک نوبت بگیرند.</p>
                </div>
            </Card>
            <SaveBar error={refusal(form.errors)} busy={form.processing} onSave={() => form.put(route('ortho_ir.booking.update'), { preserveScroll: true })} />
        </div>
    );
}

function ClinicDays({ settings, days }: { settings: Settings; days: string[] }) {
    const form = useForm({ isBookingActive: settings.isBookingActive ?? false, consultationDays: settings.consultationDays ?? [], consultationShiftDescription: settings.consultationShiftDescription ?? '' });
    return (
        <div className="grid max-w-2xl gap-5">
            <Card title="روزهای مشاورهٔ اول در کلینیک">
                <div className="grid gap-4">
                    <Toggle checked={form.data.isBookingActive} onChange={(v) => form.setData('isBookingActive', v)} label="کلینیک در ارتو نوبت می‌گیرد" />
                    <ChoiceCards multiple allowEmpty columns={4} size="sm" options={days.map((d) => ({ value: d, label: d }))} value={form.data.consultationDays} onChange={(v) => form.setData('consultationDays', v as string[])} />
                    {form.errors.consultationDays && <p className="text-[13px] text-bad">{form.errors.consultationDays}</p>}
                    <Field label="توضیح شیفت (مثلاً عصرها ۱۶ تا ۲۰)" error={form.errors.consultationShiftDescription}>
                        <input className="input" value={form.data.consultationShiftDescription} onChange={(e) => form.setData('consultationShiftDescription', e.target.value)} />
                    </Field>
                </div>
            </Card>
            <SaveBar error={refusal(form.errors)} busy={form.processing} onSave={() => form.put(route('ortho_ir.booking.update'), { preserveScroll: true })} />
        </div>
    );
}
