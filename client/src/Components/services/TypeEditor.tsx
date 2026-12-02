/**
 * The editor of one appointment type (decisions/0054, 0111, 0209): duration, resource, what must be ready,
 * online booking and its fee, and which treatment owns it. Shared by «نوبت‌های عمومی» in settings and a
 * treatment's «ویزیت‌ها» tab; the server checks every field (domain/clinic/setup.ts `saveType`).
 */
import { useForm } from '@inertiajs/react';
import { ChoiceCards, Field, Modal, NumberInput, Toggle } from '@/Components/ui';
import MoneyInput from '@/Components/MoneyInput';
import { faNum, moneyUnitLabel } from '@/lib/format';
import { Plus, Trash2 } from '@/lib/icons';

/** What a type needs ready (decisions/0054): a role, a resource kind or an item's name, with a quantity. */
export interface Need { kind: 'staff' | 'device' | 'item'; ref: string; qty: number }
/** One appointment type as the server lists it. */
export interface TypeRow { id: number; service_id: number | null; code: string; name: string; duration_min: number; buffer_min: number; needs_clinician: number | boolean; resource_kind: string | null; self_bookable: number | boolean; fee: number; is_heavy: number | boolean; color: string | null; is_active: number | boolean; sort: number; needs: Need[]; needs_lab?: number | boolean }

const blank = { code: '', name: '', duration_min: 20, buffer_min: 0, needs_clinician: true, resource_kind: 'chair' as string | null, self_bookable: false, fee: 0, is_heavy: false, color: '#0f766e', is_active: true, sort: 0, needs: [] as Need[], needs_lab: false, service_id: null as number | null };

/**
 * The editor modal; `owner` is the treatment a new type starts under (null: general). `ofTreatment`: opened from a
 * treatment's page for one of its sessions, where the session's name and length are edited in «جلسه‌ها» (one place,
 * decisions/0301), so they are only shown, and the code and owner are not offered.
 */
