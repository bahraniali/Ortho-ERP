/**
 * Staff: the people of the clinic with their roles, colours and clinician flag, each role's permissions, and a
 * person's own exceptions.
 */
import { router, useForm, usePage } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader, PasswordInput, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Clock, Key, Lock, Pencil, ShieldCheck, Stethoscope, UserPlus } from '@/lib/icons';
import { faDateTime, faNum } from '@/lib/format';
import type { SharedProps } from '@/types';

interface Exceptions { granted: string[]; revoked: string[] }
interface Member { id: number; name: string; mobile: string; role: string; title: string | null; is_clinician: number | boolean; color: string | null; is_active: number | boolean; access_until: string | null; has_password: number | boolean; exceptions: Exceptions }
interface RoleAccess { role: string; permissions: string[]; customized: boolean; editable: boolean }
interface PermissionGroup { label: string; permissions: Array<{ key: string; label: string }> }

/**
 * «همکاران مطب»: the people, and what each role and each person may do in this clinic (decisions/0045).
 * The server checks every rule (owner fixed, not oneself, only what the manager holds); this page
 * only shows the choices.
 */
export default function Staff({ staff, roles, assignable, maxSupportHours, roleAccess, permissionGroups, me }: { staff: Member[]; roles: Record<string, string>; assignable: string[]; maxSupportHours: number; roleAccess: RoleAccess[]; permissionGroups: PermissionGroup[]; me: number }) {
    const [editing, setEditing] = useState<Member | 'new' | null>(null);
    const [roleEditing, setRoleEditing] = useState<RoleAccess | null>(null);
    const [accessOf, setAccessOf] = useState<Member | null>(null);
    const total = permissionGroups.reduce((n, g) => n + g.permissions.length, 0);
    const roleList = (role: string) => roleAccess.find((r) => r.role === role)?.permissions ?? [];
    const form = useForm({ name: '', mobile: '', role: 'reception', title: '', is_clinician: false, color: '#0f766e', is_active: true, password: '' });
    const open = (m: Member | 'new') => {
        form.clearErrors();
        form.setData(m === 'new'
            ? { name: '', mobile: '', role: 'reception', title: '', is_clinician: false, color: '#0f766e', is_active: true, password: '' }
            : { name: m.name, mobile: m.mobile, role: m.role, title: m.title ?? '', is_clinician: !!m.is_clinician, color: m.color ?? '#0f766e', is_active: !!m.is_active, password: '' });
        setEditing(m);
    };
    // «پزشک» always treats patients; the manager and, since decisions/0312, an assistant (a photographer, a
    // hygienist) are asked; other roles never do (decisions/0205, owner's ask 2026-11-02); the server applies the same rule.
    const pickRole = (role: string) => {
        const before = editing && editing !== 'new' ? editing.role : null;
        const treats = role === 'clinician' || ((role === 'owner' || role === 'assistant' || role === before) && form.data.is_clinician);
        form.setData({ ...form.data, role, is_clinician: treats });
    };
    const submit = () => {
        const done = { preserveScroll: true, onSuccess: () => setEditing(null) };
        if (editing === 'new') form.post(route('settings.staff.store'), done);
        else if (editing) form.put(route('settings.staff.update', editing.id), done);
    };
    return (
        <AppLayout title="همکاران مطب">
            <PageHeader title="همکاران مطب" subtitle="هر نفر با شماره موبایل خودش و رمز عبور (یا کد پیامکی) وارد می‌شود" actions={<button type="button" className="btn-primary" onClick={() => open('new')}><UserPlus size={18} />افزودن</button>} />
            <Card padded={false}>
                {staff.length ? (
                    <ul className="divide-y divide-line">
                        {staff.filter((m) => m.role !== 'support').map((m) => (
                            <li key={m.id} className={`flex items-center gap-3 px-4 py-3 sm:px-5 ${m.is_active ? '' : 'opacity-60'}`}>
                                <span className="size-3 shrink-0 rounded-full" style={{ background: m.color ?? 'var(--color-line-strong)' }} aria-hidden />
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2 font-medium">
                                        {m.name}
                                        {!!m.is_clinician && <Badge tone="brand"><Stethoscope size={13} />درمانگر</Badge>}
                                        {!!m.is_clinician && m.role !== 'clinician' && m.role !== 'owner' && m.role !== 'assistant' && <Badge tone="warn">نوبت می‌گیرد ولی نقشش پزشک نیست</Badge>}
                                        {!m.is_active && <Badge>غیرفعال</Badge>}
                                        {!m.has_password && <Badge tone="warn"><Key size={13} />بدون رمز</Badge>}
                                    </p>
                                    <p className="text-[13px] text-muted"><span className="ltr inline-block">{m.mobile}</span> · {roles[m.role] ?? m.role}{m.title ? ` · ${m.title}` : ''}</p>
                                </div>
                                {m.exceptions.granted.length + m.exceptions.revoked.length > 0 && <Badge tone="warn">دسترسی جدا از نقش</Badge>}
                                <button type="button" className="btn-ghost min-h-10" aria-label={`دسترسی‌های ${m.name}`} title="دسترسی‌ها" onClick={() => setAccessOf(m)}><ShieldCheck size={16} /></button>
                                <button type="button" className="btn-ghost min-h-10" aria-label={`ویرایش ${m.name}`} onClick={() => open(m)}><Pencil size={16} /></button>
                            </li>
                        ))}
                    </ul>
                ) : <EmptyState title="هنوز کسی اضافه نشده." />}
            </Card>
            <SupportAccess people={staff.filter((m) => m.role === 'support')} maxHours={maxSupportHours} />
            <Card title="دسترسی هر نقش در این مطب" className="mt-4" padded={false}>
                <p className="border-b border-line px-4 py-3 text-[13px] text-muted sm:px-5">هر نقش با فهرست پیش‌فرض شروع می‌کند؛ می‌توانید آن را برای مطب خودتان تغییر دهید. برای یک نفر هم از دکمهٔ <ShieldCheck size={13} className="inline" /> کنار نامش دسترسی جدا بدهید.</p>
                <ul className="divide-y divide-line">
                    {roleAccess.map((r) => (
                        <li key={r.role} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                            <div className="min-w-0 flex-1">
                                <p className="flex flex-wrap items-center gap-2 font-medium">{roles[r.role] ?? r.role}{r.customized && <Badge tone="brand">تغییر داده شده</Badge>}</p>
                                <p className="text-[13px] text-muted">{r.editable ? `${r.permissions.length} از ${total} دسترسی` : 'همهٔ دسترسی‌ها؛ ثابت'}</p>
                            </div>
                            {r.editable ? <button type="button" className="btn-ghost min-h-10" aria-label={`دسترسی‌های نقش ${roles[r.role]}`} onClick={() => setRoleEditing(r)}><Pencil size={16} /></button> : <Lock size={16} className="text-faint" aria-label="ثابت" />}
                        </li>
                    ))}
                </ul>
            </Card>
            {roleEditing && <RoleAccessModal role={roleEditing} label={roles[roleEditing.role] ?? roleEditing.role} groups={permissionGroups} onClose={() => setRoleEditing(null)} />}
            {accessOf && <PersonAccessModal member={accessOf} roleLabel={roles[accessOf.role] ?? accessOf.role} roleList={roleList(accessOf.role)} isMe={accessOf.id === me} groups={permissionGroups} onClose={() => setAccessOf(null)} />}
            <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'افزودن به همکاران مطب' : 'ویرایش'}>
                <div className="grid gap-4">
                    <Field label="نام" error={form.errors.name}><input className="input" disabled={editing !== 'new'} value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                    <Field label="موبایل" error={form.errors.mobile}><input className="input ltr" inputMode="tel" disabled={editing !== 'new'} value={form.data.mobile} onChange={(e) => form.setData('mobile', e.target.value)} /></Field>
                    <Field label="نقش" error={form.errors.role}><ChoiceCards size="sm" value={form.data.role} onChange={pickRole} options={assignable.map((value) => ({ value, label: roles[value] ?? value }))} /></Field>
                    <Field label="عنوان (اختیاری)" hint="مثلاً «متخصص ارتودنسی»" error={form.errors.title}><input className="input" value={form.data.title} onChange={(e) => form.setData('title', e.target.value)} /></Field>
                    {form.data.role === 'owner' && <Toggle checked={form.data.is_clinician} onChange={(v) => form.setData('is_clinician', v)} label="خودش هم درمان می‌کند و نوبت می‌گیرد" />}
                    {/* A photographer or hygienist (decisions/0312): appointments and earnings, never a doctor's powers. */}
                    {form.data.role === 'assistant' && <Toggle checked={form.data.is_clinician} onChange={(v) => form.setData('is_clinician', v)} label="درمانگر است و نوبت می‌گیرد (مثل عکاس یا جرم‌گیری)، بدون اختیارات پزشک" />}
                    {form.data.role === 'clinician' && <p className="flex items-center gap-2 text-[13px] text-muted"><Stethoscope size={15} />پزشک نوبت می‌گیرد. ساعت کاری و نوبت‌هایش در «پزشکان» تنظیم می‌شود.</p>}
                    {form.data.is_clinician && <Field label="رنگ در تقویم"><input type="color" className="h-10 w-20 rounded-xl border border-line" value={form.data.color} onChange={(e) => form.setData('color', e.target.value)} /></Field>}
                    <Field
                        label={editing !== 'new' && editing?.has_password ? 'رمز عبور جدید (اختیاری)' : 'رمز عبور'}
                        hint={editing !== 'new' && editing?.has_password ? 'خالی بماند، رمز قبلی می‌ماند.' : 'دست‌کم ۸ نویسه. بعداً خودش از «حساب من» عوض می‌کند.'}
                        error={form.errors.password}
                    >
                        <PasswordInput autoComplete="new-password" value={form.data.password} onChange={(v) => form.setData('password', v)} />
                    </Field>
                    {editing !== 'new' && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فعال" />}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={submit}>ذخیره</button>
                    </div>
                </div>
            </Modal>
        </AppLayout>
    );
}

