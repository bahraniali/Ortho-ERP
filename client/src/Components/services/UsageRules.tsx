/**
 * «کم شدن خودکار از انبار مواد» on a treatment's page (decisions/0241, owner's ask 2026-11-07: the materials a treatment
 * takes from stock are set on the treatment, not hunted for in «انبار»): the kit of each appointment type the
 * treatment books and the rules of each action its sessions record, added, changed and removed here with the
 * same endpoints as «کم شدن خودکار از انبار» (decisions/0096). Each change saves at once («ذخیره فوری»): a rule is the
 * clinic's, not part of the treatment's versioned definition.
 *
 * Rules: a kit on a general type reaches every treatment that books it, and the row says so; without
 * `inventory.manage` the card is read-only. Never: plan or move stock (the server does, at the signature).
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, Field, Modal, NumberInput } from '@/Components/ui';
import { ask } from '@/lib/confirm';
import { faNum } from '@/lib/format';
import { Pencil, Plus, Trash2 } from '@/lib/icons';

interface Cond { field: string; value: string }
/** A rule as the server sends it (domain/inventory/usage.ts `UsageRule`). */
export interface UsageRule { id: number; source: 'action' | 'kit'; action_code: string | null; conditions: Cond[]; appointment_type_id: number | null; item_id: number; qty: number; qty_mode: string; is_active: boolean; item: { name: string; usage_unit: string } }
interface ConditionField { key: string; label: string; options: Array<{ value: string; label: string }> }
/** The treatment's rules grouped by its types and actions (domain/inventory/treatmentRules.ts). */
export interface TreatmentUsageRules {
    kits: Array<{ type: { id: number; code: string; name: string; owned: boolean }; rules: UsageRule[] }>;
    actions: Array<{ code: string; label: string; fields: ConditionField[]; rules: UsageRule[] }>;
}
export interface StockChoice { id: number; name: string; usage_unit: string }

/** What the editor is opened for: a new line of a type or an action, or an existing rule. */
type Editing = { kind: 'kit'; type_id: number; rule: UsageRule | null } | { kind: 'action'; code: string; fields: ConditionField[]; rule: UsageRule | null };

const blank = { item_id: '' as number | '', qty: 1 as number | string, qty_mode: 'fixed', conditions: [] as Cond[], is_active: true };

