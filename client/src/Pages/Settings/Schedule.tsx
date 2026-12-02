/**
 * Working hours and blocks: each clinician's and resource's weekly hours, and the times the clinic, a person or a
 * resource is closed.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import TimeInput from '@/Components/TimeInput';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDay } from '@/lib/format';
import { todayIso } from '@/lib/jalali';
import { Pencil, Plus, Save, Trash2 } from '@/lib/icons';

interface Person { id: number; name: string; color: string | null }
interface Resource { id: number; kind: string; name: string; is_active: number | boolean }
export interface Hour { id: number; owner_type: 'staff' | 'resource'; owner_id: number; weekday: number; start: string; end: string }
export interface Block { id: number; owner_type: 'clinic' | 'staff' | 'resource'; owner_id: number | null; from_day: string; from: string; to_day: string; to: string; reason: string | null }
interface Row { weekday: number; start: string; end: string }

// The Iranian week, Saturday first; values are JavaScript weekdays as the server stores them.
const WEEK: Array<[number, string]> = [[6, 'شنبه'], [0, 'یکشنبه'], [1, 'دوشنبه'], [2, 'سه‌شنبه'], [3, 'چهارشنبه'], [4, 'پنجشنبه'], [5, 'جمعه']];

export default function Schedule({ clinicians, resources, hours, blocks, resource_kinds }: { clinicians: Person[]; resources: Resource[]; hours: Hour[]; blocks: Block[]; resource_kinds: Record<string, string> }) {
    const ownerName = (b: Block) => (b.owner_type === 'clinic' ? 'کل مطب' : b.owner_type === 'staff' ? clinicians.find((c) => c.id === b.owner_id)?.name : resources.find((r) => r.id === b.owner_id)?.name) ?? '—';
    return (
        <AppLayout title="ساعت کاری و تعطیلی">
            <PageHeader title="ساعت کاری و تعطیلی" subtitle="وقت‌های خالی نوبت از همین ساعت‌ها، منهای تعطیلی‌ها و نوبت‌های ثبت‌شده ساخته می‌شوند" />
            <div className="grid gap-4">
                {clinicians.map((c) => <WeekEditor key={c.id} title={c.name} ownerType="staff" ownerId={c.id} rows={hours.filter((h) => h.owner_type === 'staff' && h.owner_id === c.id)} />)}
                {!clinicians.length && <Card><EmptyState title="درمانگر فعالی نیست.">از «همکاران مطب» یک نفر را درمانگر کنید.</EmptyState></Card>}
                <Resources resources={resources} kinds={resource_kinds} />
                <Blocks blocks={blocks} clinicians={clinicians} resources={resources} ownerName={ownerName} />
            </div>
        </AppLayout>
    );
}

/** One person's or unit's week of working hours, saved as a whole. Also used on «پزشکان». */
export function WeekEditor({ title, ownerType, ownerId, rows: initial }: { title: string; ownerType: 'staff' | 'resource'; ownerId: number; rows: Hour[] }) {
    const form = useForm<{ owner_type: string; owner_id: number; rows: Row[] }>({ owner_type: ownerType, owner_id: ownerId, rows: initial.map(({ weekday, start, end }) => ({ weekday, start, end })) });
    const rows = form.data.rows;
    const set = (i: number, patch: Partial<Row>) => form.setData('rows', rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    const errs = form.errors as Record<string, string>;
    return (
        <Card title={`ساعت کاری ${title}`} actions={<button type="button" className="btn-primary min-h-10" disabled={!form.isDirty || form.processing} onClick={() => form.put(route('settings.hours.update'), { preserveScroll: true, onSuccess: () => form.setDefaults() })}><Save size={16} />ذخیره</button>}>
            <div className="grid gap-2">
                {WEEK.map(([wd, label]) => {
                    const mine = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.weekday === wd);
                    return (
                        <div key={wd} className="flex flex-wrap items-center gap-2 border-b border-line py-2 last:border-0">
                            <span className="w-20 shrink-0 text-[14px] font-medium">{label}</span>
                            {!mine.length && <span className="text-[13px] text-faint">تعطیل</span>}
                            {mine.map(({ r, i }) => (
                                <span key={i} className="flex items-center gap-1 rounded-xl border border-line bg-surface px-1.5 py-1">
                                    <TimeInput compact label="شروع" invalid={!!errs[`rows.${i}.start`]} value={r.start} onChange={(v) => set(i, { start: v })} />
                                    <span className="text-faint">تا</span>
                                    <TimeInput compact label="پایان" invalid={!!errs[`rows.${i}.end`]} value={r.end} onChange={(v) => set(i, { end: v })} />
                                    <button type="button" className="btn-ghost min-h-10 min-w-10 px-1.5 text-bad" aria-label="حذف بازه" onClick={() => form.setData('rows', rows.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
                                </span>
                            ))}
                            <button type="button" className="btn-ghost min-h-10 text-[13px]" onClick={() => form.setData('rows', [...rows, { weekday: wd, start: mine.length ? '16:00' : '09:00', end: mine.length ? '20:00' : '13:00' }])}><Plus size={15} />بازه</button>
                        </div>
                    );
                })}
                {Object.values(errs).length > 0 && <p className="text-[13px] text-bad">{Object.values(errs)[0]}</p>}
            </div>
        </Card>
    );
}

function Resources({ resources, kinds }: { resources: Resource[]; kinds: Record<string, string> }) {
    const [editing, setEditing] = useState<Resource | 'new' | null>(null);
    const form = useForm({ kind: 'chair', name: '', is_active: true });
    const open = (r: Resource | 'new') => {
        form.clearErrors();
        form.setData(r === 'new' ? { kind: 'chair', name: '', is_active: true } : { kind: r.kind, name: r.name, is_active: !!r.is_active });
        setEditing(r);
    };
    const submit = () => {
        const done = { preserveScroll: true, onSuccess: () => setEditing(null) };
        if (editing === 'new') form.post(route('settings.resources.store'), done);
        else if (editing) form.put(route('settings.resources.update', editing.id), done);
    };
    return (
        <Card title="یونیت‌ها و اتاق‌ها" actions={<button type="button" className="btn-secondary min-h-10" onClick={() => open('new')}><Plus size={16} />افزودن</button>}>
            {resources.length ? (
                <ul className="flex flex-wrap gap-2">
                    {resources.map((r) => (
                        <li key={r.id}>
                            <button type="button" className={`flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-[14px] hover:border-brand-500 ${r.is_active ? '' : 'opacity-60'}`} onClick={() => open(r)}>
                                <Badge>{kinds[r.kind] ?? r.kind}</Badge>{r.name}<Pencil size={14} className="text-faint" />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : <p className="text-[13px] text-muted">هنوز یونیتی ثبت نشده.</p>}
            <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'منبع جدید' : 'ویرایش منبع'}>
                <div className="grid gap-4">
                    <Field label="نوع"><ChoiceCards size="sm" columns={4} value={form.data.kind} onChange={(v) => form.setData('kind', v)} options={Object.entries(kinds).map(([value, label]) => ({ value, label }))} /></Field>
                    <Field label="نام" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                    {editing !== 'new' && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فعال" />}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={submit}>ذخیره</button>
                    </div>
                </div>
            </Modal>
        </Card>
    );
}

/** Leave and closures; with `owner` («staff:<id>») the list and the form are for that one person (decisions/0195). */
export function Blocks({ blocks, clinicians, resources, ownerName, owner }: { blocks: Block[]; clinicians: Person[]; resources: Resource[]; ownerName: (b: Block) => string; owner?: string }) {
    const [adding, setAdding] = useState(false);
    const form = useForm({ owner: owner ?? 'clinic', from_day: todayIso(), from: '00:00', to_day: todayIso(), to: '23:59', reason: '' });
    const owners = [{ value: 'clinic', label: 'کل مطب' }, ...clinicians.map((c) => ({ value: `staff:${c.id}`, label: c.name })), ...resources.map((r) => ({ value: `resource:${r.id}`, label: r.name }))];
    const submit = () => {
        form.transform(({ owner, ...rest }) => {
            const [owner_type, id] = owner.split(':');
            return { ...rest, owner_type, owner_id: id ? Number(id) : null };
        });
        form.post(route('settings.blocks.store'), { preserveScroll: true, onSuccess: () => { form.reset(); setAdding(false); } });
    };
    const remove = async (b: Block) => {
        if (await ask('این تعطیلی حذف شود؟ وقت‌های خالی آن دوباره باز می‌شوند.')) router.delete(route('settings.blocks.destroy', b.id), { preserveScroll: true });
    };
    return (
        <Card title={owner ? 'مرخصی‌ها' : 'تعطیلی‌ها و مرخصی‌ها'} actions={<button type="button" className="btn-secondary min-h-10" onClick={() => setAdding(true)}><Plus size={16} />{owner ? 'ثبت مرخصی' : 'ثبت تعطیلی'}</button>}>
            {blocks.length ? (
                <ul className="divide-y divide-line">
                    {blocks.map((b) => (
                        <li key={b.id} className="flex items-center gap-3 py-2.5">
                            <div className="min-w-0 flex-1">
                                <p className="text-[14px] font-medium">{ownerName(b)}{b.reason ? ` · ${b.reason}` : ''}</p>
                                <p className="text-[13px] text-muted">{faDay(b.from_day)} {b.from} تا {b.to_day !== b.from_day ? faDay(b.to_day) : ''} {b.to}</p>
                            </div>
                            <button type="button" className="btn-ghost min-h-10 text-bad" aria-label="حذف" onClick={() => remove(b)}><Trash2 size={16} /></button>
                        </li>
                    ))}
                </ul>
            ) : <p className="text-[13px] text-muted">تعطیلی پیش رویی ثبت نشده.</p>}
            <Modal open={adding} onClose={() => setAdding(false)} title={owner ? 'ثبت مرخصی' : 'ثبت تعطیلی'}>
                <div className="grid gap-4">
                    {!owner && <Field label="برای"><ChoiceCards size="sm" value={form.data.owner} onChange={(v) => form.setData('owner', v)} options={owners} /></Field>}
                    <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                        <Field label="از تاریخ" error={form.errors.from_day}><JalaliDateInput value={form.data.from_day} onChange={(v) => form.setData('from_day', v)} maxYear={1410} /></Field>
                        <Field label="ساعت"><TimeInput label="ساعت شروع" value={form.data.from} onChange={(v) => form.setData('from', v)} /></Field>
                        <Field label="تا تاریخ" error={form.errors.to_day}><JalaliDateInput value={form.data.to_day} onChange={(v) => form.setData('to_day', v)} maxYear={1410} /></Field>
                        <Field label="ساعت" error={(form.errors as Record<string, string>).to}><TimeInput label="ساعت پایان" value={form.data.to} onChange={(v) => form.setData('to', v)} /></Field>
                    </div>
                    <Field label="دلیل (اختیاری)"><input className="input" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>
                    <p className="text-[13px] text-muted">نوبت‌هایی که از قبل در این بازه ثبت شده‌اند خودکار لغو نمی‌شوند؛ پذیرش باید جابه‌جایشان کند.</p>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setAdding(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={submit}>ثبت</button>
                    </div>
                </div>
            </Modal>
        </Card>
    );
}
