/**
 * First run: the first clinic and its owner. The starter appointment types, processes and services come with it.
 * On a clinic server (`move` given) the owner may instead bring the clinic from the cloud (decisions/0367).
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import BranchPicker, { type BranchOption } from '@/Components/BranchPicker';
import MoveFromCloud, { type MoveProgress } from '@/Components/desktop/MoveFromCloud';
import { ChoiceCards, Field, PasswordInput, Toggle } from '@/Components/ui';
import GuestLayout from '@/Layouts/GuestLayout';
import { toLatinDigits } from '@/lib/format';
import { Loader2 } from '@/lib/icons';

/** The install page. */
export default function Install({ needsKey, move, branchOptions }: { needsKey: boolean; move: MoveProgress | null; branchOptions: BranchOption[] }) {
    const [way, setWay] = useState<'new' | 'move'>(move && move.phase !== 'idle' ? 'move' : 'new');
    return (
        <GuestLayout title="راه‌اندازی">
            {move && (
                <div className="mb-4">
                    <ChoiceCards columns={2} value={way} onChange={setWay} options={[{ value: 'new', label: 'ساخت مطب تازه' }, { value: 'move', label: 'انتقال مطب ابری به این سرور' }]} />
                </div>
            )}
            {move && way === 'move' ? <MoveFromCloud needsKey={needsKey} initial={move} /> : <NewClinic needsKey={needsKey} branchOptions={branchOptions} />}
        </GuestLayout>
    );
}

/** The first clinic, made here from scratch, with the branches of dentistry it practises (decisions/0280). */
function NewClinic({ needsKey, branchOptions }: { needsKey: boolean; branchOptions: BranchOption[] }) {
    const form = useForm({ install_key: '', clinic_name: '', owner_name: '', owner_mobile: '', owner_password: '', owner_password_confirm: '', owner_is_clinician: true, branches: ['ortho'] as string[] });
    return (
        <form onSubmit={(e) => { e.preventDefault(); form.post(route('install.store')); }} className="grid gap-4">
            <p className="text-[13px] text-muted">مطب اول و مدیر آن را بسازید. انواع نوبت، مسیرهای درمان مشاوره، ارتودنسی ثابت و الاینر به‌صورت پیش‌فرض اضافه می‌شوند و بعداً قابل تغییرند.</p>
            {needsKey && (
                <Field label="کد نصب" error={form.errors.install_key} hint="در خروجی اسکریپت نصب سرور آمده است.">
                    <input className="input ltr" value={form.data.install_key} onChange={(e) => form.setData('install_key', e.target.value)} />
                </Field>
            )}
            <Field label="نام مطب" error={form.errors.clinic_name}>
                <input className="input" value={form.data.clinic_name} onChange={(e) => form.setData('clinic_name', e.target.value)} />
            </Field>
            <Field label="نام مدیر" error={form.errors.owner_name}>
                <input className="input" value={form.data.owner_name} onChange={(e) => form.setData('owner_name', e.target.value)} />
            </Field>
            <Field label="موبایل مدیر" error={form.errors.owner_mobile} hint="نام کاربری ورود همین شماره است.">
                <input className="input ltr" inputMode="tel" value={form.data.owner_mobile} onChange={(e) => form.setData('owner_mobile', toLatinDigits(e.target.value))} />
            </Field>
            <Field label="رمز عبور مدیر" error={form.errors.owner_password} hint="دست‌کم ۸ نویسه. بعداً از «حساب من» قابل تغییر است.">
                <PasswordInput autoComplete="new-password" value={form.data.owner_password} onChange={(v) => form.setData('owner_password', v)} />
            </Field>
            <Field label="تکرار رمز عبور" error={form.errors.owner_password_confirm}>
                <PasswordInput autoComplete="new-password" value={form.data.owner_password_confirm} onChange={(v) => form.setData('owner_password_confirm', v)} />
            </Field>
            {/* Orthodontics only when chosen (decisions/0280); the rest of the starter set follows the branches. */}
            <Field label="چه درمان‌هایی انجام می‌شود؟" hint="مطب با نوبت‌ها، درمان‌ها و کارهای درمانی همین رشته‌ها ساخته می‌شود؛ بعداً در «مشخصات مطب» قابل تغییر است." error={(form.errors as Record<string, string | undefined>).branches}>
                <BranchPicker options={branchOptions} value={form.data.branches} onChange={(v) => form.setData('branches', v)} />
            </Field>
            <Toggle checked={form.data.owner_is_clinician} onChange={(v) => form.setData('owner_is_clinician', v)} label="مدیر، خودش پزشک مطب است" />
            <button className="btn-primary min-h-11" disabled={form.processing}>{form.processing && <Loader2 size={16} className="animate-spin" />}ساخت مطب</button>
        </form>
    );
}
