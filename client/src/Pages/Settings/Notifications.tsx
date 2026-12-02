/**
 * Settings → «اعلان‌ها» (phase 8.1, decisions/0101): for each event the clinic can be told about,
 * whether it is on, which roles hear of it, whether the doctor it names does too, and the clinic's own
 * title; for a patient event also whether the patient hears of it and how, and its number of days;
 * and whether staff get it by Bale or SMS too (decisions/0102). Every setting is this clinic's
 * (owner's ask 2026-10-31); «پیش‌فرض» goes back to the catalogue.
 */
import { router, useForm } from '@inertiajs/react';
import type { ChangeEvent } from 'react';
import { Badge, Card, Field, PageHeader } from '@/Components/ui';
import RemindersLink from '@/Components/rare/RemindersLink';
import AppLayout from '@/Layouts/AppLayout';
import { Bell, Check } from '@/lib/icons';

interface Rule {
    event: string;
    label: string;
    hint: string;
    words: Record<string, string>;
    /** The clinic's own title; null = the catalogue's `default_template`. */
    template: string | null;
    default_template: string;
    enabled: boolean;
    roles: string[];
    to_doctor: boolean;
    to_patient: boolean;
    staff_message: boolean;
    patient_channel: string;
    param: number | null;
    patient_event: boolean;
    param_spec: { label: string; min: number; max: number } | null;
    urgent: boolean;
    customized: boolean;
}
interface RoleOption { key: string; label: string }

