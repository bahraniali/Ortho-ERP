/**
 * «مدارک بی‌پرونده»: files without a patient (a scanner's pages, a ZIP, photos from a phone), uploaded in a batch
 * and filed to a patient and a kind (decisions/0069).
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';
import { PatientPicker } from '@/Components/PatientPicker';
import type { KindGroup } from '@/Components/PatientDocuments';
import { Badge, Card, EmptyState, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faNum } from '@/lib/format';
import { postJson, uploadFile } from '@/lib/http';
import { readQr } from '@/lib/readQr';
import { uploadError } from '@/Components/DocumentUpload';
import KindSelect from '@/Components/KindSelect';
import { fileUrl, suggestionSource, type InboxFile } from '@/lib/inbox';
import { Check, FilePdf, ListCheck, Loader2, QrCode, Scan, Undo, X } from '@/lib/icons';

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,application/zip,.zip';
const newBatch = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
const isImage = (f: InboxFile) => f.mime.startsWith('image/');

/**
 * «مدارک بی‌پرونده» (phase 3.6, decisions/0069): files without a patient (a scanner's pages, a ZIP,
 * several files) wait here until a person files each one or sets it aside. A cover sheet's QR, read
 * in this browser, suggests the patient for the pages after it; nothing is filed on a suggestion
 * alone, and nothing is deleted.
 */
export default function Inbox({ status, statuses, files, document_kinds, qr_prefix }: { status: InboxFile['status']; statuses: Record<string, string>; files: InboxFile[]; document_kinds: KindGroup[]; qr_prefix: string }) {
    const scanned = useRef(new Set<number>());
    const [scanning, setScanning] = useState<number | null>(null);
    const pending = files.filter((f) => f.status === 'pending');
    const suggested = pending.filter((f) => !f.cover && f.suggestion);
    const read = suggested.filter((f) => f.suggestion!.by === 'ocr').length;
    const needKind = suggested.filter((f) => !f.suggestion!.kind && !f.guessed).length;
    const [kindForAll, setKindForAll] = useState('');

    // Read the QR of every waiting picture once: a cover sheet found marks itself and the pages after it.
    // Pictures that already carry a sheet's suggestion are read too: one of them may be the next sheet.
    useEffect(() => {
        if (status !== 'pending') return;
        let stop = false;
        (async () => {
            for (const f of files.filter((x) => isImage(x) && !x.cover && !scanned.current.has(x.id))) {
                if (stop) return;
                scanned.current.add(f.id);
                setScanning(f.id);
                const text = await readQr(fileUrl(f), qr_prefix);
                if (text && !stop) {
                    await postJson(route('documents.inbox.code', f.id), { code: text, cover: true }).catch(() => undefined);
                    router.reload({ only: ['files'] });
                    return;
                }
            }
            setScanning(null);
        })();
        return () => {
            stop = true;
        };
    }, [files, status, qr_prefix]);

    return (
        <AppLayout title="مدارک بی‌پرونده">
            <PageHeader title="مدارک بی‌پرونده" subtitle="فایل‌هایی که هنوز به پرونده‌ای نرفته‌اند: اسکن‌ها، فایل ZIP یا چند فایل با هم. هر فایل با تأیید شما در پرونده ثبت می‌شود؛ هیچ فایلی پاک نمی‌شود."
                actions={<Link href={route('documents.review')} className="btn-secondary"><ListCheck size={16} />بازبینی پیشنهادها و اصلاح‌ها</Link>} />
            <nav className="mb-4 flex gap-2 overflow-x-auto" aria-label="وضعیت">
                {Object.entries(statuses).map(([key, label]) => (
                    <Link key={key} href={route('documents.inbox', key === 'pending' ? {} : { status: key })} preserveScroll
                        className={`min-h-11 shrink-0 rounded-full border px-4 py-2 text-[14px] ${key === status ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-line bg-surface'}`}>
                        {label}{key === status && ` (${faNum(files.length)})`}
                    </Link>
                ))}
            </nav>
            <div className="grid gap-5 lg:grid-cols-3">
                <div className="grid content-start gap-5 lg:col-span-2">
                    {status === 'pending' && suggested.length > 0 && (
                        <div className="grid gap-3 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-[13px]">
                            <p>{faNum(suggested.length)} فایل بیمار پیشنهادی دارد{read > 0 && <> ({faNum(read)} مورد از خواندن متن برگه؛ آن‌ها را در <Link href={route('documents.review')} className="font-medium text-brand-700 underline">بازبینی</Link> با اطمینانشان ببینید)</>}. فهرست را ببینید؛ «ثبت همه» آن‌ها را در پرونده‌ها ثبت و برگه‌های جداکننده را کنار می‌گذارد.</p>
                            <div className="flex flex-wrap items-end gap-2">
                                {needKind > 0 && (
                                    <Field label={`نوع مدرک برای ${faNum(needKind)} فایلِ بی‌نوع`} className="min-w-56 flex-1">
                                        <KindSelect groups={document_kinds} value={kindForAll} onChange={setKindForAll} />
                                    </Field>
                                )}
                                <button type="button" className="btn-primary" disabled={needKind > 0 && !kindForAll} onClick={() => router.post(route('documents.inbox.file_all'), { ids: pending.filter((f) => f.cover || f.suggestion).map((f) => f.id), kind: kindForAll || null }, { preserveScroll: true })}>
                                    <Check size={16} />ثبت همهٔ پیشنهادها
                                </button>
                            </div>
                        </div>
                    )}
                    {files.length === 0 ? (
                        <Card><EmptyState title={status === 'pending' ? 'فایلی در انتظار نیست.' : 'موردی نیست.'}>اسکن‌ها یا فایل ZIP را از کادر «افزودن فایل» بفرستید.</EmptyState></Card>
                    ) : (
                        batches(files).map(([batch, list]) => (
                            <Card key={batch} title={<span className="text-[14px]">{faDateTime(list[0].created_at)}{list[0].by && <span className="font-normal text-faint"> · {list[0].by}</span>}</span>} actions={<span className="text-[12px] text-faint">{faNum(list.length)} فایل</span>} padded={false}>
                                <ul className="divide-y divide-line">
                                    {list.map((f) => <Row key={f.id} f={f} groups={document_kinds} scanning={scanning === f.id} />)}
                                </ul>
                            </Card>
                        ))
                    )}
                </div>
                {/* On a phone, adding files comes first: the list can be long. */}
                <div className="order-first grid content-start gap-5 lg:order-none">
                    <AddFiles />
                    <Card title="برگهٔ اول مدارک بیمار">
                        <p className="text-[13px] leading-6 text-muted">
                            در پروندهٔ بیمار «برگهٔ اول مدارک بیمار» را چاپ کنید و پیش از مدارک او در اسکنر بگذارید. QR آن اینجا خوانده می‌شود و همان بیمار برای برگه‌های بعدی پیشنهاد می‌شود. برای PDF، کد زیر QR را در ردیف فایل وارد کنید.
                        </p>
                    </Card>
                </div>
            </div>
        </AppLayout>
    );
}

