/**
 * «انبار» (phase 7.1, decisions/0093): the clinic's items, their barcodes, units and places, and their
 * «نوع ماده» (decisions/0215): brands of one material grouped under one kind.
 * The search box takes a name or a scan: a barcode scanner types the code and Enter, so the item is
 * found without a special screen. Only `inventory.manage` sees the edit buttons; the server refuses
 * anyone else anyway.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState, type FormEvent } from 'react';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, NumberInput, PageHeader, Toggle } from '@/Components/ui';
import UsedIn, { type UsedInMap } from '@/Components/services/UsedIn';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort } from '@/lib/format';
import { Barcode, Pencil, Plus, Search, Trash2 } from '@/lib/icons';

type BarcodeUnit = 'usage' | 'purchase';
interface Item {
    id: number;
    name: string;
    /** The «نوع ماده» it is a brand of (decisions/0215). */
    kind: { id: number; name: string };
    category: string;
    usage_unit: string;
    purchase_unit: string;
    per_purchase: number;
    measure: 'count' | 'estimate';
    location: { id: number; name: string } | null;
    note: string | null;
    is_active: boolean;
    barcodes: Array<{ code: string; unit: BarcodeUnit }>;
    /** From the stock ledger (decisions/0095): on hand in usage units and the first lot near its expiry. */
    stock: { on_hand: number; reserved: number; projected: number; expiring: { on: string; qty: number } | null };
    /** Its kind is critical: a booking that would leave the kind short is stopped (decisions/0098, 0217). */
    is_critical: boolean;
    /** Below this projected stock it goes on the shopping list (decisions/0099). */
    reorder_level: number | null;
    supplier: { id: number; name: string } | null;
}
interface Place { id: number; name: string; is_active: boolean }
interface Kind { id: number; name: string; usage_unit: string; is_critical: boolean; default_item_id: number | null; items: Array<{ id: number; name: string; is_active: boolean }> }
interface Props {
    items: Item[];
    locations: Place[];
    kinds: Kind[];
    /** Each doctor's own brand of a kind, as {kind: {staff: item}} (decisions/0216). */
    doctor_defaults: Record<number, Record<number, number>>;
    /** Per kind, the treatments and categories with a default brand of it («استفاده در», decisions/0211). */
    kind_used_in: UsedInMap;
    doctors: Array<{ id: number; name: string }>;
    suppliers: Array<{ id: number; name: string }>;
    categories: Record<string, string>;
    barcode_units: Record<BarcodeUnit, string>;
    units: string[];
    measures: Record<string, string>;
    q: string;
    inactive: boolean;
    can_manage: boolean;
}

const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 3 });
/** The item form's kind: '' = by its name (new) or unchanged (edit), 0 = a kind of its own, else that kind. */
const blank = { kind_id: '' as number | '', name: '', category: 'other', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 1 as number | string, measure: 'count' as 'count' | 'estimate', reorder_level: '' as number | string, supplier_id: null as number | null, location_id: null as number | null, note: '', barcodes: [] as Array<{ code: string; unit: BarcodeUnit }>, is_active: true };