/** Inputs: the grouped rules, the stock items to pick from, the qty modes' words and whether this person may edit. */
export default function UsageRules({ rules, items, qtyModes, canEdit }: { rules: TreatmentUsageRules; items: StockChoice[]; qtyModes: Record<string, string>; canEdit: boolean }) {
    const [editing, setEditing] = useState<Editing | null>(null);
    const form = useForm(blank);
    const open = (e: Editing) => {
        form.clearErrors();
        form.setData(e.rule ? { item_id: e.rule.item_id, qty: e.rule.qty, qty_mode: e.rule.qty_mode, conditions: e.rule.conditions, is_active: e.rule.is_active } : blank);
        setEditing(e);
    };
    const save = () => {
        if (!editing) return;
        const payload = editing.kind === 'kit'
            ? { source: 'kit', appointment_type_id: editing.type_id, item_id: form.data.item_id, qty: form.data.qty, qty_mode: 'fixed', is_active: form.data.is_active }
            : { source: 'action', action_code: editing.code, conditions: form.data.conditions, item_id: form.data.item_id, qty: form.data.qty, qty_mode: form.data.qty_mode, is_active: form.data.is_active };
        const done = { preserveScroll: true, preserveState: true, onSuccess: () => setEditing(null) };
        form.transform(() => payload);
        if (editing.rule) form.put(route('inventory.rules.update', editing.rule.id), done);
        else form.post(route('inventory.rules.store'), done);
    };
    const remove = async (r: UsageRule) => {
        if (!(await ask(`«${r.item.name}» از این قانون برداشته شود؟ جلسه‌های امضاشده تغییری نمی‌کنند.`, { ok: 'حذف', danger: true }))) return;
        router.delete(route('inventory.rules.destroy', r.id), { preserveScroll: true, preserveState: true });
    };
    const setCond = (i: number, patch: Partial<Cond>) => form.setData('conditions', form.data.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)));
    const line = (r: UsageRule, fields: ConditionField[] = []) => {
        const conds = r.conditions.map((c) => {
            const f = fields.find((x) => x.key === c.field);
            return `${f?.label ?? c.field}: ${f?.options.find((o) => o.value === c.value)?.label ?? c.value}`;
        });
        return `${faNum(r.qty)} ${r.item.usage_unit} ${r.item.name}${r.qty_mode !== 'fixed' ? ` · ${qtyModes[r.qty_mode]}` : ''}${conds.length ? ` · فقط با ${conds.join('، ')}` : ''}`;
    };
    const rows = (list: UsageRule[], onEdit: (r: UsageRule) => Editing, fields?: ConditionField[]) =>
        list.length ? (
            <ul className="divide-y divide-line text-[13px]">
                {list.map((r) => (
                    <li key={r.id} className={`flex items-center gap-2 py-1.5 ${r.is_active ? '' : 'opacity-60'}`}>
                        <span className="min-w-0 flex-1">{line(r, fields)}{!r.is_active && <Badge>غیرفعال</Badge>}</span>
                        {canEdit && (
                            <>
                                <button type="button" className="btn-ghost min-h-9 min-w-9" aria-label="ویرایش" onClick={() => open(onEdit(r))}><Pencil size={15} /></button>
                                <button type="button" className="btn-ghost min-h-9 min-w-9 text-bad" aria-label="حذف" onClick={() => remove(r)}><Trash2 size={15} /></button>
                            </>
                        )}
                    </li>
                ))}
            </ul>
        ) : (
            <p className="py-1.5 text-[13px] text-faint">چیزی کم نمی‌شود.</p>
        );
    const editingFields = editing?.kind === 'action' ? editing.fields : [];
    return (
        <Card title={<span className="flex flex-wrap items-center gap-2">کم شدن خودکار از انبار مواد<Badge>ذخیره فوری</Badge></span>}>
            <p className="mb-3 text-[13px] text-muted">با امضای هر جلسهٔ این درمان، این اقلام از انبار کم می‌شود: کیت هر نوع نوبت، و قانون هر کار درمانی‌ای که الگوهای جلسه ثبت می‌کنند. کالایی که قانون یک کار درمانی برداشته، دوباره از کیت نوبت کم نمی‌شود.</p>
            {!rules.kits.length && !rules.actions.length && <p className="text-[13px] text-muted">این درمان هنوز ویزیت یا فرم جلسه‌ای ندارد؛ اول در زبانهٔ «ویزیت‌ها» ویزیت و فرم جلسه‌اش را بسازید.</p>}
            <div className="grid gap-4">
                {rules.kits.length > 0 && (
                    <section>
                        <h4 className="mb-1 text-[13px] font-medium text-muted">کیت نوبت‌ها</h4>
                        <div className="grid gap-2">
                            {rules.kits.map((k) => (
                                <div key={k.type.id} className="rounded-xl border border-line px-3 py-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-medium">{k.type.name}</span>
                                        {!k.type.owned && <span className="text-[12px] text-muted">نوبت عمومی؛ برای همهٔ درمان‌ها</span>}
                                        {canEdit && <button type="button" className="btn-ghost ms-auto text-[13px]" disabled={!items.length} onClick={() => open({ kind: 'kit', type_id: k.type.id, rule: null })}><Plus size={15} />کالا</button>}
                                    </div>
                                    {rows(k.rules, (r) => ({ kind: 'kit', type_id: k.type.id, rule: r }))}
                                </div>
                            ))}
                        </div>
                    </section>
                )}
                {rules.actions.length > 0 && (
                    <section>
                        <h4 className="mb-1 text-[13px] font-medium text-muted">کارهای درمانی جلسه</h4>
                        <div className="grid gap-2">
                            {rules.actions.map((a) => (
                                <div key={a.code} className="rounded-xl border border-line px-3 py-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-medium">{a.label}</span>
                                        {canEdit && <button type="button" className="btn-ghost ms-auto text-[13px]" disabled={!items.length} onClick={() => open({ kind: 'action', code: a.code, fields: a.fields, rule: null })}><Plus size={15} />کالا</button>}
                                    </div>
                                    {rows(a.rules, (r) => ({ kind: 'action', code: a.code, fields: a.fields, rule: r }), a.fields)}
                                </div>
                            ))}
                        </div>
                    </section>
                )}
            </div>
            {!items.length && canEdit && <p className="mt-3 text-[13px] text-muted">برای تعریف مصرف، اول در «انبار» کالاها را تعریف کنید.</p>}
            <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.rule ? 'ویرایش مصرف' : 'مصرف تازه'}>
                <div className="grid gap-4">
                    <Field label="کم شود" error={form.errors.item_id}>
                        <select className="input" value={form.data.item_id} onChange={(e) => form.setData('item_id', e.target.value ? Number(e.target.value) : '')}>
                            <option value="">—</option>
                            {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                        </select>
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label={`مقدار (${items.find((i) => i.id === form.data.item_id)?.usage_unit ?? 'واحد مصرف'})`} error={form.errors.qty}><NumberInput className="input" value={form.data.qty} onChange={(e) => form.setData('qty', e.target.value)} /></Field>
                        {editing?.kind === 'action' && (
                            <Field label="حساب مقدار" error={form.errors.qty_mode}>
                                <select className="input" value={form.data.qty_mode} onChange={(e) => form.setData('qty_mode', e.target.value)}>
                                    {Object.entries(qtyModes).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                                </select>
                            </Field>
                        )}
                    </div>
                    {editingFields.length > 0 && (
                        <Field label="فقط وقتی (اختیاری)" hint="مثلاً جنس براکت: متال">
                            <div className="grid gap-2">
                                {form.data.conditions.map((c, i) => {
                                    const f = editingFields.find((x) => x.key === c.field);
                                    return (
                                        <div key={i} className="flex flex-wrap gap-2">
                                            <select className="input flex-1" value={c.field} onChange={(e) => setCond(i, { field: e.target.value, value: editingFields.find((x) => x.key === e.target.value)?.options[0]?.value ?? '' })}>
                                                {editingFields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                                            </select>
                                            <select className="input flex-1" value={c.value} onChange={(e) => setCond(i, { value: e.target.value })}>
                                                {(f?.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                            </select>
                                            <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label="حذف شرط" onClick={() => form.setData('conditions', form.data.conditions.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                                        </div>
                                    );
                                })}
                                {form.data.conditions.length < 3 && <button type="button" className="btn-secondary w-fit" onClick={() => form.setData('conditions', [...form.data.conditions, { field: editingFields[0].key, value: editingFields[0].options[0]?.value ?? '' }])}><Plus size={16} />شرط</button>}
                            </div>
                        </Field>
                    )}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button>
                    </div>
                </div>
            </Modal>
        </Card>
    );
}