/** Files by batch, in the server's order (newest batch first, scan order inside). */
function batches(files: InboxFile[]): Array<[string, InboxFile[]]> {
    const m = new Map<string, InboxFile[]>();
    for (const f of files) m.set(f.batch, [...(m.get(f.batch) ?? []), f]);
    return [...m.entries()];
}

/** Send files or ZIPs one by one, in the order chosen, as one batch, so a cover sheet applies to what follows it. */
function AddFiles() {
    const [state, setState] = useState<{ done: number; total: number } | null>(null);
    const [skipped, setSkipped] = useState<Array<{ name: string; reason: string }>>([]);
    const send = async (list: FileList | null) => {
        if (!list?.length) return;
        const batch = newBatch();
        const files = [...list].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
        const out: Array<{ name: string; reason: string }> = [];
        setSkipped([]);
        for (const [i, file] of files.entries()) {
            setState({ done: i, total: files.length });
            try {
                const r = await uploadFile<{ skipped: Array<{ name: string; reason: string }> }>(`${route('documents.inbox.upload')}?${new URLSearchParams({ batch, position: String(i), name: file.name })}`, file);
                out.push(...r.skipped);
            } catch (e) {
                out.push({ name: file.name, reason: uploadError(e) });
            }
        }
        setState(null);
        setSkipped(out);
        router.reload({ only: ['files'] });
    };
    return (
        <Card title="افزودن فایل">
            <div className="grid gap-3">
                <Field label="اسکن‌ها، عکس‌ها، PDF یا ZIP" hint="چند فایل با هم را به ترتیب نامشان می‌فرستد؛ فایل‌های ZIP باز و جدا جدا افزوده می‌شوند.">
                    <input type="file" multiple accept={ACCEPT} className="input py-2" disabled={!!state} onChange={(e) => { send(e.target.files); e.target.value = ''; }} />
                </Field>
                {state && <p className="flex items-center gap-2 text-[13px] text-muted"><Loader2 size={15} className="animate-spin" />در حال ارسال {faNum(state.done + 1)} از {faNum(state.total)}…</p>}
                {skipped.length > 0 && (
                    <ul className="grid gap-1 rounded-xl bg-sun p-3 text-[12px] text-sun-ink">
                        {skipped.map((s, i) => <li key={i}><span className="ltr inline-block">{s.name}</span>: {s.reason}</li>)}
                    </ul>
                )}
            </div>
        </Card>
    );
}