export default function InventoryIndex({ items, locations, kinds, doctor_defaults, kind_used_in, doctors, suppliers, categories, barcode_units, units, measures, q, inactive, can_manage }: Props) {
    const [search, setSearch] = useState(q);
    const [editing, setEditing] = useState<Item | 'new' | null>(null);
    const [placesOpen, setPlacesOpen] = useState(false);
    const [using, setUsing] = useState(false);
    const [kindsOpen, setKindsOpen] = useState(false);
    const form = useForm(blank);
    const find = (e?: FormEvent, showInactive = inactive) => {
        e?.preventDefault();
        router.get(route('inventory.index'), { ...(search ? { q: search } : {}), ...(showInactive ? { inactive: 1 } : {}) }, { preserveState: true, preserveScroll: true });
    };
    const open = (it: Item | 'new') => {
        form.clearErrors();
        form.setData(it === 'new' ? blank : { kind_id: '', name: it.name, category: it.category, usage_unit: it.usage_unit, purchase_unit: it.purchase_unit, per_purchase: it.per_purchase, measure: it.measure, reorder_level: it.reorder_level ?? '', supplier_id: it.supplier?.id ?? null, location_id: it.location?.id ?? null, note: it.note ?? '', barcodes: it.barcodes, is_active: it.is_active });
        setEditing(it);
    };
    const submit = () => {
        const done = { preserveScroll: true, onSuccess: () => setEditing(null) };
        form.transform(({ kind_id, ...d }) => ({ ...d, ...(kind_id === '' ? {} : { kind_id }), reorder_level: d.reorder_level === '' ? null : d.reorder_level }));
        if (editing === 'new') form.post(route('inventory.items.store'), done);
        else if (editing) form.put(route('inventory.items.update', editing.id), done);
    };
    const setCode = (i: number, patch: Partial<{ code: string; unit: BarcodeUnit }>) => form.setData('barcodes', form.data.barcodes.map((b, j) => (j === i ? { ...b, ...patch } : b)));
    const activePlaces = locations.filter((l) => l.is_active);
    return (
        <AppLayout title="انبار">
            <PageHeader
                title="انبار"
                subtitle="کالاهایی که مطب می‌خرد و مصرف می‌کند. موجودی همیشه به واحد مصرف شمرده می‌شود."
                actions={(
                    <>
                        <button type="button" className="btn-secondary" disabled={!items.length} onClick={() => setUsing(true)}>ثبت مصرف</button>
                        {can_manage && <>
                        <Link href={route('inventory.shopping')} className="btn-secondary">فهرست خرید</Link>
                        <Link href={route('inventory.purchases')} className="btn-secondary">خریدها</Link>
                        <Link href={route('inventory.rules')} className="btn-secondary">کم شدن خودکار از انبار</Link>
                        <Link href={route('inventory.counts')} className="btn-secondary">انبارگردانی</Link>
                        <button type="button" className="btn-secondary" onClick={() => setPlacesOpen(true)}>محل‌های نگهداری</button>
                        <button type="button" className="btn-secondary" disabled={!kinds.length} onClick={() => setKindsOpen(true)}>نوع‌های ماده</button>
                        <button type="button" className="btn-primary" onClick={() => open('new')}><Plus size={18} />کالای تازه</button>
                        </>}
                    </>
                )}
            />
            <form onSubmit={find} className="mb-4 flex flex-wrap items-center gap-2">
                <div className="relative min-w-60 flex-1">
                    <Search size={16} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-faint" />
                    <input className="input pr-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="نام کالا یا اسکن بارکد" aria-label="جست‌وجوی کالا" />
                </div>
                <button type="submit" className="btn-secondary">جست‌وجو</button>
                <Toggle checked={inactive} onChange={(v) => find(undefined, v)} label="غیرفعال‌ها هم" />
            </form>
            {!items.length ? (
                <EmptyState title={q ? 'کالایی پیدا نشد' : 'هنوز کالایی ثبت نشده'}>{can_manage ? 'با «کالای تازه» اولین کالا را اضافه کنید.' : 'مدیر مطب کالاها را تعریف می‌کند.'}</EmptyState>
            ) : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {items.map((it) => (
                            <li key={it.id} className={`flex items-center gap-3 px-4 py-3 sm:px-5 ${it.is_active ? '' : 'opacity-60'}`}>
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2 font-medium">
                                        <Link href={route('inventory.items.show', it.id)} className="hover:text-brand-700">{it.name}</Link>
                                        <Badge>{categories[it.category]}</Badge>
                                        {it.kind.name !== it.name && <Badge tone="brand">{it.kind.name}</Badge>}
                                        {!it.is_active && <Badge>غیرفعال</Badge>}
                                        {it.is_critical && <Badge tone="brand">حیاتی</Badge>}
                                        {it.stock.expiring && <Badge tone="warn">انقضا {faDayShort(it.stock.expiring.on)}</Badge>}
                                    </p>
                                    <p className="text-[13px] text-muted">
                                        هر {it.purchase_unit} = {fa(it.per_purchase)} {it.usage_unit}
                                        {it.location ? ` · ${it.location.name}` : ''}
                                        {it.barcodes.length > 0 && <span className="mr-2 inline-flex items-center gap-1"><Barcode size={14} />{fa(it.barcodes.length)} بارکد</span>}
                                    </p>
                                </div>
                                <span className="text-end text-[13px]">
                                    <span className={`block font-medium ${it.stock.on_hand < 0 ? 'text-bad' : ''}`}>{it.measure === 'estimate' ? '≈ ' : ''}{fa(it.stock.on_hand)} {it.usage_unit}</span>
                                    {it.stock.reserved > 0 && <span className={`block ${it.stock.projected < 0 ? 'text-bad' : 'text-muted'}`} title="موجودی منهای کیت نوبت‌های رزروشده">پس از نوبت‌ها {fa(it.stock.projected)}</span>}
                                </span>
                                {can_manage && <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label={`ویرایش ${it.name}`} onClick={() => open(it)}><Pencil size={16} /></button>}
                            </li>
                        ))}
                    </ul>
                </Card>
            )}

            <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'کالای تازه' : 'ویرایش کالا'} wide>
                <div className="grid gap-4">
                    <Field label="نام کالا" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                    <Field label="نوع ماده" hint="برندها و مدل‌های یک ماده، مثل کامپوزیت‌های مختلف، یک نوع‌اند؛ درمان نوع را مصرف می‌کند و برند از پیش‌فرض‌ها می‌آید." error={(form.errors as Record<string, string>).kind_id}>
                        <select className="input" value={form.data.kind_id} onChange={(e) => form.setData('kind_id', e.target.value === '' ? '' : Number(e.target.value))}>
                            <option value="">{editing === 'new' ? 'نوع تازه به نام همین کالا' : `همان «${editing?.kind.name ?? ''}»`}</option>
                            {editing !== 'new' && <option value={0}>نوع جدا برای همین کالا</option>}
                            {kinds.filter((k) => !(editing && editing !== 'new' && k.id === editing.kind.id)).map((k) => <option key={k.id} value={k.id}>{k.name} ({k.usage_unit})</option>)}
                        </select>
                    </Field>
                    <Field label="دسته" error={form.errors.category}>
                        <select className="input" value={form.data.category} onChange={(e) => form.setData('category', e.target.value)}>
                            {Object.entries(categories).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                        </select>
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-3">
                        <Field label="واحد مصرف" hint="موجودی با این واحد شمرده می‌شود" error={form.errors.usage_unit}><input className="input" list="stock-units" value={form.data.usage_unit} onChange={(e) => form.setData('usage_unit', e.target.value)} /></Field>
                        <Field label="واحد خرید" error={form.errors.purchase_unit}><input className="input" list="stock-units" value={form.data.purchase_unit} onChange={(e) => form.setData('purchase_unit', e.target.value)} /></Field>
                        <Field label={`هر ${form.data.purchase_unit || 'بسته'} چند ${form.data.usage_unit || 'عدد'}؟`} error={form.errors.per_purchase}><NumberInput className="input" value={form.data.per_purchase} onChange={(e) => form.setData('per_purchase', e.target.value)} /></Field>
                    </div>
                    <Field label="مصرف" hint="مواد تخمینی (کامپوزیت، اسید) با برآورد قوانین کم می‌شوند و هر انبارگردانی ضریب برآورد را پیشنهاد می‌دهد." error={form.errors.measure}>
                        <ChoiceCards size="sm" columns={2} value={form.data.measure} onChange={(v) => form.setData('measure', v)} options={Object.entries(measures).map(([value, label]) => ({ value: value as 'count' | 'estimate', label }))} />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label={`نقطهٔ سفارش (${form.data.usage_unit || 'واحد مصرف'})`} hint="خالی: فقط وقتی نوبت‌ها موجودی را منفی کنند به فهرست خرید می‌رود" error={form.errors.reorder_level}><NumberInput className="input" value={form.data.reorder_level} onChange={(e) => form.setData('reorder_level', e.target.value)} /></Field>
                        <Field label="تأمین‌کنندهٔ معمول" error={form.errors.supplier_id}>
                            <select className="input" value={form.data.supplier_id ?? ''} onChange={(e) => form.setData('supplier_id', e.target.value ? Number(e.target.value) : null)}>
                                <option value="">—</option>
                                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                            </select>
                        </Field>
                    </div>
                    <datalist id="stock-units">{units.map((u) => <option key={u} value={u} />)}</datalist>
                    <Field label="محل نگهداری" error={form.errors.location_id}>
                        <select className="input" value={form.data.location_id ?? ''} onChange={(e) => form.setData('location_id', e.target.value ? Number(e.target.value) : null)}>
                            <option value="">بدون محل ثابت</option>
                            {activePlaces.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </select>
                    </Field>
                    <Field label="بارکدها" hint="بارکدخوان را روی خانه بزنید؛ برای هر بارکد بگویید روی بسته است یا روی هر واحد." error={form.errors.barcodes}>
                        <div className="grid gap-2">
                            {form.data.barcodes.map((b, i) => (
                                <div key={i} className="flex flex-wrap items-center gap-2">
                                    <input className="input ltr min-w-40 flex-1 font-mono" value={b.code} onChange={(e) => setCode(i, { code: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} aria-label="بارکد" />
                                    <ChoiceCards size="sm" columns={2} value={b.unit} onChange={(v) => setCode(i, { unit: v })} options={Object.entries(barcode_units).map(([value, label]) => ({ value: value as BarcodeUnit, label }))} />
                                    <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label="حذف بارکد" onClick={() => form.setData('barcodes', form.data.barcodes.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                                </div>
                            ))}
                            <button type="button" className="btn-secondary w-fit" onClick={() => form.setData('barcodes', [...form.data.barcodes, { code: '', unit: 'purchase' }])}><Plus size={16} />بارکد</button>
                        </div>
                    </Field>
                    <Field label="یادداشت (اختیاری)" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                    {editing !== 'new' && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فعال" />}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={submit}>ذخیره</button>
                    </div>
                </div>
            </Modal>

            <Places open={placesOpen} onClose={() => setPlacesOpen(false)} places={locations} />
            {kindsOpen && <Kinds kinds={kinds} doctorDefaults={doctor_defaults} usedIn={kind_used_in} doctors={doctors} onClose={() => setKindsOpen(false)} />}
            <UseByHand open={using} onClose={() => setUsing(false)} items={items} places={activePlaces} />
        </AppLayout>
    );
}

/** The clinic's places: add, rename, switch off (the last active one stays). */
function Places({ open, onClose, places }: { open: boolean; onClose: () => void; places: Place[] }) {
    const add = useForm({ name: '' });
    const [renaming, setRenaming] = useState<Record<number, string>>({});
    const save = (p: Place, patch: Partial<Place>) => router.put(route('inventory.locations.update', p.id), { name: renaming[p.id] ?? p.name, is_active: p.is_active, ...patch }, { preserveScroll: true, onSuccess: () => setRenaming(({ [p.id]: _done, ...rest }) => rest) });
    return (
        <Modal open={open} onClose={onClose} title="محل‌های نگهداری">
            <div className="grid gap-3">
                {places.map((p) => (
                    <div key={p.id} className={`flex flex-wrap items-center gap-2 ${p.is_active ? '' : 'opacity-60'}`}>
                        <input className="input min-w-40 flex-1" value={renaming[p.id] ?? p.name} onChange={(e) => setRenaming((r) => ({ ...r, [p.id]: e.target.value }))} aria-label="نام محل" />
                        {renaming[p.id] !== undefined && renaming[p.id] !== p.name && <button type="button" className="btn-secondary" onClick={() => save(p, {})}>ذخیره</button>}
                        <Toggle checked={p.is_active} onChange={(v) => save(p, { is_active: v })} label="فعال" />
                    </div>
                ))}
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add.post(route('inventory.locations.store'), { preserveScroll: true, onSuccess: () => add.reset() }); }}>
                    <Field error={add.errors.name} className="flex-1"><input className="input" value={add.data.name} onChange={(e) => add.setData('name', e.target.value)} placeholder="مثلاً کشوی یونیت ۲" /></Field>
                    <button type="submit" className="btn-primary h-fit" disabled={add.processing}><Plus size={16} />افزودن</button>
                </form>
            </div>
        </Modal>
    );
}

/**
 * «نوع‌های ماده» (decisions/0215): each kind's name and the clinic's default brand, and «ترکیب در یک نوع»
 * of kinds counted in the same unit. Merging moves items only; each brand keeps its stock and costs.
 */
function Kinds({ kinds, doctorDefaults, usedIn, doctors, onClose }: { kinds: Kind[]; doctorDefaults: Props['doctor_defaults']; usedIn: UsedInMap; doctors: Props['doctors']; onClose: () => void }) {
    const [open, setOpen] = useState<number | null>(null);
    const kind = kinds.find((k) => k.id === open);
    return (
        <Modal open onClose={onClose} title="نوع‌های ماده" wide>
            {kind ? <KindForm kind={kind} others={kinds.filter((k) => k.id !== kind.id && k.usage_unit === kind.usage_unit)} doctors={doctors} mine={doctorDefaults[kind.id] ?? {}} onDone={() => setOpen(null)} /> : (
                <ul className="divide-y divide-line text-[13px]">
                    {kinds.map((k) => (
                        <li key={k.id} className="flex items-center gap-2 py-2.5">
                            <span className="min-w-0 flex-1">
                                <span className="font-medium">{k.name}</span>{k.is_critical && <Badge tone="brand">حیاتی</Badge>}
                                <span className="block text-muted">{k.items.map((i) => i.name).join('، ')} · {k.usage_unit}{k.default_item_id ? ` · پیش‌فرض ${k.items.find((i) => i.id === k.default_item_id)?.name ?? ''}` : ''}</span>
                                <UsedIn refs={usedIn[k.id]} tab="materials" empty="برند مخصوص هیچ درمان یا دسته‌ای ندارد" />
                            </span>
                            <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label={`ویرایش ${k.name}`} onClick={() => setOpen(k.id)}><Pencil size={16} /></button>
                        </li>
                    ))}
                </ul>
            )}
        </Modal>
    );
}

/** One kind: its name, default brand, and the kinds of the same unit to merge into it. */
function KindForm({ kind, others, doctors, mine, onDone }: { kind: Kind; others: Kind[]; doctors: Props['doctors']; mine: Record<number, number>; onDone: () => void }) {
    const brands = kind.items.filter((i) => i.is_active);
    const form = useForm({ name: kind.name, default_item_id: kind.default_item_id, is_critical: kind.is_critical });
    const merge = useForm({ name: kind.name, kind_ids: [] as number[] });
    const errors = merge.errors as Record<string, string>;
    return (
        <div className="grid gap-5">
            <div className="grid gap-3">
                <Field label="نام نوع" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                <Field label="برند پیش‌فرض مطب" hint="وقتی پزشک یا درمان پیش‌فرض دیگری ندارد. خالی: هر برندی که موجود است، اول آنکه زودتر منقضی می‌شود." error={form.errors.default_item_id}>
                    <select className="input" value={form.data.default_item_id ?? ''} onChange={(e) => form.setData('default_item_id', e.target.value ? Number(e.target.value) : null)}>
                        <option value="">زودتر منقضی‌شونده از موجودی</option>
                        {kind.items.filter((i) => i.is_active).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                </Field>
                <Toggle checked={form.data.is_critical} onChange={(v) => form.setData('is_critical', v)} label="حیاتی: اگر هیچ برندی از این نوع برای نوبت نماند، نوبت ثبت نشود" />
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onDone}>بازگشت</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.put(route('inventory.kinds.update', kind.id), { preserveScroll: true, preserveState: true, onSuccess: onDone })}>ذخیره</button>
                </div>
            </div>
            {brands.length > 1 && doctors.length > 0 && (
                <div className="grid gap-3 border-t border-line pt-4">
                    <p className="font-medium">برند هر پزشک</p>
                    <p className="text-[13px] text-muted">برای همهٔ درمان‌های آن پزشک، مگر درمانی که برای او برند دیگری دارد (در صفحهٔ درمان، تب «مواد»). ذخیرهٔ هر انتخاب فوری است.</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                        {doctors.map((d) => (
                            <Field key={d.id} label={d.name}>
                                <select className="input" value={mine[d.id] ?? ''} onChange={(e) => router.put(route('material_defaults.save'), { kind_id: kind.id, staff_id: d.id, item_id: e.target.value ? Number(e.target.value) : null }, { preserveScroll: true, preserveState: true })}>
                                    <option value="">مثل درمان یا مطب</option>
                                    {brands.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                                </select>
                            </Field>
                        ))}
                    </div>
                </div>
            )}
            {others.length > 0 && (
                <div className="grid gap-3 border-t border-line pt-4">
                    <p className="font-medium">ترکیب در «{kind.name}»</p>
                    <Field label={`نوع‌های هم‌واحد (${kind.usage_unit})`} hint="کالاهای این نوع‌ها برندهای همین نوع می‌شوند؛ موجودی و میانگین قیمت هر کالا دست نمی‌خورد." error={errors.kind_ids}>
                        <ChoiceCards size="sm" multiple columns={2} value={merge.data.kind_ids} onChange={(v) => merge.setData('kind_ids', v)} options={others.map((k) => ({ value: k.id, label: k.name }))} />
                    </Field>
                    <Field label="نام نوع پس از ترکیب" error={errors.name}><input className="input" value={merge.data.name} onChange={(e) => merge.setData('name', e.target.value)} /></Field>
                    <div className="flex justify-end">
                        <button type="button" className="btn-primary" disabled={merge.processing || !merge.data.kind_ids.length} onClick={() => merge.post(route('inventory.kinds.merge', kind.id), { preserveScroll: true, preserveState: true, onSuccess: onDone })}>ترکیب</button>
                    </div>
                </div>
            )}
        </div>
    );
}

/** «ثبت مصرف»: stock taken by hand outside any session, with what it was for (decisions/0096). */
function UseByHand({ open, onClose, items, places }: { open: boolean; onClose: () => void; items: Item[]; places: Place[] }) {
    const form = useForm({ item_id: '' as number | '', location_id: places[0]?.id ?? 0, qty: 1 as number | string, note: '' });
    const item = items.find((i) => i.id === form.data.item_id);
    const pickItem = (id: number | '') => form.setData({ ...form.data, item_id: id, location_id: items.find((i) => i.id === id)?.location?.id ?? form.data.location_id });
    return (
        <Modal open={open} onClose={onClose} title="ثبت مصرف">
            <div className="grid gap-4">
                <Field label="کالا" error={form.errors.item_id}>
                    <select className="input" value={form.data.item_id} onChange={(e) => pickItem(e.target.value ? Number(e.target.value) : '')}>
                        <option value="">—</option>
                        {items.filter((i) => i.is_active).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={item ? `مقدار (${item.usage_unit})` : 'مقدار'} error={form.errors.qty}><NumberInput className="input" value={form.data.qty} onChange={(e) => form.setData('qty', e.target.value)} /></Field>
                    <Field label="از" error={form.errors.location_id}>
                        <select className="input" value={form.data.location_id} onChange={(e) => form.setData('location_id', Number(e.target.value))}>
                            {places.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </select>
                    </Field>
                </div>
                <Field label="برای چه" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} placeholder="مثلاً ضدعفونی هفتگی" /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.item_id} onClick={() => form.post(route('inventory.use'), { preserveScroll: true, onSuccess: () => { form.reset(); onClose(); } })}>ثبت</button>
                </div>
            </div>
        </Modal>
    );
}
