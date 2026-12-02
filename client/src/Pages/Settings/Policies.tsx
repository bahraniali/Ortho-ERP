/**
 * The clinic's policies: each rule with its value for the clinic and, where the rule allows, for a service or an
 * appointment type.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Card, ChoiceCards, Field, NumberInput, PageHeader } from '@/Components/ui';
import RemindersLink from '@/Components/rare/RemindersLink';
import InstalmentPolicyEditor, { type InstalmentPolicy } from '@/Components/plans/InstalmentPolicyEditor';
import AppLayout from '@/Layouts/AppLayout';
import { Save } from '@/lib/icons';

interface Policy { label: string; hint: string; scopes: string[]; unit: string | null; options: Record<string, string> | null; labels: Record<string, string> | null; default: unknown }
type Obj = Record<string, unknown>;

/** Field labels for the parts of compound policies; anything missing falls back to its key. */
const PART: Record<string, string> = { deadline_hours: 'مهلت (ساعت قبل از نوبت)', hours: 'تا چند ساعت قبل', max_reschedules: 'حداکثر دفعات جابه‌جایی', block_online_after: 'بستن رزرو آنلاین بعد از چند غیبت (۰ = هرگز)', offer_hours: 'اعتبار پیشنهاد (ساعت)', before_hours: 'ساعت‌های قبل از نوبت (با کاما)', events: 'کدام پیام‌ها', grace_days: 'روزهای مهلت پس از سررسید', hour: 'ساعت یادآوری آخر روز (۰ تا ۲۳)', escalate_days: 'ارجاع به مدیر پس از چند روز', behind_days: 'عقب‌افتاده پس از چند روز بدون نوبت', lost_days: 'گم‌شده پس از چند روز بدون نوبت', kinds: 'کدام مدارک' };
const SCOPE: Record<string, string> = { clinic: 'مطب', service: 'خدمت', appointment_type: 'نوع نوبت' };

/**
 * Every policy from the server's registry, edited by the shape of its value: a choice, a number,
 * a set of choices, or an object whose first choice field is the mode. A new policy on the server
 * appears here without client changes.
 */
export default function Policies({ values, registry, roles }: { values: Record<string, unknown>; registry: Record<string, Policy>; roles: Record<string, string> }) {
    return (
        <AppLayout title="قوانین مطب">
            <PageHeader title="قوانین مطب" subtitle="قوانینی که هر مطب می‌تواند متفاوت تنظیم کند. تغییرات برای رزروهای بعدی ثبت می‌شود." />
            <RemindersLink />
            <div className="grid gap-4 lg:grid-cols-2">
                {Object.entries(registry).map(([key, p]) => <PolicyCard key={key} k={key} p={p} initial={values[key]} roles={roles} />)}
            </div>
        </AppLayout>
    );
}

function PolicyCard({ k, p, initial, roles }: { k: string; p: Policy; initial: unknown; roles: Record<string, string> }) {
    const [value, setValue] = useState<unknown>(initial);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const dirty = JSON.stringify(value) !== JSON.stringify(initial);
    const save = () => router.put(route('settings.policies.update'), { key: k, value } as never, {
        preserveScroll: true,
        onStart: () => { setSaving(true); setError(undefined); },
        onFinish: () => setSaving(false),
        onError: (e) => setError(Object.values(e)[0]),
    });
    const opts = (o: Record<string, string>) => Object.entries(o).map(([v, label]) => ({ value: v, label }));
    let editor;
    if (typeof p.default === 'number') {
        editor = <Field label={p.unit ?? undefined}><NumberInput className="input w-32" value={value as number} onChange={(e) => setValue(Number(e.target.value || 0))} /></Field>;
    } else if (typeof p.default === 'string') {
        editor = <ChoiceCards size="sm" columns={2} value={value as string} onChange={setValue} options={opts(p.options ?? {})} />;
    } else if (Array.isArray(p.default)) {
        editor = <ChoiceCards size="sm" multiple value={value as string[]} onChange={setValue} options={opts(p.options ?? {})} />;
    } else if (k === 'plan.instalments') {
        // Lists of bands and options (decisions/0306): the generic object editor draws only flat fields.
        editor = <InstalmentPolicyEditor value={value as InstalmentPolicy} onChange={setValue} />;
    } else if (k === 'override.roles') {
        const v = value as Record<string, string[]>;
        editor = (
            <div className="grid gap-3">
                {Object.entries(p.options ?? {}).map(([kind, label]) => (
                    <Field key={kind} label={label}><ChoiceCards size="sm" multiple columns={4} value={v[kind] ?? []} onChange={(r) => setValue({ ...v, [kind]: r })} options={opts(roles)} /></Field>
                ))}
            </div>
        );
    } else {
        editor = <ObjectEditor value={value as Obj} defaults={p.default as Obj} options={p.options ?? {}} labels={p.labels ?? p.options ?? {}} onChange={setValue} />;
    }
    return (
        <Card title={p.label} actions={<span className="text-[12px] text-faint">{p.scopes.map((s) => SCOPE[s] ?? s).join('، ')}</span>}>
            <p className="mb-3 text-[13px] text-muted">{p.hint}</p>
            {editor}
            {error && <p className="mt-2 text-[13px] text-bad">{error}</p>}
            <div className="mt-3 flex justify-end gap-2">
                {dirty && <button type="button" className="btn-ghost" onClick={() => setValue(initial)}>بازگردانی</button>}
                <button type="button" className="btn-primary" disabled={!dirty || saving} onClick={save}><Save size={16} />ذخیره</button>
            </div>
        </Card>
    );
}

/**
 * An object policy: string fields are picked from the options, numbers and number lists are
 * typed, and a list of choices is picked from the policy's labels (its options when it has none).
 */
function ObjectEditor({ value, defaults, options, labels, onChange }: { value: Obj; defaults: Obj; options: Record<string, string>; labels: Record<string, string>; onChange: (v: Obj) => void }) {
    const set = (f: string, v: unknown) => onChange({ ...value, [f]: v });
    const mode = typeof value.mode === 'string' ? value.mode : null;
    return (
        <div className="grid gap-3">
            {Object.entries(defaults).map(([f, d]) => {
                if (typeof d === 'string') return <ChoiceCards key={f} size="sm" columns={2} value={value[f] as string} onChange={(v) => set(f, v)} options={Object.entries(options).map(([v, label]) => ({ value: v, label }))} />;
                if (mode === 'off') return null;
                if (typeof d === 'number') return <Field key={f} label={labels[f] ?? PART[f] ?? f}><NumberInput className="input w-32" value={value[f] as number} onChange={(e) => set(f, Number(e.target.value || 0))} /></Field>;
                if (Array.isArray(d) && typeof d[0] === 'number') {
                    return <Field key={f} label={PART[f] ?? f}><input className="input ltr w-48" defaultValue={(value[f] as number[]).join(',')} onChange={(e) => set(f, e.target.value.split(/[,،\s]+/).filter(Boolean).map(Number))} /></Field>;
                }
                if (Array.isArray(d)) return <Field key={f} label={PART[f] ?? f}><ChoiceCards size="sm" multiple columns={2} value={value[f] as string[]} onChange={(v) => set(f, v)} options={Object.entries(labels).map(([v, label]) => ({ value: v, label }))} /></Field>;
                return null;
            })}
        </div>
    );
}
