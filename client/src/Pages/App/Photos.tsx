/** The patient app's progress photos: the sets patients sent, the five views of each, and the clinic's review. */
import { Link, router, usePage } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faDateTime } from '@/lib/format';
import { Check, Download, FileText, RefreshCw, Switch } from '@/lib/icons';
import { useLive } from '@/lib/live';
import type { SharedProps } from '@/types';

interface PhotoSet {
    id: number;
    account_id: number;
    patient_name: string;
    clinic_patient_id: number | null;
    treatment: string | null;
    taken_at: string;
    review: 'ok' | 'retake' | null;
    review_note: string | null;
    reviewed_at: string | null;
    reviewed_by: string | null;
    photos: Array<{ id: number; view: string }>;
}

const ORDER = ['frontal', 'right', 'left', 'upper', 'lower'];
const sorted = (s: PhotoSet) => [...s.photos].sort((a, b) => ORDER.indexOf(a.view) - ORDER.indexOf(b.view));
const photoUrl = (id: number, thumb = false) => route('app.photos.file', id) + (thumb ? '?thumb=1' : '');

/** The app's progress photos: the five standard views per set; the clinician approves or asks for a retake. */
export default function Photos({ sets, views, set: initialSet }: { sets: PhotoSet[]; views: Record<string, string>; set: number | null }) {
    const { auth, errors } = usePage<SharedProps>().props;
    const clinician = !!auth?.clinic?.isClinician;
    const [open, setOpen] = useState<number | null>(initialSet);
    const [retake, setRetake] = useState<PhotoSet | null>(null);
    const [note, setNote] = useState('');
    const [compare, setCompare] = useState<{ a: PhotoSet; b: PhotoSet; view: string } | null>(null);
    const [zoom, setZoom] = useState<number | null>(null);
    useLive(
        (e) => {
            if (e.type === 'photos') router.reload({ only: ['sets'] });
        },
        [],
    );
    const review = (s: PhotoSet, r: 'ok' | 'retake', n = '') => router.put(route('app.photos.review', s.id), { review: r, note: n }, { preserveScroll: true, onSuccess: () => { setRetake(null); setNote(''); } });
    const awaiting = sets.filter((s) => !s.review);
    const recent = sets.filter((s) => s.review);
    const othersOf = (s: PhotoSet) => sets.filter((x) => x.account_id === s.account_id && x.id !== s.id);

    const SetCard = ({ s }: { s: PhotoSet }) => {
        const expanded = open === s.id;
        return (
            <Card padded={false} className={s.review ? '' : 'ring-1 ring-brand-100'}>
                <button type="button" className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-right hover:bg-canvas/60" onClick={() => setOpen(expanded ? null : s.id)} aria-expanded={expanded}>
                    <span className="font-semibold">{s.patient_name}</span>
                    {s.treatment && <span className="text-[12px] text-muted">{s.treatment}</span>}
                    <span className="text-[13px] text-muted">{faDate(s.taken_at)}</span>
                    <span className="ms-auto flex items-center gap-2">
                        {s.review === 'ok' && <Badge tone="ok">تأیید شده</Badge>}
                        {s.review === 'retake' && <Badge tone="warn">تکرار خواسته شده</Badge>}
                        {!s.review && <Badge tone="brand">در انتظار بازبینی</Badge>}
                    </span>
                </button>
                {!expanded && (
                    <div className="flex gap-1 px-4 pb-3">
                        {sorted(s).map((p) => <img key={p.id} src={photoUrl(p.id, true)} alt={views[p.view] ?? p.view} loading="lazy" className="h-14 w-14 rounded-md bg-canvas object-cover" />)}
                    </div>
                )}
                {expanded && (
                    <div className="border-t border-line px-4 py-4">
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                            {sorted(s).map((p) => (
                                <figure key={p.id} className="min-w-0">
                                    <button type="button" className="block w-full" onClick={() => setZoom(p.id)} aria-label={`بزرگ‌نمایی ${views[p.view] ?? p.view}`}>
                                        <img src={photoUrl(p.id, true)} alt={views[p.view] ?? p.view} className="aspect-square w-full rounded-xl bg-canvas object-cover" />
                                    </button>
                                    <figcaption className="mt-1 text-center text-[12px] text-muted">{views[p.view] ?? p.view}</figcaption>
                                </figure>
                            ))}
                        </div>
                        {s.review && (
                            <p className="mt-3 text-[13px] text-muted">
                                {s.review === 'ok' ? 'تأیید' : 'تکرار'} توسط {s.reviewed_by ?? '—'} · {faDateTime(s.reviewed_at)}
                                {s.review_note && <span className="block text-ink">یادداشت: {s.review_note}</span>}
                            </p>
                        )}
                        <div className="mt-4 flex flex-wrap items-center gap-2">
                            {clinician && !s.review && (
                                <>
                                    <button type="button" className="btn-primary" onClick={() => review(s, 'ok')}><Check size={16} />تأیید</button>
                                    <button type="button" className="btn-secondary" onClick={() => { setRetake(s); setNote(''); }}><RefreshCw size={16} />تکرار</button>
                                </>
                            )}
                            {othersOf(s).length > 0 && (
                                <button type="button" className="btn-secondary" onClick={() => setCompare({ a: othersOf(s)[0], b: s, view: 'frontal' })}><Switch size={16} />مقایسه</button>
                            )}
                            {clinician && s.review === 'ok' && s.clinic_patient_id && (
                                <button type="button" className="btn-secondary" onClick={() => router.post(route('app.photos.save', s.id), {}, { preserveScroll: true })}><FileText size={16} />ذخیره در پرونده</button>
                            )}
                            <a href={route('app.photos.zip', s.id)} className="btn-secondary" download><Download size={16} />دانلود ZIP</a>
                            {s.clinic_patient_id && <Link href={route('patients.show', s.clinic_patient_id)} className="btn-ghost">پرونده</Link>}
                            <Link href={route('app.inbox', { account: s.account_id })} className="btn-ghost">پیام به بیمار</Link>
                        </div>
                    </div>
                )}
            </Card>
        );
    };

    return (
        <AppLayout title="بازبینی عکس‌ها" wide>
            <PageHeader title="عکس‌های پیشرفت" subtitle={awaiting.length ? `${awaiting.length} سری در انتظار بازبینی` : 'عکس‌هایی که بیماران از اپلیکیشن فرستاده‌اند'} />
            {!clinician && <p className="mb-4 rounded-xl bg-sun px-4 py-2 text-[13px] text-sun-ink">تأیید یا تکرار عکس‌ها با پزشک مطب است؛ شما می‌توانید ببینید و دانلود کنید.</p>}
            {sets.length === 0 && <EmptyState title="عکسی نرسیده است.">بیماران از اپلیکیشن، هر دو هفته پنج عکس استاندارد می‌فرستند که اینجا بازبینی می‌شود.</EmptyState>}
            {awaiting.length > 0 && (
                <section className="mb-6 grid gap-3">
                    <h2 className="text-[13px] font-medium text-faint">در انتظار بازبینی</h2>
                    {awaiting.map((s) => <SetCard key={s.id} s={s} />)}
                </section>
            )}
            {recent.length > 0 && (
                <section className="grid gap-3">
                    <h2 className="text-[13px] font-medium text-faint">بازبینی‌شده‌های اخیر</h2>
                    {recent.map((s) => <SetCard key={s.id} s={s} />)}
                </section>
            )}

            <Modal open={!!retake} onClose={() => setRetake(null)} title="درخواست تکرار عکس">
                <div className="grid gap-4">
                    <Field label="برای بیمار بنویسید چه چیزی باید درست شود" error={errors.note}>
                        <textarea className="input min-h-20" autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلاً: عکس فک بالا تار است؛ در نور بیشتر و با فاصله‌ی کمتر بگیرید." />
                    </Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setRetake(null)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={!note.trim()} onClick={() => retake && review(retake, 'retake', note)}><RefreshCw size={16} />درخواست تکرار</button>
                    </div>
                </div>
            </Modal>

            <Modal open={!!compare} onClose={() => setCompare(null)} title={compare ? `مقایسه · ${compare.b.patient_name}` : ''} wide>
                {compare && (
                    <div className="grid gap-4">
                        <div className="flex flex-wrap gap-2">
                            {ORDER.map((v) => (
                                <button key={v} type="button" className={`rounded-full border px-3 py-1 text-[13px] ${compare.view === v ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line text-muted'}`} onClick={() => setCompare({ ...compare, view: v })}>{views[v] ?? v}</button>
                            ))}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {[compare.a, compare.b].map((s, idx) => {
                                const p = s.photos.find((x) => x.view === compare.view);
                                return (
                                    <figure key={s.id}>
                                        <select className="input mb-2" value={s.id} onChange={(e) => {
                                            const pick = sets.find((x) => x.id === Number(e.target.value));
                                            if (pick) setCompare(idx === 0 ? { ...compare, a: pick } : { ...compare, b: pick });
                                        }} aria-label={idx === 0 ? 'سری اول' : 'سری دوم'}>
                                            {sets.filter((x) => x.account_id === s.account_id).map((x) => <option key={x.id} value={x.id}>{faDate(x.taken_at)}</option>)}
                                        </select>
                                        {p ? <img src={photoUrl(p.id)} alt={views[compare.view] ?? compare.view} className="aspect-square w-full rounded-xl bg-canvas object-contain" /> : <p className="py-10 text-center text-muted">این نما در این سری نیست.</p>}
                                        <figcaption className="mt-1 text-center text-[12px] text-muted">{faDate(s.taken_at)}</figcaption>
                                    </figure>
                                );
                            })}
                        </div>
                    </div>
                )}
            </Modal>

            <Modal open={zoom !== null} onClose={() => setZoom(null)} title="عکس" wide>
                {zoom !== null && <img src={photoUrl(zoom)} alt="" className="max-h-[75vh] w-full rounded-xl bg-canvas object-contain" />}
            </Modal>
        </AppLayout>
    );
}
