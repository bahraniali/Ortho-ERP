/**
 * «ارتو» → صفحهٔ عمومی (decisions/0032): the doctor's public profile on Ortho.ir, or the clinic's
 * for a clinic manager. Name, medical code, verification and photo (and a clinic's city) are
 * Ortho.ir's to set and are shown read-only; Ortho.ir checks every saved field again.
 */
import { useForm, usePage } from '@inertiajs/react';
import { Card, Field, NumberInput, Toggle } from '@/Components/ui';
import OrthoIrShell, { type OrthoIrFrame, refusal, SaveBar } from '@/Components/OrthoIrShell';

type Profile = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: unknown) => (Array.isArray(v) ? v.map(String).join('، ') : '');
const split = (v: string) => v.split(/[،,\n]/).map((s) => s.trim()).filter(Boolean);

export default function OrthoIrProfile({ ortho, profile }: { ortho: OrthoIrFrame; profile?: Profile }) {
    return (
        <OrthoIrShell ortho={ortho} title="صفحهٔ عمومی در ارتو">
            {profile && (ortho.me?.role === 'clinic_manager' ? <ClinicForm profile={profile} /> : <DoctorForm profile={profile} />)}
        </OrthoIrShell>
    );
}

function DoctorForm({ profile }: { profile: Profile }) {
    const form = useForm({
        title: str(profile.title), academicRank: str(profile.academicRank), bio: str(profile.bio), province: str(profile.province), city: str(profile.city),
        district: str(profile.district), officeAddress: str(profile.officeAddress) || str(profile.address), phone: str(profile.phone),
        specialties: list(profile.specialties), experienceYears: String(profile.experienceYears ?? ''),
    });
    form.transform((d) => ({ ...d, specialties: split(d.specialties), experienceYears: d.experienceYears === '' ? undefined : Number(d.experienceYears) }));
    const text = (k: keyof typeof form.data, label: string, ltr = false) => (
        <Field label={label} error={form.errors[k]}><input className={`input ${ltr ? 'ltr text-left' : ''}`} value={form.data[k]} onChange={(e) => form.setData(k, e.target.value)} /></Field>
    );
    return (
        <div className="grid max-w-3xl gap-5">
            <Fixed profile={profile} name={str(profile.fullName)} />
            <Card title="معرفی">
                <div className="grid gap-4 sm:grid-cols-2">
                    {text('title', 'عنوان (مثلاً متخصص ارتودنسی)')}
                    {text('academicRank', 'رتبهٔ علمی')}
                    <Field label="سال‌های تجربه" error={form.errors.experienceYears}><NumberInput className="input" value={form.data.experienceYears} onChange={(e) => form.setData('experienceYears', e.target.value)} /></Field>
                    {text('specialties', 'زمینه‌ها (با ویرگول جدا کنید)')}
                    <Field label="دربارهٔ شما" error={form.errors.bio} className="sm:col-span-2"><textarea className="input min-h-32" value={form.data.bio} onChange={(e) => form.setData('bio', e.target.value)} /></Field>
                </div>
            </Card>
            <Card title="مطب">
                <div className="grid gap-4 sm:grid-cols-2">
                    {text('province', 'استان')}
                    {text('city', 'شهر')}
                    {text('district', 'محله')}
                    {text('phone', 'تلفن مطب', true)}
                    <Field label="نشانی مطب" error={form.errors.officeAddress} className="sm:col-span-2"><input className="input" value={form.data.officeAddress} onChange={(e) => form.setData('officeAddress', e.target.value)} /></Field>
                </div>
            </Card>
            <SaveBar error={refusal(form.errors)} busy={form.processing} onSave={() => form.put(route('ortho_ir.profile.update'), { preserveScroll: true })} />
        </div>
    );
}

function ClinicForm({ profile }: { profile: Profile }) {
    const form = useForm({
        description: str(profile.description), district: str(profile.district), address: str(profile.address),
        phone: str(profile.phone), receptionPhone: str(profile.receptionPhone), workingHours: str(profile.workingHours), facilities: list(profile.facilities),
        hasParking: !!profile.hasParking, isEquipped3D: !!profile.isEquipped3D, hasOPG: !!profile.hasOPG,
    });
    form.transform((d) => ({ ...d, facilities: split(d.facilities) }));
    type Key = 'description' | 'district' | 'address' | 'phone' | 'receptionPhone' | 'workingHours' | 'facilities';
    const text = (k: Key, label: string) => <Field label={label} error={form.errors[k]}><input className="input" value={form.data[k]} onChange={(e) => form.setData(k, e.target.value)} /></Field>;
    return (
        <div className="grid max-w-3xl gap-5">
            <Fixed profile={profile} name={str(profile.name)} />
            <Card title="کلینیک">
                <div className="grid gap-4 sm:grid-cols-2">
                    {text('district', 'محله')}
                    {text('workingHours', 'ساعت کاری')}
                    {text('phone', 'تلفن')}
                    {text('receptionPhone', 'تلفن پذیرش')}
                    <div className="sm:col-span-2">{text('address', 'نشانی')}</div>
                    <div className="sm:col-span-2">{text('facilities', 'امکانات (با ویرگول جدا کنید)')}</div>
                    <Field label="معرفی" error={form.errors.description} className="sm:col-span-2"><textarea className="input min-h-32" value={form.data.description} onChange={(e) => form.setData('description', e.target.value)} /></Field>
                    <div className="flex flex-wrap gap-5 sm:col-span-2">
                        <Toggle checked={form.data.hasParking} onChange={(v) => form.setData('hasParking', v)} label="پارکینگ" />
                        <Toggle checked={form.data.isEquipped3D} onChange={(v) => form.setData('isEquipped3D', v)} label="اسکنر سه‌بعدی" />
                        <Toggle checked={form.data.hasOPG} onChange={(v) => form.setData('hasOPG', v)} label="OPG" />
                    </div>
                </div>
            </Card>
            <SaveBar error={refusal(form.errors)} busy={form.processing} onSave={() => form.put(route('ortho_ir.profile.update'), { preserveScroll: true })} />
        </div>
    );
}

/** What Ortho.ir sets itself: shown, not edited. */
function Fixed({ profile, name }: { profile: Profile; name: string }) {
    const photo = str(profile.photoUrl) || str(profile.logoUrl);
    const base = usePage<{ ortho: OrthoIrFrame }>().props.ortho.me?.public_url;
    const src = photo && /^https?:/.test(photo) ? photo : photo && base ? new URL(photo, base).toString() : '';
    return (
        <Card>
            <div className="flex items-center gap-4">
                {src ? <img src={src} alt="" className="h-16 w-16 rounded-full object-cover" /> : <div className="h-16 w-16 rounded-full bg-canvas" />}
                <div>
                    <p className="font-semibold">{name}</p>
                    {str(profile.medicalCode) && <p className="text-[13px] text-muted">نظام پزشکی {str(profile.medicalCode)}</p>}
                    {!str(profile.medicalCode) && str(profile.city) && <p className="text-[13px] text-muted">{[str(profile.province), str(profile.city)].filter(Boolean).join('، ')}</p>}
                    <p className="mt-1 text-[12px] text-faint">نام، شمارهٔ نظام پزشکی، شهر کلینیک و عکس را تیم ارتو تنظیم می‌کند.</p>
                </div>
            </div>
        </Card>
    );
}
