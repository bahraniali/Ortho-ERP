/**
 * «ارتو» → منشی‌ها (decisions/0032): the doctor's secretary accounts on Ortho.ir. A secretary added
 * here signs in at the clinic with the same mobile (one Ortho account everywhere) and works on
 * the doctor's bookings and enquiries in this section.
 */
import { router, useForm } from '@inertiajs/react';
import { Card, EmptyState, Field } from '@/Components/ui';
import OrthoIrShell, { type OrthoIrFrame, refusal } from '@/Components/OrthoIrShell';
import { ask } from '@/lib/confirm';
import { Trash2, UserPlus } from '@/lib/icons';

interface Secretary { id: string; name: string; phone: string; isActive?: boolean }

export default function OrthoIrSecretaries({ ortho, secretaries }: { ortho: OrthoIrFrame; secretaries?: Secretary[] }) {
    const form = useForm({ name: '', phone: '' });
    const remove = async (s: Secretary) => {
        if (await ask(`دسترسی ${s.name} به نوبت‌ها و درخواست‌های ارتوی شما برداشته شود؟`, { ok: 'برداشتن', danger: true }))
            router.delete(route('ortho_ir.secretaries.destroy', s.id), { preserveScroll: true });
    };
    return (
        <OrthoIrShell ortho={ortho} title="منشی‌های ارتو">
            {secretaries && (
                <div className="grid max-w-2xl gap-5">
                    <Card title="افزودن منشی">
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="نام" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                            <Field label="موبایل" error={form.errors.phone} hint="منشی با همین شماره وارد مطب می‌شود."><input className="input ltr" inputMode="tel" value={form.data.phone} onChange={(e) => form.setData('phone', e.target.value)} /></Field>
                        </div>
                        <div className="mt-4 flex items-center justify-end gap-3">
                            {refusal(form.errors) && <p className="text-bad">{refusal(form.errors)}</p>}
                            <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('ortho_ir.secretaries.store'), { preserveScroll: true, onSuccess: () => form.reset() })}><UserPlus size={18} />افزودن</button>
                        </div>
                    </Card>
                    <Card padded={secretaries.length === 0}>
                        {secretaries.length === 0 ? <EmptyState title="هنوز منشی‌ای ندارید" /> : (
                            <ul className="divide-y divide-line">
                                {secretaries.map((s) => (
                                    <li key={s.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                                        <div className="min-w-0 flex-1">
                                            <div className="font-medium">{s.name}</div>
                                            <div className="ltr text-start text-[13px] text-muted">{s.phone}</div>
                                        </div>
                                        <button type="button" className="btn-ghost text-bad" aria-label="برداشتن" onClick={() => remove(s)}><Trash2 size={18} /></button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Card>
                </div>
            )}
        </OrthoIrShell>
    );
}
