/**
 * The lab orders card on a patient's record: each order's step, the documents it carries, and the actions the
 * order's state allows (plans, more documents, sending, refreshing).
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, ChoiceCards, Field, Modal, StatusDot } from '@/Components/ui';
import { faDate, faDateTime } from '@/lib/format';
import { ClipboardText, FileText, Flask, Paperclip, Photo, Plus, RefreshCw, Send } from '@/lib/icons';
import { PatientLabInvoices, PlansModal } from '@/Components/LabWork';
import type { DocumentRow, LabOrderRow } from '@/types';

/** Colour of an order's state: drafts wait on the clinic, submitted ones on the lab, delivered ones are done. */
export const ORDER_TONE: Record<string, 'brand' | 'ok' | 'warn' | 'bad' | 'idle'> = { draft: 'warn', submitted: 'brand', review: 'brand', planning: 'brand', approved: 'brand', production: 'brand', shipped: 'ok', delivered: 'ok', cancelled: 'idle' };
const STEP_LABELS: Record<string, string> = { draft: 'پیش‌نویس در مطب', review: 'بررسی مدارک', planning: 'طرح درمان', printing: 'چاپ مدل‌ها', thermoforming: 'ساخت الاینرها', trimming: 'پرداخت و برش', packing: 'بسته‌بندی', shipping: 'ارسال' };
export const stepLabel = (s: string | null) => (s ? STEP_LABELS[s] ?? s : null);