export default function TypeEditor({ editing, owner, owners, resourceKinds, roles, onClose, ofTreatment = false }: {
    editing: TypeRow | 'new'; owner: number | null; owners: Array<{ id: number; name: string }>; resourceKinds: Record<string, string>; roles: Record<string, string>; onClose: () => void; ofTreatment?: boolean;
}) {
    const form = useForm(editing === 'new' ? { ...blank, service_id: owner } : {
        code: editing.code, name: editing.name, duration_min: editing.duration_min, buffer_min: editing.buffer_min, needs_clinician: !!editing.needs_clinician, resource_kind: editing.resource_kind,
        self_bookable: !!editing.self_bookable, fee: editing.fee, is_heavy: !!editing.is_heavy, color: editing.color ?? '#0f766e', is_active: !!editing.is_active, sort: editing.sort, needs: editing.needs, needs_lab: !!editing.needs_lab, service_id: editing.service_id,
    });
    const submit = () => {
        // Kept state: the treatment page's unsaved changes survive the save (decisions/0301).
        const done = { preserveScroll: true, preserveState: true, onSuccess: onClose };
        if (editing === 'new') form.post(route('settings.types.store'), done);
        else form.put(route('settings.types.update', editing.id), done);
    };
    return (
        <Modal open onClose={onClose} title={ofTreatment ? `نوبت‌دهی «${form.data.name}»` : editing === 'new' ? 'نوع نوبت جدید' : 'ویرایش نوع نوبت'} wide>
                <div className="grid gap-4 sm:grid-cols-2">
                    {ofTreatment ? (
                        <p className="rounded-xl bg-canvas px-3 py-2 text-[13px] sm:col-span-2">{form.data.name} · {faNum(form.data.duration_min)} دقیقه <span className="text-muted">(نام و مدت جلسه در «جلسه‌ها»)</span></p>
                    ) : (<>
                        <Field label="نام" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                        <Field label="کد" hint={editing === 'new' ? 'اختیاری؛ خالی بماند خودش ساخته می‌شود. بعد از ساخت ثابت می‌ماند.' : 'ثابت'} error={form.errors.code}><input className="input ltr font-mono" disabled={editing !== 'new'} value={form.data.code} onChange={(e) => form.setData('code', e.target.value)} /></Field>
                        <Field label="مدت (دقیقه)" error={form.errors.duration_min}><NumberInput className="input" value={form.data.duration_min} onChange={(e) => form.setData('duration_min', Number(e.target.value || 0))} /></Field>
                    </>)}
                    <Field label="آماده‌سازی بعد از نوبت (دقیقه)" error={form.errors.buffer_min}><NumberInput className="input" value={form.data.buffer_min} onChange={(e) => form.setData('buffer_min', Number(e.target.value || 0))} /></Field>
                    <Field label="منبع لازم" className="sm:col-span-2">
                        <ChoiceCards size="sm" columns={4} allowEmpty value={form.data.resource_kind} onChange={(v) => form.setData('resource_kind', v)} options={Object.entries(resourceKinds).map(([value, label]) => ({ value, label }))} />
                    </Field>
                    <Field label="آماده‌سازی: چه کسی، چه دستگاهی، چه اقلامی" hint="برای فهرست آماده‌سازی فردا. رزرو نوبت فقط درمانگر و «منبع لازم» بالا را نگه می‌دارد." tip className="sm:col-span-2" error={Object.entries(form.errors).find(([k]) => k.startsWith('needs'))?.[1]}>
                        <NeedsEditor needs={form.data.needs} onChange={(n) => form.setData('needs', n)} roles={roles} devices={resourceKinds} />
                    </Field>
                    <Toggle checked={form.data.needs_clinician} onChange={(v) => form.setData('needs_clinician', v)} label="به درمانگر نیاز دارد" />
                    <Toggle checked={form.data.is_heavy} onChange={(v) => form.setData('is_heavy', v)} label="کار سنگین (برای سقف پشت‌سرهم)" />
                    <Toggle checked={form.data.self_bookable} onChange={(v) => form.setData('self_bookable', v)} label="بیمار خودش می‌تواند رزرو کند" />
                    <Toggle checked={form.data.needs_lab} onChange={(v) => form.setData('needs_lab', v)} label="به سفارش لابراتوار وابسته است (تحویل الاینر یا نگهدارنده): تا سفارش به مطب نرسیده، بیمار آنلاین رزرو نمی‌کند" />
                    <Field label={`هزینه رزرو آنلاین (${moneyUnitLabel()})`} error={form.errors.fee} hint="اگر بیمار این نوبت را از صفحهٔ بیمار بگیرد، طبق سیاست «تأیید وابسته به پرداخت» پیش از قطعی شدن می‌پردازد. صفر یعنی بدون پرداخت." tip>
                        <MoneyInput value={form.data.fee} onChange={(v) => form.setData('fee', v)} />
                    </Field>
                    {editing !== 'new' && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فعال" />}
                    <Field label="رنگ"><input type="color" className="h-10 w-20 rounded-xl border border-line" value={form.data.color} onChange={(e) => form.setData('color', e.target.value)} /></Field>
                    {!ofTreatment && (<>
                        <Field label="مال کدام درمان" hint="نوبت درمان در صفحهٔ همان درمان ویرایش می‌شود؛ «عمومی» را هر درمانی می‌تواند به کار ببرد." error={form.errors.service_id}>
                            <select className="input" value={form.data.service_id ?? ''} onChange={(e) => form.setData('service_id', e.target.value ? Number(e.target.value) : null)}>
                                <option value="">عمومی</option>
                                {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                            </select>
                        </Field>
                        <Field label="ترتیب نمایش"><NumberInput className="input w-24" value={form.data.sort} onChange={(e) => form.setData('sort', Number(e.target.value || 0))} /></Field>
                    </>)}
                    <div className="flex justify-end gap-2 sm:col-span-2">
                        <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={submit}>ذخیره</button>
                    </div>
                </div>
            </Modal>
    );
}

/** The list of needs, one row each: kind, what, how many (decisions/0054). */
function NeedsEditor({ needs, onChange, roles, devices }: { needs: Need[]; onChange: (n: Need[]) => void; roles: Record<string, string>; devices: Record<string, string> }) {
    const set = (i: number, patch: Partial<Need>) => onChange(needs.map((n, j) => (j === i ? { ...n, ...patch } : n)));
    const firstOf = (kind: Need['kind']) => (kind === 'staff' ? 'assistant' : kind === 'device' ? Object.keys(devices)[0] : '');
    return (
        <div className="flex flex-col gap-2">
            {needs.map((n, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                    <select className="input w-28" aria-label="نوع نیازمندی" value={n.kind} onChange={(e) => { const kind = e.target.value as Need['kind']; set(i, { kind, ref: firstOf(kind) }); }}>
                        <option value="staff">فرد</option>
                        <option value="device">دستگاه</option>
                        <option value="item">اقلام</option>
                    </select>
                    {n.kind === 'item' ? (
                        <input className="input min-w-0 flex-1" aria-label="نام قلم" placeholder="مثلاً کیت براکت" value={n.ref} onChange={(e) => set(i, { ref: e.target.value })} />
                    ) : (
                        <select className="input min-w-0 flex-1" aria-label={n.kind === 'staff' ? 'نقش' : 'دستگاه'} value={n.ref} onChange={(e) => set(i, { ref: e.target.value })}>
                            {Object.entries(n.kind === 'staff' ? roles : devices).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                        </select>
                    )}
                    <NumberInput className="input w-20" aria-label="تعداد" value={n.qty} onChange={(e) => set(i, { qty: Math.max(1, Number(e.target.value || 1)) })} />
                    <button type="button" className="btn-ghost min-h-10 text-bad" aria-label="حذف نیازمندی" onClick={() => onChange(needs.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                </div>
            ))}
            <button type="button" className="btn-secondary min-h-10 self-start" disabled={needs.length >= 20} onClick={() => onChange([...needs, { kind: 'item', ref: '', qty: 1 }])}><Plus size={16} />افزودن</button>
        </div>
    );
}