/** The grouped switches both editors share; `note` marks a switch that differs from the role. */
function PermissionSwitches({ groups, has, onChange, note, disabled = false }: { groups: PermissionGroup[]; has: (key: string) => boolean; onChange: (key: string, on: boolean) => void; note?: (key: string) => string | null; disabled?: boolean }) {
    return (
        <div className="grid gap-4">
            {groups.map((g) => (
                <fieldset key={g.label} className="grid gap-2" disabled={disabled}>
                    <legend className="mb-1 text-[13px] font-semibold text-muted">{g.label}</legend>
                    {g.permissions.map((p) => (
                        <div key={p.key} className="flex items-center justify-between gap-3">
                            <Toggle checked={has(p.key)} onChange={(v) => !disabled && onChange(p.key, v)} label={p.label} />
                            {note?.(p.key) && <Badge tone="warn">{note(p.key)}</Badge>}
                        </div>
                    ))}
                </fieldset>
            ))}
        </div>
    );
}

function RoleAccessModal({ role, label, groups, onClose }: { role: RoleAccess; label: string; groups: PermissionGroup[]; onClose: () => void }) {
    const [list, setList] = useState(new Set(role.permissions));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const send = (data: { reset: true } | { permissions: string[] }) => {
        setBusy(true);
        router.put(route('settings.roles.permissions', role.role), data, { preserveScroll: true, onSuccess: onClose, onError: (e) => setError(Object.values(e)[0] ?? 'ذخیره نشد.'), onFinish: () => setBusy(false) });
    };
    return (
        <Modal open onClose={onClose} title={`دسترسی‌های نقش «${label}»`}>
            <div className="grid gap-4">
                <p className="text-[13px] text-muted">برای همهٔ کسانی که این نقش را دارند، در همین مطب. دسترسی جدای هر نفر سر جایش می‌ماند.</p>
                <PermissionSwitches groups={groups} has={(k) => list.has(k)} onChange={(k, on) => setList((s) => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n; })} />
                {error && <p className="text-[13px] text-bad">{error}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                    {role.customized && <button type="button" className="btn-ghost me-auto" disabled={busy} onClick={() => send({ reset: true })}>بازگشت به پیش‌فرض</button>}
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={busy} onClick={() => send({ permissions: [...list] })}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}

function PersonAccessModal({ member, roleLabel, roleList, isMe, groups, onClose }: { member: Member; roleLabel: string; roleList: string[]; isMe: boolean; groups: PermissionGroup[]; onClose: () => void }) {
    const fromRole = new Set(roleList);
    const start = new Set([...roleList.filter((k) => !member.exceptions.revoked.includes(k)), ...member.exceptions.granted]);
    const [list, setList] = useState(start);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const fixed = member.role === 'owner' || isMe;
    // Only what differs from the role is stored, so a later change to the role still reaches this person.
    const save = () => {
        const all = groups.flatMap((g) => g.permissions.map((p) => p.key));
        setBusy(true);
        router.put(
            route('settings.staff.permissions', member.id),
            { granted: all.filter((k) => list.has(k) && !fromRole.has(k)), revoked: all.filter((k) => !list.has(k) && fromRole.has(k)) },
            { preserveScroll: true, onSuccess: onClose, onError: (e) => setError(Object.values(e)[0] ?? 'ذخیره نشد.'), onFinish: () => setBusy(false) },
        );
    };
    return (
        <Modal open onClose={onClose} title={`دسترسی‌های ${member.name}`}>
            <div className="grid gap-4">
                <p className="text-[13px] text-muted">
                    {member.role === 'owner' ? 'مدیر مطب همیشه همهٔ دسترسی‌ها را دارد.' : isMe ? 'دسترسی خودتان را نمی‌توانید تغییر دهید؛ مدیر دیگری این کار را می‌کند.' : `نقش: ${roleLabel}. هر کلیدی که با نقش فرق کند فقط برای همین نفر است.`}
                </p>
                <PermissionSwitches
                    groups={groups}
                    disabled={fixed}
                    has={(k) => (member.role === 'owner' ? true : list.has(k))}
                    onChange={(k, on) => setList((s) => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n; })}
                    note={(k) => (fixed || list.has(k) === fromRole.has(k) ? null : list.has(k) ? 'اضافه بر نقش' : 'برداشته از نقش')}
                />
                {error && <p className="text-[13px] text-bad">{error}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                    {!fixed && (member.exceptions.granted.length + member.exceptions.revoked.length > 0) && <button type="button" className="btn-ghost me-auto" disabled={busy} onClick={() => setList(new Set(roleList))}>مثل نقش</button>}
                    <button type="button" className="btn-secondary" onClick={onClose}>{fixed ? 'بستن' : 'انصراف'}</button>
                    {!fixed && <button type="button" className="btn-primary" disabled={busy} onClick={save}>ذخیره</button>}
                </div>
            </div>
        </Modal>
    );
}

/**
 * «دسترسی موقت پشتیبانی» (decisions/0123): the owner lets Ortho's support look for a few hours; the
 * role only sees, and access closes by itself at its end or when the owner closes it.
 */
function SupportAccess({ people, maxHours }: { people: Member[]; maxHours: number }) {
    const isOwner = usePage<SharedProps>().props.auth?.clinic?.role === 'owner';
    const form = useForm({ name: 'پشتیبانی ارتو', mobile: '', hours: 4 as number | string });
    const live = (m: Member) => !!m.is_active && !!m.access_until && new Date(m.access_until) > new Date();
    return (
        <Card title="دسترسی موقت پشتیبانی" className="mt-4">
            <p className="mb-3 text-[13px] text-muted">برای بررسی یک مشکل، به پشتیبانی ارتو برای چند ساعت اجازهٔ <b>دیدن</b> بدهید. پشتیبانی چیزی را تغییر نمی‌دهد و هرچه ببیند در گزارش رویدادها ثبت می‌شود. دسترسی در پایان زمان خودبه‌خود بسته می‌شود.</p>
            {people.length > 0 && (
                <ul className="mb-4 grid gap-2 text-[13px]">
                    {people.map((m) => (
                        <li key={m.id} className="flex flex-wrap items-center gap-2">
                            <Clock size={16} className="text-brand-600" />
                            <span className="flex-1">{m.name} · <span className="ltr inline-block">{m.mobile}</span> · {live(m) ? `تا ${faDateTime(m.access_until!)}` : 'بسته'}</span>
                            {live(m) && isOwner && <button type="button" className="btn-ghost min-h-10" onClick={() => router.post(route('settings.staff.support.revoke', m.id), {}, { preserveScroll: true })}>بستن دسترسی</button>}
                        </li>
                    ))}
                </ul>
            )}
            {isOwner ? (
                <div className="grid gap-3 sm:grid-cols-[2fr_2fr_1fr_auto] sm:items-end">
                    <Field label="نام" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                    <Field label="موبایل پشتیبان" error={form.errors.mobile}><input className="input ltr" inputMode="tel" value={form.data.mobile} onChange={(e) => form.setData('mobile', e.target.value)} /></Field>
                    <Field label={`چند ساعت (تا ${faNum(maxHours)})`} error={form.errors.hours}><input className="input" type="number" min={1} max={maxHours} value={form.data.hours} onChange={(e) => form.setData('hours', e.target.value)} /></Field>
                    <button type="button" className="btn-primary min-h-11" disabled={form.processing || !form.data.mobile} onClick={() => form.post(route('settings.staff.support'), { preserveScroll: true, onSuccess: () => form.reset('mobile') })}>دادن دسترسی</button>
                </div>
            ) : <p className="text-[13px] text-muted">فقط مدیر مطب می‌تواند این دسترسی را بدهد.</p>}
        </Card>
    );
}