/** One inbox file: its preview, what is suggested, and the ways to file it, mark it, or set it aside. */
function Row({ f, groups, scanning }: { f: InboxFile; groups: KindGroup[]; scanning: boolean }) {
    const [open, setOpen] = useState<'file' | 'code' | 'aside' | null>(null);
    return (
        <li className="grid gap-3 px-4 py-3 text-[13px]">
            <div className="flex items-start gap-3">
                <a href={fileUrl(f)} target="_blank" rel="noopener" className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-canvas" aria-label={`باز کردن ${f.name ?? 'فایل'}`}>
                    {isImage(f) ? <img src={fileUrl(f)} alt="" loading="lazy" className="size-full object-cover" /> : <FilePdf size={28} className="text-muted" />}
                </a>
                <div className="grid min-w-0 flex-1 gap-1">
                    <p className="truncate text-start font-medium" dir="ltr" title={f.name ?? ''}>{f.name ?? '—'}</p>
                    <p className="text-[12px] text-faint">{faNum(Math.max(1, Math.round(f.size / 1024)))} کیلوبایت</p>
                    {scanning && <p className="flex items-center gap-1 text-[12px] text-muted"><Scan size={14} />در حال خواندن QR…</p>}
                    {f.cover && <p><Badge tone="brand">برگهٔ اول مدارک بیمار</Badge> <span className="font-medium">{f.cover.patient}</span>{f.cover.kind_label && <span className="text-muted"> · {f.cover.kind_label}</span>}</p>}
                    {f.suggestion && !f.cover && (
                        <p><Badge tone="ok">پیشنهاد</Badge> <span className="font-medium">{f.suggestion.patient}</span>{f.suggestion.kind_label && <span className="text-muted"> · {f.suggestion.kind_label}</span>}<span className="text-faint"> · {suggestionSource(f.suggestion)}</span></p>
                    )}
                    {f.guessed && !f.cover && !f.suggestion?.kind && <p className="text-[12px] text-muted">نوع حدسی: {f.guessed.kind_label} <span className="text-faint">(از نام و ظاهر فایل؛ هنگام ثبت بررسی کنید)</span></p>}
                    {f.note && <p className="text-muted">یادداشت: {f.note}</p>}
                    {f.status === 'filed' && <p className="text-ok">در پرونده ثبت شد.</p>}
                </div>
            </div>
            {f.status === 'pending' && (
                <div className="flex flex-wrap gap-2">
                    {!f.cover && <button type="button" className={open === 'file' ? 'btn-secondary' : 'btn-primary'} onClick={() => setOpen(open === 'file' ? null : 'file')}><Check size={16} />ثبت در پرونده</button>}
                    <button type="button" className="btn-ghost" onClick={() => setOpen(open === 'code' ? null : 'code')}><QrCode size={16} />کد برگه</button>
                    <button type="button" className="btn-ghost" onClick={() => setOpen(open === 'aside' ? null : 'aside')}><X size={16} />کنار گذاشتن</button>
                </div>
            )}
            {f.status === 'set_aside' && (
                <div><button type="button" className="btn-ghost" onClick={() => router.post(route('documents.inbox.restore', f.id), {}, { preserveScroll: true })}><Undo size={16} />برگرداندن به صندوق</button></div>
            )}
            {open === 'file' && <FileForm f={f} groups={groups} onDone={() => setOpen(null)} />}
            {open === 'code' && <CodeForm f={f} onDone={() => setOpen(null)} />}
            {open === 'aside' && <AsideForm f={f} onDone={() => setOpen(null)} />}
        </li>
    );
}