function RuleCard({ rule, roles, channels }: { rule: Rule; roles: RoleOption[]; channels: Record<string, string> }) {
    const form = useForm({ event: rule.event, enabled: rule.enabled, roles: rule.roles, to_doctor: rule.to_doctor, to_patient: rule.to_patient, staff_message: rule.staff_message, patient_channel: rule.patient_channel, param: rule.param, urgent: rule.urgent, template: rule.template ?? '', reset: false });
    const save = () => form.put(route('settings.notifications.update'), { preserveScroll: true });
    const reset = () => router.put(route('settings.notifications.update'), { event: rule.event, enabled: true, reset: true }, { preserveScroll: true });
    const toggleRole = (key: string) => form.setData('roles', form.data.roles.includes(key) ? form.data.roles.filter((r) => r !== key) : [...form.data.roles, key]);
    return (
        <Card
            title={<span className="flex items-center gap-2">{rule.label}{rule.customized && <Badge tone="brand">تنظیم مطب</Badge>}</span>}
            actions={
                <label className="flex items-center gap-2 text-[13px]">
                    <input type="checkbox" checked={form.data.enabled} onChange={(e) => form.setData('enabled', e.target.checked)} />
                    روشن
                </label>
            }
        >
            <div className="grid gap-3">
                <p className="text-[13px] text-muted">{rule.hint}</p>
                <Field label="چه کسانی اعلان بگیرند" error={form.errors.roles}>
                    <div className="flex flex-wrap gap-x-4 gap-y-2">
                        {roles.map((r) => (
                            <label key={r.key} className="flex items-center gap-2 text-[13px]">
                                <input type="checkbox" checked={form.data.roles.includes(r.key)} onChange={() => toggleRole(r.key)} />
                                {r.label}
                            </label>
                        ))}
                        <label className="flex items-center gap-2 text-[13px]">
                            <input type="checkbox" checked={form.data.to_doctor} onChange={(e) => form.setData('to_doctor', e.target.checked)} />
                            پزشکِ همان مورد
                        </label>
                    </div>
                </Field>
                <label className="flex items-center gap-2 text-[13px]">
                    <input type="checkbox" checked={form.data.staff_message} onChange={(e) => form.setData('staff_message', e.target.checked)} />
                    به همکاران مطب با بله یا پیامک هم برسد (هزینه از کیف پول مطب)
                </label>
                <label className="flex items-center gap-2 text-[13px]">
                    <input type="checkbox" checked={form.data.urgent} onChange={(e) => form.setData('urgent', e.target.checked)} />
                    فوری: از ساعت سکوت و سقف روزانه بگذرد
                </label>
                {rule.patient_event && (
                    <div className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-2">
                        <label className="flex items-center gap-2 text-[13px] sm:col-span-2">
                            <input type="checkbox" checked={form.data.to_patient} onChange={(e) => form.setData('to_patient', e.target.checked)} />
                            به خود بیمار هم خبر داده شود
                        </label>
                        {form.data.to_patient && (
                            <Field label="از چه راهی" error={form.errors.patient_channel} hint="اگر برای بیماری راه دیگری در پرونده‌اش ثبت شده باشد، همان به کار می‌رود.">
                                <select className="input" value={form.data.patient_channel} onChange={(e) => form.setData('patient_channel', e.target.value)}>
                                    {Object.entries(channels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                                </select>
                            </Field>
                        )}
                        {rule.param_spec && (
                            <Field label={rule.param_spec.label} error={form.errors.param}>
                                <input className="input ltr" type="number" min={rule.param_spec.min} max={rule.param_spec.max} value={form.data.param ?? ''} onChange={(e) => form.setData('param', e.target.value === '' ? null : Number(e.target.value))} />
                            </Field>
                        )}
                    </div>
                )}
                <Field
                    label={rule.patient_event ? 'متن پیام بیمار' : 'متن اعلان'}
                    error={form.errors.template}
                    hint={`خالی بگذارید تا متن پیش‌فرض به کار رود. کلمه‌های قابل استفاده: ${Object.entries(rule.words).map(([w, l]) => `{${w}} ${l}`).join('، ')}`}
                >
                    <input className="input" maxLength={200} placeholder={rule.default_template} value={form.data.template} onChange={(e) => form.setData('template', e.target.value)} />
                </Field>
                <div className="flex flex-wrap justify-end gap-2">
                    {rule.customized && <button type="button" className="btn-ghost" onClick={reset}>پیش‌فرض</button>}
                    <button type="button" className="btn-secondary" onClick={() => router.post(route('settings.notifications.test'), { event: rule.event }, { preserveScroll: true })}><Bell size={16} />آزمایشی برای من</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.isDirty} onClick={save}><Check size={16} />ذخیره</button>
                </div>
            </div>
        </Card>
    );
}

interface Limits { quiet_from: number; quiet_to: number; daily_cap: number }

/** The clinic's quiet hours and daily cap for messages (decisions/0103). */
function LimitsCard({ limits }: { limits: Limits }) {
    const form = useForm<Limits>(limits);
    const num = (k: keyof Limits) => (e: ChangeEvent<HTMLInputElement>) => form.setData(k, Number(e.target.value || 0));
    return (
        <Card title="ساعت سکوت و سقف روزانه">
            <div className="grid gap-3">
                <p className="text-[13px] text-muted">پیامک، بله و پیام اپلیکیشن بیمار در ساعت سکوت نمی‌رود و بعد از آن فرستاده می‌شود. هر بیمار در روز بیش از سقف پیام نمی‌گیرد؛ یادآوری نوبت هم شمرده می‌شود. اعلان‌های داخل اپلیکیشن مطب همیشه می‌رسند.</p>
                <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="سکوت از ساعت" error={form.errors.quiet_from}><input className="input ltr" type="number" min={0} max={23} value={form.data.quiet_from} onChange={num('quiet_from')} /></Field>
                    <Field label="تا ساعت" error={form.errors.quiet_to}><input className="input ltr" type="number" min={0} max={23} value={form.data.quiet_to} onChange={num('quiet_to')} /></Field>
                    <Field label="سقف پیام هر بیمار در روز" error={form.errors.daily_cap} hint="۰ یعنی بدون سقف"><input className="input ltr" type="number" min={0} max={20} value={form.data.daily_cap} onChange={num('daily_cap')} /></Field>
                </div>
                <div className="flex justify-end">
                    <button type="button" className="btn-primary" disabled={form.processing || !form.isDirty} onClick={() => form.put(route('settings.notifications.limits'), { preserveScroll: true })}><Check size={16} />ذخیره</button>
                </div>
            </div>
        </Card>
    );
}

export default function Notifications({ rules, roles, patientChannels, limits }: { rules: Rule[]; roles: RoleOption[]; patientChannels: Record<string, string>; limits: Limits }) {
    return (
        <AppLayout title="اعلان‌ها">
            <PageHeader
                title="اعلان‌ها"
                subtitle="هر رویداد به چه کسی خبر داده شود و با چه متنی. این تنظیمات فقط مال همین مطب است. اعلان‌ها در «اعلان‌ها»ی منو دیده می‌شوند."
            />
            <RemindersLink />
            <div className="grid gap-4">
                <LimitsCard limits={limits} />
                {rules.map((r) => <RuleCard key={`${r.event}:${r.customized}:${r.template ?? ''}`} rule={r} roles={roles} channels={patientChannels} />)}
            </div>
        </AppLayout>
    );
}
