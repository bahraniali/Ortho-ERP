/**
 * «کم شدن خودکار از انبار» (phase 7.4, decisions/0096): what a signed session takes from stock. An action rule
 * («باند براکت» of metal brackets takes one bracket per tooth) is the most precise; a kit of an
 * appointment type (a bonding visit takes one cheek retractor) fills what no action rule took.
 */
import { Link, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, NumberInput, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import { ArrowRight, Pencil, Plus, Trash2 } from '@/lib/icons';
import UsedIn, { type UsedInMap } from '@/Components/services/UsedIn';

type Source = 'action' | 'kit';
interface Cond { field: string; value: string }
interface Rule { id: number; source: Source; action_code: string | null; conditions: Cond[]; appointment_type_id: number | null; item_id: number; qty: number; qty_mode: string; is_active: boolean; item: { name: string; usage_unit: string } }
interface ActionDef { code: string; label: string; fields: Array<{ key: string; label: string; options: Array<{ value: string; label: string }> }> }
interface Props {
    rules: Rule[];
    items: Array<{ id: number; name: string; usage_unit: string }>;
    actions: ActionDef[];
    types: Array<{ id: number; name: string }>;
    sources: Record<Source, string>;
    qty_modes: Record<string, string>;
    /** «استفاده در»: the treatments each rule touches through their types and actions (decisions/0241). */
    used_in: UsedInMap;
}

const blank = { source: 'action' as Source, action_code: '' as string | null, conditions: [] as Cond[], appointment_type_id: null as number | null, item_id: '' as number | '', qty: 1 as number | string, qty_mode: 'fixed', is_active: true };

export default function Rules({ rules, items, actions, types, sources, qty_modes, used_in }: Props) {
    const [editing, setEditing] = useState<Rule | 'new' | null>(null);
    const form = useForm(blank);
    const action = actions.find((a) => a.code === form.data.action_code);
    const open = (r: Rule | 'new') => {
        form.clearErrors();
        form.setData(r === 'new' ? blank : { source: r.source, action_code: r.action_code, conditions: r.conditions, appointment_type_id: r.appointment_type_id, item_id: r.item_id, qty: r.qty, qty_mode: r.qty_mode, is_active: r.is_active });
        setEditing(r);
    };
    const save = () => {
        const done = { preserveScroll: true, onSuccess: () => setEditing(null) };
        if (editing === 'new') form.post(route('inventory.rules.store'), done);
        else if (editing) form.put(route('inventory.rules.update', editing.id), done);
    };
    const setCond = (i: number, patch: Partial<Cond>) => form.setData('conditions', form.data.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)));
    const describe = (r: Rule) => {
        if (r.source === 'kit') return `هر نوبت «${types.find((t) => t.id === r.appointment_type_id)?.name ?? '—'}»`;
        const a = actions.find((x) => x.code === r.action_code);
        const conds = r.conditions.map((c) => {
            const f = a?.fields.find((x) => x.key === c.field);
            return `${f?.label ?? c.field}: ${f?.options.find((o) => o.value === c.value)?.label ?? c.value}`;
        });
        return `«${a?.label ?? r.action_code}»${conds.length ? ` با ${conds.join('، ')}` : ''}`;
    };
    return (
        <AppLayout title="کم شدن خودکار از انبار">
            <PageHeader
                title="کم شدن خودکار از انبار"
                subtitle="با تأیید و بستن جلسه، این اقلام از انبار کم می‌شود. کالایی که قانون یک کار درمانی برداشته، دوباره از کیت نوبت کم نمی‌شود."
                actions={<><Link href={route('inventory.index')} className="btn-ghost"><ArrowRight size={16} />انبار</Link><button type="button" className="btn-primary" disabled={!items.length} onClick={() => open('new')}><Plus size={18} />قانون تازه</button></>}
            />
            {!rules.length ? <EmptyState title="قانونی نیست">{items.length ? 'مثلاً: «باند براکت» با براکت متال، به ازای هر دندان یک براکت.' : 'اول در «انبار» کالاها را تعریف کنید.'}</EmptyState> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {rules.map((r) => (
                            <li key={r.id} className={`flex items-center gap-3 px-4 py-3 text-[13px] ${r.is_active ? '' : 'opacity-60'}`}>
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2 font-medium">{describe(r)}<Badge>{sources[r.source]}</Badge>{!r.is_active && <Badge>غیرفعال</Badge>}</p>
                                    <p className="text-muted">{faNum(r.qty)} {r.item.usage_unit} {r.item.name}{r.qty_mode !== 'fixed' ? ` · ${qty_modes[r.qty_mode]}` : ''}</p>
                                    <UsedIn refs={used_in[String(r.id)]} tab="materials" />
                                </div>
                                <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label="ویرایش قانون" onClick={() => open(r)}><Pencil size={16} /></button>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
            <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'قانون تازه' : 'ویرایش قانون'} wide>
                <div className="grid gap-4">
                    <Field label="وقتی"><ChoiceCards size="sm" columns={2} value={form.data.source} onChange={(v) => form.setData({ ...form.data, source: v, qty_mode: v === 'kit' ? 'fixed' : form.data.qty_mode })} options={Object.entries(sources).map(([value, label]) => ({ value: value as Source, label }))} /></Field>
                    {form.data.source === 'action' ? (
                        <>
                            <Field label="کار درمانی" error={form.errors.action_code}>
                                <select className="input" value={form.data.action_code ?? ''} onChange={(e) => form.setData({ ...form.data, action_code: e.target.value || null, conditions: [] })}>
                                    <option value="">—</option>
                                    {actions.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
                                </select>
                            </Field>
                            {action && action.fields.length > 0 && (
                                <Field label="فقط وقتی (اختیاری)" hint="مثلاً جنس براکت: متال">
                                    <div className="grid gap-2">
                                        {form.data.conditions.map((c, i) => {
                                            const f = action.fields.find((x) => x.key === c.field);
                                            return (
                                                <div key={i} className="flex flex-wrap gap-2">
                                                    <select className="input flex-1" value={c.field} onChange={(e) => setCond(i, { field: e.target.value, value: action.fields.find((x) => x.key === e.target.value)?.options[0]?.value ?? '' })}>
                                                        {action.fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                                                    </select>
                                                    <select className="input flex-1" value={c.value} onChange={(e) => setCond(i, { value: e.target.value })}>
                                                        {(f?.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                                    </select>
                                                    <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label="حذف شرط" onClick={() => form.setData('conditions', form.data.conditions.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                                                </div>
                                            );
                                        })}
                                        {form.data.conditions.length < 3 && <button type="button" className="btn-secondary w-fit" onClick={() => form.setData('conditions', [...form.data.conditions, { field: action.fields[0].key, value: action.fields[0].options[0]?.value ?? '' }])}><Plus size={16} />شرط</button>}
                                    </div>
                                </Field>
                            )}
                        </>
                    ) : (
                        <Field label="نوع نوبت" error={form.errors.appointment_type_id}>
                            <select className="input" value={form.data.appointment_type_id ?? ''} onChange={(e) => form.setData('appointment_type_id', e.target.value ? Number(e.target.value) : null)}>
                                <option value="">—</option>
                                {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                        </Field>
                    )}
                    <Field label="کم شود" error={form.errors.item_id}>
                        <select className="input" value={form.data.item_id} onChange={(e) => form.setData('item_id', e.target.value ? Number(e.target.value) : '')}>
                            <option value="">—</option>
                            {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                        </select>
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label={`مقدار (${items.find((i) => i.id === form.data.item_id)?.usage_unit ?? 'واحد مصرف'})`} error={form.errors.qty}><NumberInput className="input" value={form.data.qty} onChange={(e) => form.setData('qty', e.target.value)} /></Field>
                        {form.data.source === 'action' && (
                            <Field label="حساب مقدار" error={form.errors.qty_mode}>
                                <select className="input" value={form.data.qty_mode} onChange={(e) => form.setData('qty_mode', e.target.value)}>
                                    {Object.entries(qty_modes).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                                </select>
                            </Field>
                        )}
                    </div>
                    {editing !== 'new' && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فعال" />}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button>
                    </div>
                </div>
            </Modal>
        </AppLayout>
    );
}