/** The documents of this patient that have a file: the only ones the lab can receive. */
function DocumentChecklist({ documents, value, onChange, error }: { documents: DocumentRow[]; value: number[]; onChange: (v: number[]) => void; error?: string }) {
    const sendable = documents.filter((d) => d.has_file);
    if (!sendable.length) return <p className="rounded-xl bg-canvas p-3 text-[13px] text-muted">هنوز مدرکی با فایل (عکس، اسکن، رادیوگرافی) در پرونده نیست. اول فایل‌ها را در بخش «مدارک» ثبت کنید.</p>;
    const toggle = (id: number) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
    return (
        <Field label="مدارکی که برای لابراتوار می‌رود" error={error} hint="فایل‌ها همان‌طور که در پرونده هستند فرستاده می‌شوند؛ کد ملی و یادداشت‌های پزشکی هرگز ارسال نمی‌شود.">
            <ul className="grid gap-1.5">
                {sendable.map((d) => (
                    <li key={d.id}>
                        <label className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-[13px] ${value.includes(d.id) ? 'border-brand-300 bg-brand-50' : 'border-line hover:bg-canvas'}`}>
                            <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={value.includes(d.id)} onChange={() => toggle(d.id)} />
                            {d.is_image ? <Photo size={16} className="shrink-0 text-brand-600" /> : <FileText size={16} className="shrink-0 text-brand-600" />}
                            <span className="min-w-0 flex-1 truncate">{d.kind_label}{d.title && <span className="text-muted"> · {d.title}</span>}</span>
                            <span className="shrink-0 text-faint">{faDate(d.created_at)}</span>
                        </label>
                    </li>
                ))}
            </ul>
        </Field>
    );
}

/** A service the lab offers (GET /lab/services); empty when the lab could not be reached. */
export interface LabServiceOption { code: string; name: string; category: string; summary: string | null }
const ALIGNER_ONLY: LabServiceOption[] = [{ code: 'aligner', name: 'الاینر', category: 'aligner', summary: 'ساخت سری الاینر در ORTHO Lab' }];

function NewOrder({ open, onClose, patientId, documents, services }: { open: boolean; onClose: () => void; patientId: number; documents: DocumentRow[]; services: LabServiceOption[] }) {
    const choices = services.length ? services : ALIGNER_ONLY;
    const form = useForm<{ service: string; notes: string; document_ids: number[] }>({ service: choices[0].code, notes: '', document_ids: documents.filter((d) => d.has_file).map((d) => d.id) });
    const errors = form.errors as Record<string, string>;
    return (
        <Modal open={open} onClose={onClose} title="سفارش جدید لابراتوار">
            <div className="grid gap-4">
                <Field label="خدمت" error={errors.service}>
                    <ChoiceCards size="sm" columns={2} value={form.data.service} onChange={(v) => form.setData('service', v)} options={choices.map((c) => ({ value: c.code, label: c.name, hint: c.summary ?? undefined }))} />
                </Field>
                <Field label="توضیح برای لابراتوار (اختیاری)" error={errors.notes}>
                    <textarea className="input min-h-20" value={form.data.notes} onChange={(e) => form.setData('notes', e.target.value)} placeholder="مثلاً: فک بالا فقط، IPR مجاز…" />
                </Field>
                <DocumentChecklist documents={documents} value={form.data.document_ids} onChange={(v) => form.setData('document_ids', v)} error={errors.document_ids ?? errors.patient ?? errors._} />
                <div className="flex justify-end gap-2 border-t border-line pt-4">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('lab.orders.store', patientId), { preserveScroll: true, onSuccess: () => { form.reset(); onClose(); } })}><Flask size={16} />ثبت سفارش</button>
                </div>
            </div>
        </Modal>
    );
}

function AddDocuments({ order, onClose, documents }: { order: LabOrderRow; onClose: () => void; documents: DocumentRow[] }) {
    const form = useForm<{ document_ids: number[] }>({ document_ids: [] });
    const errors = form.errors as Record<string, string>;
    return (
        <Modal open onClose={onClose} title={`افزودن مدارک به سفارش ${order.code ?? ''}`}>
            <div className="grid gap-4">
                {order.missing_labels.length > 0 && <p className="text-[13px] text-warn">لابراتوار هنوز منتظر: {order.missing_labels.join('، ')}</p>}
                <DocumentChecklist documents={documents} value={form.data.document_ids} onChange={(v) => form.setData('document_ids', v)} error={errors.document_ids ?? errors._} />
                <div className="flex justify-end gap-2 border-t border-line pt-4">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.document_ids.length} onClick={() => form.post(route('lab.orders.documents', order.id), { preserveScroll: true, onSuccess: onClose })}><Paperclip size={16} />ارسال مدارک</button>
                </div>
            </div>
        </Modal>
    );
}

/** One order's state line: code, status, production step, what the lab still misses. */
export function OrderSummary({ o, withPatient }: { o: LabOrderRow & { patient?: { id: number; name: string } }; withPatient?: boolean }) {
    return (
        <div className="min-w-0 flex-1 text-[13px]">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {o.code && <span className="ltr font-mono font-medium">{o.code}</span>}
                {withPatient && o.patient && <Link href={route('patients.show', o.patient.id)} className="font-medium hover:text-brand-700">{o.patient.name}</Link>}
                <StatusDot tone={ORDER_TONE[o.status] ?? 'idle'}>{o.status_label}</StatusDot>
                {stepLabel(o.step) && o.step !== 'draft' && <Badge tone="gray">{stepLabel(o.step)}</Badge>}
            </p>
            <p className="mt-0.5 text-[12px] text-muted">
                {o.missing_labels.length > 0 ? <span className="text-warn">در انتظار: {o.missing_labels.join('، ')}</span> : o.status === 'draft' ? 'مدارک کامل است؛ سفارش را ارسال کنید.' : `به‌روزرسانی ${faDateTime(o.synced_at ?? o.updated_at)}`}
            </p>
        </div>
    );
}

export function OrderActions({ o, canOrder, onAddDocuments }: { o: LabOrderRow; canOrder: boolean; onAddDocuments?: () => void }) {
    const [plans, setPlans] = useState(false);
    if (!canOrder) return null;
    const post = (name: string) => router.post(route(name, o.id), {}, { preserveScroll: true });
    return (
        <div className="flex shrink-0 flex-wrap gap-1">
            {o.status !== 'draft' && o.status !== 'cancelled' && <button type="button" className={`${o.status === 'planning' ? 'btn-primary' : 'btn-ghost'} min-h-9 text-[13px]`} onClick={() => setPlans(true)}><ClipboardText size={15} />طرح درمان</button>}
            {plans && <PlansModal orderId={o.id} code={o.code} onClose={() => setPlans(false)} />}
            {o.status === 'draft' && onAddDocuments && <button type="button" className="btn-ghost min-h-9 text-[13px]" onClick={onAddDocuments}><Paperclip size={15} />افزودن مدارک</button>}
            {o.status === 'draft' && <button type="button" className="btn-primary min-h-9 text-[13px]" disabled={!o.can_submit} title={o.can_submit ? undefined : 'تا تکمیل مدارک، ارسال ممکن نیست'} onClick={() => post('lab.orders.submit')}><Send size={15} />ارسال سفارش</button>}
            <button type="button" className="btn-ghost min-h-9 text-[13px]" aria-label="به‌روزرسانی وضعیت" title="به‌روزرسانی وضعیت از لابراتوار" onClick={() => post('lab.orders.refresh')}><RefreshCw size={15} /><span className="hidden sm:inline">به‌روزرسانی</span></button>
        </div>
    );
}

/** The «سفارش لابراتوار» card on the patient record. */
export default function LabOrdersCard({ patientId, orders, documents, canOrder, services = [] }: { patientId: number; orders: LabOrderRow[]; documents: DocumentRow[]; canOrder: boolean; services?: LabServiceOption[] }) {
    const [creating, setCreating] = useState(false);
    const [adding, setAdding] = useState<LabOrderRow | null>(null);
    const openOrder = orders.some((o) => !['delivered', 'cancelled'].includes(o.status));
    return (
        <Card title={<span className="flex items-center gap-2"><Flask size={16} />سفارش لابراتوار</span>} padded={false}
            actions={canOrder && !openOrder && <button type="button" className="btn-ghost text-[13px]" onClick={() => setCreating(true)}><Plus size={16} />سفارش جدید</button>}>
            {orders.length ? (
                <ul className="divide-y divide-line">
                    {orders.map((o) => (
                        <li key={o.id} className="grid gap-2 px-4 py-3">
                            <div className="flex items-start gap-2">
                                <OrderSummary o={o} />
                            </div>
                            {o.notes && <p className="text-[12px] text-faint">{o.notes}</p>}
                            <OrderActions o={o} canOrder={canOrder} onAddDocuments={() => setAdding(o)} />
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="px-5 py-6 text-center text-muted">سفارشی به لابراتوار داده نشده است.{canOrder && ' با «سفارش جدید»، پرونده و مدارک بیمار یک‌جا به ORTHO Lab می‌رود.'}</p>
            )}
            {canOrder && orders.some((o) => o.status !== 'draft') && <PatientLabInvoices patientId={patientId} canPay={canOrder} />}
            <NewOrder open={creating} onClose={() => setCreating(false)} patientId={patientId} documents={documents} services={services} />
            {adding && <AddDocuments order={adding} onClose={() => setAdding(null)} documents={documents} />}
        </Card>
    );
}
