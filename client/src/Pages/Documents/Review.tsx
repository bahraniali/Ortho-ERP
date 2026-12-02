/**
 * «بازبینی»: what the machine prepared and a person must confirm, in one list with what each rests on
 * (decisions/0071).
 */
import { Link, router } from '@inertiajs/react';
import { useState } from 'react';
import KindSelect from '@/Components/KindSelect';
import type { KindGroup } from '@/Components/PatientDocuments';
import { Badge, Card, EmptyState, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import { Check, FilePdf, Scan } from '@/lib/icons';
import { fileUrl, type InboxFile } from '@/lib/inbox';

interface WaitingCorrection { id: number; patient_id: number; patient: string; kind_label: string; title: string | null; steps: string[] }

/**
 * «بازبینی» (phase 3.8, decisions/0071): one page for what the machine prepared and a person must
 * confirm (owner's decision 2026-10-27): unfiled pages whose text named a patient, and corrected
 * copies of filed pictures. Everything is listed with what it rests on; «تأیید همه» confirms only
 * the ticked rows the person sees. Nothing is filed or changed before that.
 */
export default function Review({ files, corrections, document_kinds }: { files: InboxFile[]; corrections: WaitingCorrection[]; document_kinds: KindGroup[] }) {
    return (
        <AppLayout title="بازبینی مدارک">
            <PageHeader title="بازبینی مدارک" subtitle="آنچه اپلیکیشن آماده کرده و با تأیید شما ثبت می‌شود: بیمارِ برگه‌های اسکن‌شده از روی متنشان، و نسخهٔ اصلاح‌شدهٔ تصویرها. فایل اصلی هیچ‌وقت پاک نمی‌شود."
                actions={<Link href={route('documents.inbox')} className="btn-secondary"><Scan size={16} />مدارک بی‌پرونده</Link>} />
            <div className="grid gap-5 lg:grid-cols-2">
                <ReadPages files={files} groups={document_kinds} />
                <Corrections list={corrections} />
            </div>
        </AppLayout>
    );
}

/** Ticked rows, all ticked at first; a row that leaves the list (filed elsewhere) drops out. */
function useTicks(ids: number[]) {
    const [off, setOff] = useState<Set<number>>(new Set());
    const ticked = ids.filter((id) => !off.has(id));
    const toggle = (id: number) => setOff((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    return { ticked, isOn: (id: number) => !off.has(id), toggle };
}

const confidenceTone = (c: number) => (c >= 90 ? 'ok' : c >= 75 ? 'brand' : 'warn');

/** Pages whose text named a patient: who, which kind, why and how sure; filed together on «تأیید همه». */
function ReadPages({ files, groups }: { files: InboxFile[]; groups: KindGroup[] }) {
    const t = useTicks(files.map((f) => f.id));
    const [kindForAll, setKindForAll] = useState('');
    const needKind = files.filter((f) => t.isOn(f.id) && !f.suggestion!.kind).length;
    const confirm = () => router.post(route('documents.inbox.file_all'), { ids: t.ticked, kind: kindForAll || null }, { preserveScroll: true });
    return (
        <Card title="بیمار از روی متن برگه" actions={<span className="text-[12px] text-faint">{faNum(files.length)} فایل</span>} padded={false}>
            {files.length === 0 ? (
                <EmptyState title="پیشنهادی در انتظار نیست.">متن برگه‌های اسکن‌شده در پس‌زمینه خوانده می‌شود؛ اگر کد ملی یا موبایل یکی از بیماران روی برگه باشد، اینجا می‌آید.</EmptyState>
            ) : (
                <>
                    <ul className="divide-y divide-line">
                        {files.map((f) => {
                            const s = f.suggestion!;
                            return (
                                <li key={f.id} className="flex items-start gap-3 px-4 py-3 text-[13px]">
                                    <input type="checkbox" className="mt-1 size-5 shrink-0" checked={t.isOn(f.id)} onChange={() => t.toggle(f.id)} aria-label={`انتخاب ${f.name ?? 'فایل'}`} />
                                    <a href={fileUrl(f)} target="_blank" rel="noopener" className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-canvas" aria-label={`باز کردن ${f.name ?? 'فایل'}`}>
                                        {f.mime.startsWith('image/') ? <img src={fileUrl(f)} alt="" loading="lazy" className="size-full object-cover" /> : <FilePdf size={28} className="text-muted" />}
                                    </a>
                                    <div className="grid min-w-0 flex-1 gap-1">
                                        <p className="flex flex-wrap items-center gap-2">
                                            <Link href={route('patients.show', s.patient_id)} className="font-medium hover:text-brand-700">{s.patient}</Link>
                                            <Badge tone={confidenceTone(s.confidence)}>اطمینان {faNum(s.confidence)}٪</Badge>
                                        </p>
                                        <p className="text-muted">{s.kind_label ?? <span className="text-warn">نوع مدرک معلوم نیست</span>}</p>
                                        <p className="text-[12px] text-faint">بر اساس: {s.reasons.join('، ')}</p>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                    <div className="grid gap-3 border-t border-line px-4 py-3">
                        {needKind > 0 && (
                            <Field label={`نوع مدرک برای ${faNum(needKind)} فایلِ بی‌نوع`}>
                                <KindSelect groups={groups} value={kindForAll} onChange={setKindForAll} />
                            </Field>
                        )}
                        <p className="text-[12px] text-muted">برای تغییر بیمار یا درمان یک فایل، تیک آن را بردارید و از «مدارک بی‌پرونده» ثبتش کنید.</p>
                        <div className="flex justify-end">
                            <button type="button" className="btn-primary" disabled={!t.ticked.length || (needKind > 0 && !kindForAll)} onClick={confirm}>
                                <Check size={16} />تأیید همه ({faNum(t.ticked.length)})
                            </button>
                        </div>
                    </div>
                </>
            )}
        </Card>
    );
}

/** Corrected copies beside the file as it arrived; accepted together, or one kept as it was. */
function Corrections({ list }: { list: WaitingCorrection[] }) {
    const t = useTicks(list.map((d) => d.id));
    return (
        <Card title="نسخه‌های اصلاح‌شده" actions={<span className="text-[12px] text-faint">{faNum(list.length)} تصویر</span>} padded={false}>
            {list.length === 0 ? (
                <EmptyState title="تصویری در انتظار نیست.">تصویرهای ثبت‌شده در پس‌زمینه صاف و خواناتر می‌شوند؛ نسخهٔ اصلاح‌شده تا تأیید شما نمایش داده نمی‌شود.</EmptyState>
            ) : (
                <>
                    <ul className="divide-y divide-line">
                        {list.map((d) => (
                            <li key={d.id} className="grid gap-2 px-4 py-3 text-[13px]">
                                <div className="flex items-center gap-3">
                                    <input type="checkbox" className="size-5 shrink-0" checked={t.isOn(d.id)} onChange={() => t.toggle(d.id)} aria-label={`انتخاب ${d.kind_label}`} />
                                    <div className="min-w-0 flex-1">
                                        <Link href={route('patients.show', d.patient_id)} className="font-medium hover:text-brand-700">{d.patient}</Link>
                                        <span className="text-muted"> · {d.title || d.kind_label}</span>
                                    </div>
                                    <button type="button" className="btn-ghost min-h-10 text-[13px]" onClick={() => router.post(route('documents.correction.reject', d.id), {}, { preserveScroll: true })}>اصلی بماند</button>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                    <Shot src={route('documents.show', d.id)} label="اصلی" />
                                    <Shot src={`${route('documents.show', d.id)}?corrected=1`} label="اصلاح‌شده" />
                                </div>
                                <p className="text-[12px] text-faint">{d.steps.join('، ')}</p>
                            </li>
                        ))}
                    </ul>
                    <div className="flex justify-end border-t border-line px-4 py-3">
                        <button type="button" className="btn-primary" disabled={!t.ticked.length} onClick={() => router.post(route('documents.review.corrections'), { ids: t.ticked }, { preserveScroll: true })}>
                            <Check size={16} />پذیرفتن همه ({faNum(t.ticked.length)})
                        </button>
                    </div>
                </>
            )}
        </Card>
    );
}

function Shot({ src, label }: { src: string; label: string }) {
    return (
        <a href={src} target="_blank" rel="noopener" className="relative block h-32 overflow-hidden rounded-xl border border-line bg-canvas">
            <img src={src} alt={label} loading="lazy" className="size-full object-contain" />
            <span className="absolute bottom-1 start-1 rounded bg-surface/90 px-1.5 text-[11px]">{label}</span>
        </a>
    );
}