/** File it: the patient, kind and treatment, filled from the suggestion, else the guessed kind. */
function FileForm({ f, groups, onDone }: { f: InboxFile; groups: KindGroup[]; onDone: () => void }) {
    const s = f.suggestion;
    const [patient, setPatient] = useState(s ? { id: s.patient_id, name: s.patient } : null);
    const form = useForm({ kind: s?.kind ?? f.guessed?.kind ?? '', treatment_id: s?.treatment_id ? String(s.treatment_id) : '', taken_on: '' });
    const submit = () => {
        if (!patient) return;
        form.transform((d) => ({ patient_id: patient.id, kind: d.kind, treatment_id: d.treatment_id || undefined, taken_on: d.taken_on || null }));
        form.post(route('documents.inbox.file', f.id), { preserveScroll: true, onSuccess: onDone });
    };
    const errors = form.errors as Record<string, string | undefined>;
    return (
        <div className="grid gap-3 rounded-xl border border-line bg-canvas p-3 sm:grid-cols-2">
            <Field label="بیمار" error={errors.patient_id} className="sm:col-span-2">
                <PatientPicker value={patient?.name ?? ''} onPick={(p) => setPatient({ id: p.id, name: p.name })} onClear={() => setPatient(null)} />
            </Field>
            <Field label="نوع مدرک" error={errors.kind}>
                <KindSelect groups={groups} value={form.data.kind} onChange={(v) => form.setData('kind', v)} />
            </Field>
            <Field label="درمان" error={errors.treatment_id} hint="خودکار: تنها درمان فعال بیمار، اگر یکی باشد.">
                <select className="input" value={form.data.treatment_id} onChange={(e) => form.setData('treatment_id', e.target.value)}>
                    <option value="">خودکار</option>
                    {s?.treatment_id && <option value={String(s.treatment_id)}>درمان برگهٔ اول مدارک بیمار</option>}
                    <option value="none">فقط پروندهٔ بیمار</option>
                </select>
            </Field>
            {(errors.file || errors.phase) && <p className="text-[12px] text-bad sm:col-span-2">{errors.file ?? errors.phase}</p>}
            <div className="flex justify-end gap-2 sm:col-span-2">
                <button type="button" className="btn-secondary" onClick={onDone}>انصراف</button>
                <button type="button" className="btn-primary" disabled={!patient || !form.data.kind || form.processing} onClick={submit}><Check size={16} />ثبت در پرونده</button>
            </div>
        </div>
    );
}

/** Type a cover sheet's code: for a PDF, or a page whose QR could not be read. */
function CodeForm({ f, onDone }: { f: InboxFile; onDone: () => void }) {
    const [code, setCode] = useState('');
    const [cover, setCover] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const send = async () => {
        setBusy(true);
        setError(null);
        try {
            await postJson(route('documents.inbox.code', f.id), { code, cover });
            router.reload({ only: ['files'] });
            onDone();
        } catch (e) {
            setError(uploadError(e));
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="grid gap-3 rounded-xl border border-line bg-canvas p-3">
            <Field label="کد زیر QR برگهٔ اول مدارک بیمار" error={error ?? undefined}>
                <input className="input ltr font-mono tracking-widest" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD 2345" autoFocus />
            </Field>
            <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={cover} onChange={(e) => setCover(e.target.checked)} />
                این فایل خودِ برگهٔ اول مدارک بیمار است (برای فایل‌های بعد از آن هم پیشنهاد شود)
            </label>
            <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={onDone}>انصراف</button>
                <button type="button" className="btn-primary" disabled={code.trim().length < 4 || busy} onClick={send}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}ثبت</button>
            </div>
        </div>
    );
}

function AsideForm({ f, onDone }: { f: InboxFile; onDone: () => void }) {
    const form = useForm({ note: f.cover ? 'برگهٔ اول مدارک بیمار' : '' });
    return (
        <div className="grid gap-3 rounded-xl border border-line bg-canvas p-3">
            <Field label="یادداشت (اختیاری)" hint="فایل پاک نمی‌شود و از «کنار گذاشته» برمی‌گردد.">
                <input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} placeholder="برگهٔ سفید، تکراری…" />
            </Field>
            <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={onDone}>انصراف</button>
                <button type="button" className="btn-danger" disabled={form.processing} onClick={() => form.post(route('documents.inbox.set_aside', f.id), { preserveScroll: true, onSuccess: onDone })}>کنار گذاشتن</button>
            </div>
        </div>
    );
}
