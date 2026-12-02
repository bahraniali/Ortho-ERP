/**
 * One «دانشنامه» (decisions/0340, owner's go 2026-11-14): the clinic's or a doctor's. On top, the «باید و نباید» card:
 * short lines, at most seven a side, each with an optional «چرا», confirmed together with «خواندم و رعایت می‌کنم» (the
 * surgeon preference card, the do/don't pairs of design guides). Beneath it the notes: methods, materials, a training
 * video's link, pictures and PDFs, the essential ones first, each confirmed with «خواندم». A line changed since the
 * reader's confirmation is marked «تغییر کرده» so they read only that again.
 * Writers add and edit here; the doctor and the manager see each reader's progress, and the manager assigns assistants.
 * The server checks every read and write; this page only hides what would be refused.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useRef, useState } from 'react';
import ProgressLine, { type Progress } from '@/Components/knowledge/Progress';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import { uploadFile } from '@/lib/http';
import { ArrowRight, Check, CheckCircle2, ExternalLink, FilePdf, Paperclip, Pencil, Plus, Trash2, UserPlus, Video, XCircle } from '@/lib/icons';
import { EndButton } from './Index';

type Kind = 'must' | 'must_not' | 'note';
interface Item {
    id: number;
    kind: Kind;
    title: string;
    why: string | null;
    body: string | null;
    link_url: string | null;
    material_kind: { id: number; name: string } | null;
    service: { id: number; name: string } | null;
    is_essential: boolean;
    files: Array<{ id: number; name: string; mime: string }>;
    read: 'current' | 'changed' | 'unread';
}
interface Reader { staff_id: number; name: string; progress: Progress; assignment_id: number | null }
interface Named { id: number; name: string }
interface Props {
    doctor: Named | null;
    items: Item[];
    mine: Progress | null;
    can_edit: boolean;
    can_assign: boolean;
    readers: Reader[];
    assistant_choices: Array<Named & { role: string }>;
    material_kinds: Named[];
    services: Named[];
    max_card_lines: number;
}

type Editing = { item: Item | null; kind: Kind };

export default function Book(props: Props) {
    const { doctor, items, mine, can_edit, max_card_lines } = props;
    const [editing, setEditing] = useState<Editing | null>(null);
    const title = doctor ? `دانشنامهٔ ${doctor.name}` : 'دانشنامهٔ مطب';
    const must = items.filter((i) => i.kind === 'must');
    const mustNot = items.filter((i) => i.kind === 'must_not');
    const notes = items.filter((i) => i.kind === 'note');
    const reader = mine !== null;
    return (
        <AppLayout title={title}>
            <Link href={route('knowledge.index')} className="mb-2 inline-flex items-center gap-1 text-[13px] text-muted"><ArrowRight size={16} />دانشنامه</Link>
            <PageHeader
                title={title}
                subtitle={doctor ? 'روش‌ها، متریال و باید و نبایدهای این پزشک. دستیارهای او پیش از کار، موارد ضروری را می‌خوانند و تأیید می‌کنند.' : 'قانون‌ها و روال‌های مطب برای همهٔ همکاران.'}
                actions={mine && <ProgressLine p={mine} />}
            />
            <RulesCard must={must} mustNot={mustNot} reader={reader} canEdit={can_edit} max={max_card_lines} onEdit={setEditing} />
            <Notes notes={notes} reader={reader} canEdit={can_edit} onEdit={setEditing} />
            {(props.readers.length > 0 || props.can_assign) && <Readers {...props} />}
            {editing && <ItemForm editing={editing} doctorId={doctor?.id ?? null} materialKinds={props.material_kinds} services={props.services} onClose={() => setEditing(null)} />}
        </AppLayout>
    );
}

const confirm = (ids: number[]) => router.post(route('knowledge.read'), { item_ids: ids }, { preserveScroll: true });

function RulesCard({ must, mustNot, reader, canEdit, max, onEdit }: { must: Item[]; mustNot: Item[]; reader: boolean; canEdit: boolean; max: number; onEdit: (e: Editing) => void }) {
    const lines = [...must, ...mustNot];
    const pending = lines.filter((l) => l.read !== 'current');
    if (!lines.length && !canEdit) return null;
    return (
        <Card title="باید و نبایدها" className="mb-6" actions={reader && lines.length > 0 && (pending.length ? (
            <button type="button" className="btn-primary" onClick={() => confirm(pending.map((l) => l.id))}><Check size={16} />خواندم و رعایت می‌کنم</button>
        ) : <span className="text-[13px] text-ok"><Check size={16} className="inline" /> تأیید کرده‌اید</span>)}>
            {!lines.length ? (
                <EmptyState title="کارت هنوز خالی است.">چند جملهٔ کوتاه بنویسید: آنچه همیشه باید انجام شود و آنچه هرگز نباید. هر بخش حداکثر {faNum(max)} مورد؛ توضیح بیشتر جای نکته‌هاست.</EmptyState>
            ) : (
                <div className="grid gap-4 md:grid-cols-2">
                    <Side kind="must" lines={must} reader={reader} canEdit={canEdit} onEdit={onEdit} />
                    <Side kind="must_not" lines={mustNot} reader={reader} canEdit={canEdit} onEdit={onEdit} />
                </div>
            )}
            {canEdit && (
                <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" className="btn-secondary" disabled={must.length >= max} onClick={() => onEdit({ item: null, kind: 'must' })}><Plus size={16} />باید</button>
                    <button type="button" className="btn-secondary" disabled={mustNot.length >= max} onClick={() => onEdit({ item: null, kind: 'must_not' })}><Plus size={16} />نباید</button>
                    {(must.length >= max || mustNot.length >= max) && <span className="self-center text-[12px] text-muted">هر بخش حداکثر {faNum(max)} مورد دارد تا کارت کوتاه بماند.</span>}
                </div>
            )}
        </Card>
    );
}

/** One side of the card. «باید» and «نباید» differ by heading and icon as well as colour, for whoever does not see colour well. */
function Side({ kind, lines, reader, canEdit, onEdit }: { kind: 'must' | 'must_not'; lines: Item[]; reader: boolean; canEdit: boolean; onEdit: (e: Editing) => void }) {
    const isMust = kind === 'must';
    const Icon = isMust ? CheckCircle2 : XCircle;
    return (
        <section className={`rounded-xl border p-3 ${isMust ? 'border-mint-ink/20 bg-mint' : 'border-peach-ink/20 bg-peach'}`}>
            <h3 className={`mb-2 flex items-center gap-1.5 font-semibold ${isMust ? 'text-ok' : 'text-bad'}`}><Icon size={18} />{isMust ? 'باید' : 'نباید'}</h3>
            {lines.length ? (
                <ul className="grid gap-2">
                    {lines.map((l) => (
                        <li key={l.id} className="flex items-start gap-2">
                            <Icon size={16} className={`mt-1 shrink-0 ${isMust ? 'text-ok' : 'text-bad'}`} aria-hidden />
                            <div className="min-w-0 flex-1">
                                <p className="font-medium text-ink">{l.title} {reader && l.read === 'changed' && <Badge tone="warn">تغییر کرده</Badge>}</p>
                                {l.why && <p className="text-[13px] text-muted">چرا: {l.why}</p>}
                            </div>
                            {canEdit && <button type="button" className="btn-ghost px-1.5" aria-label={`ویرایش «${l.title}»`} onClick={() => onEdit({ item: l, kind: l.kind })}><Pencil size={15} /></button>}
                        </li>
                    ))}
                </ul>
            ) : <p className="text-[13px] text-muted">موردی ندارد.</p>}
        </section>
    );
}

function Notes({ notes, reader, canEdit, onEdit }: { notes: Item[]; reader: boolean; canEdit: boolean; onEdit: (e: Editing) => void }) {
    const essential = notes.filter((n) => n.is_essential);
    const rest = notes.filter((n) => !n.is_essential);
    return (
        <Card title="روش‌ها و نکته‌ها" className="mb-6" actions={canEdit && <button type="button" className="btn-secondary" onClick={() => onEdit({ item: null, kind: 'note' })}><Plus size={16} />نکتهٔ تازه</button>}>
            {!notes.length ? (
                <EmptyState title="هنوز نکته‌ای نیست.">{canEdit ? 'روش کار، متریال، شیوهٔ قالب‌گیری یا لینک ویدیوی آموزشی را بنویسید. آنچه دستیار پیش از کار حتماً باید بداند را «ضروری» کنید.' : 'نکته‌ای نوشته نشده است.'}</EmptyState>
            ) : (
                <div className="grid gap-5">
                    {essential.length > 0 && <NoteGroup title="ضروری" notes={essential} reader={reader} canEdit={canEdit} onEdit={onEdit} />}
                    {rest.length > 0 && <NoteGroup title={essential.length ? 'نکته‌های دیگر' : null} notes={rest} reader={reader} canEdit={canEdit} onEdit={onEdit} />}
                </div>
            )}
        </Card>
    );
}

function NoteGroup({ title, notes, ...rest }: { title: string | null; notes: Item[]; reader: boolean; canEdit: boolean; onEdit: (e: Editing) => void }) {
    return (
        <section>
            {title && <h3 className="mb-2 text-[13px] font-semibold text-muted">{title}</h3>}
            <ul className="grid gap-3">{notes.map((n) => <Note key={n.id} note={n} {...rest} />)}</ul>
        </section>
    );
}

/** A link's host, so the reader knows where a «ویدیو» goes before tapping it. */
const hostOf = (url: string) => {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return url;
    }
};

function Note({ note, reader, canEdit, onEdit }: { note: Item; reader: boolean; canEdit: boolean; onEdit: (e: Editing) => void }) {
    const remove = () => window.confirm(`«${note.title}» از دانشنامه برداشته شود؟`) && router.delete(route('knowledge.items.destroy', note.id), { preserveScroll: true });
    return (
        <li id={`item-${note.id}`} className="scroll-mt-20 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-start gap-2">
                <p className="min-w-0 flex-1 font-medium">{note.title}</p>
                {reader && note.is_essential && note.read === 'changed' && <Badge tone="warn">تغییر کرده</Badge>}
            </div>
            {(note.material_kind || note.service) && (
                <p className="mt-1 flex flex-wrap gap-1.5">
                    {note.material_kind && <Badge>ماده: {note.material_kind.name}</Badge>}
                    {note.service && <Badge>درمان: {note.service.name}</Badge>}
                </p>
            )}
            {note.body && <p className="mt-2 whitespace-pre-line text-[14px] leading-7 text-ink">{note.body}</p>}
            {note.link_url && (
                <a href={note.link_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-brand-700">
                    <Video size={16} />دیدن ویدیو یا لینک<span className="ltr text-[12px] text-muted">{hostOf(note.link_url)}</span><ExternalLink size={14} />
                </a>
            )}
            <Files note={note} canEdit={canEdit} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
                {reader && note.is_essential && (note.read === 'current'
                    ? <span className="text-[13px] text-ok"><Check size={15} className="inline" /> خوانده‌اید</span>
                    : <button type="button" className="btn-secondary" onClick={() => confirm([note.id])}><Check size={16} />خواندم</button>)}
                {canEdit && <>
                    <button type="button" className="btn-ghost text-[13px]" onClick={() => onEdit({ item: note, kind: 'note' })}><Pencil size={15} />ویرایش</button>
                    <button type="button" className="btn-ghost text-[13px] text-bad" onClick={remove}><Trash2 size={15} />حذف</button>
                </>}
            </div>
        </li>
    );
}

function Files({ note, canEdit }: { note: Item; canEdit: boolean }) {
    const input = useRef<HTMLInputElement>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const send = async (file: File) => {
        setBusy(true);
        setError(null);
        try {
            await uploadFile(route('knowledge.files.store', { knowledge_item: note.id, name: file.name }), file);
            router.reload({ only: ['items'] });
        } catch (e) {
            setError(e instanceof Error ? e.message : 'فایل فرستاده نشد.');
        } finally {
            setBusy(false);
        }
    };
    const drop = (id: number) => window.confirm('این فایل برداشته شود؟') && router.delete(route('knowledge.files.destroy', [note.id, id]), { preserveScroll: true });
    if (!note.files.length && !canEdit) return null;
    return (
        <div className="mt-2">
            {note.files.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                    {note.files.map((f) => {
                        const url = route('knowledge.files.show', [note.id, f.id]);
                        return (
                            <li key={f.id} className="relative">
                                <a href={url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-line" title={f.name}>
                                    {f.mime.startsWith('image/') ? <img src={url} alt={f.name} className="h-20 w-20 object-cover" loading="lazy" /> : <span className="flex h-20 w-20 flex-col items-center justify-center gap-1 px-1 text-center text-[11px] text-muted"><FilePdf size={22} /><span className="line-clamp-2">{f.name}</span></span>}
                                </a>
                                {canEdit && <button type="button" className="absolute -top-2 -left-2 rounded-full border border-line bg-surface p-0.5" aria-label={`برداشتن ${f.name}`} onClick={() => drop(f.id)}><Trash2 size={13} /></button>}
                            </li>
                        );
                    })}
                </ul>
            )}
            {canEdit && (
                <>
                    <input ref={input} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void send(f); e.target.value = ''; }} />
                    <button type="button" className="btn-ghost mt-1 text-[13px]" disabled={busy} onClick={() => input.current?.click()}><Paperclip size={15} />{busy ? 'در حال فرستادن…' : 'عکس یا PDF'}</button>
                </>
            )}
            {error && <p className="mt-1 text-[12px] text-bad">{error}</p>}
        </div>
    );
}

function Readers({ doctor, readers, can_assign, assistant_choices }: Props) {
    const [adding, setAdding] = useState(false);
    const taken = new Set(readers.map((r) => r.staff_id));
    const free = assistant_choices.filter((c) => !taken.has(c.id));
    return (
        <Card title={doctor ? 'دستیارهای این پزشک' : 'تأیید همکاران'} actions={can_assign && free.length > 0 && <button type="button" className="btn-secondary" onClick={() => setAdding(true)}><UserPlus size={16} />اختصاص دستیار</button>}>
            {readers.length ? (
                <ul className="divide-y divide-line">
                    {readers.map((r) => (
                        <li key={r.staff_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                            <span className="min-w-0 flex-1 font-medium">{r.name}</span>
                            <ProgressLine p={r.progress} who="theirs" />
                            {can_assign && r.assignment_id && <EndButton id={r.assignment_id} who={`${r.name} با ${doctor!.name}`} />}
                        </li>
                    ))}
                </ul>
            ) : <p className="text-[13px] text-muted">هنوز دستیاری به این پزشک اختصاص نیافته است.</p>}
            {adding && doctor && <AddAssistant doctor={doctor} choices={free} onClose={() => setAdding(false)} />}
        </Card>
    );
}

function AddAssistant({ doctor, choices, onClose }: { doctor: Named; choices: Named[]; onClose: () => void }) {
    const form = useForm({ assistant_id: choices[0]!.id });
    return (
        <Modal open onClose={onClose} title={`اختصاص دستیار به ${doctor.name}`}>
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); form.post(route('knowledge.assign', doctor.id), { preserveScroll: true, onSuccess: onClose }); }}>
                <Field label="دستیار" error={form.errors.assistant_id} hint="اختصاص منتظر خواندن نمی‌ماند؛ موارد ضروری در «کارهای من» دستیار می‌آید و پیشرفتش همین‌جا دیده می‌شود.">
                    <select className="input" value={form.data.assistant_id} onChange={(e) => form.setData('assistant_id', Number(e.target.value))}>{choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                </Field>
                <div className="flex gap-2">
                    <button type="submit" className="btn-primary" disabled={form.processing}>اختصاص</button>
                    <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                </div>
            </form>
        </Modal>
    );
}

const KIND_CHOICES = [
    { value: 'must' as const, label: 'باید', hint: 'همیشه انجام شود' },
    { value: 'must_not' as const, label: 'نباید', hint: 'هرگز انجام نشود' },
    { value: 'note' as const, label: 'نکته', hint: 'روش، متریال، ویدیو' },
];

function ItemForm({ editing, doctorId, materialKinds, services, onClose }: { editing: Editing; doctorId: number | null; materialKinds: Named[]; services: Named[]; onClose: () => void }) {
    const it = editing.item;
    const form = useForm({
        doctor_id: doctorId ?? '',
        kind: editing.kind,
        title: it?.title ?? '',
        why: it?.why ?? '',
        body: it?.body ?? '',
        link_url: it?.link_url ?? '',
        material_kind_id: it?.material_kind?.id ?? '',
        service_id: it?.service?.id ?? '',
        is_essential: it?.is_essential ?? false,
        minor: false,
    });
    const card = form.data.kind !== 'note';
    const submit = () => {
        const opts = { preserveScroll: true, onSuccess: onClose };
        if (it) form.put(route('knowledge.items.update', it.id), opts);
        else form.post(route('knowledge.items.store'), opts);
    };
    const remove = () => it && window.confirm(`«${it.title}» از دانشنامه برداشته شود؟`) && router.delete(route('knowledge.items.destroy', it.id), { preserveScroll: true, onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title={it ? 'ویرایش' : card ? (form.data.kind === 'must' ? 'باید تازه' : 'نباید تازه') : 'نکتهٔ تازه'}>
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                {it && it.kind !== 'note' && <ChoiceCards options={KIND_CHOICES.slice(0, 2)} value={form.data.kind} onChange={(v: Kind) => form.setData('kind', v)} columns={2} size="sm" />}
                {form.errors.kind && <p className="text-[13px] text-bad">{form.errors.kind}</p>}
                <Field label={card ? 'یک جملهٔ کوتاه' : 'عنوان'} error={form.errors.title} hint={card ? (form.data.kind === 'must' ? 'مثل «کلاه و ماسک در اتاق درمان».' : 'مثل «جلوی بیمار از هزینه حرف نزنید».') : 'مثل «بستن رابردم» یا «قالب‌گیری با آلژینات».'}>
                    <input className="input" value={form.data.title} maxLength={200} onChange={(e) => form.setData('title', e.target.value)} />
                </Field>
                {card ? (
                    <Field label="چرا (اختیاری)" error={form.errors.why} hint="قانونی که دلیلش معلوم باشد بهتر رعایت می‌شود.">
                        <input className="input" value={form.data.why} maxLength={300} onChange={(e) => form.setData('why', e.target.value)} />
                    </Field>
                ) : (
                    <>
                        <Field label="متن" error={form.errors.body}><textarea className="input min-h-28" value={form.data.body} onChange={(e) => form.setData('body', e.target.value)} /></Field>
                        <Field label="لینک ویدیو یا صفحه (اختیاری)" error={form.errors.link_url} hint="آپارات، یوتیوب یا هر نشانی دیگر؛ عکس و PDF را پس از ذخیره اضافه کنید.">
                            <input className="input ltr" inputMode="url" placeholder="https://" value={form.data.link_url} onChange={(e) => form.setData('link_url', e.target.value)} />
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="دربارهٔ کدام ماده" error={form.errors.material_kind_id}>
                                <select className="input" value={form.data.material_kind_id} onChange={(e) => form.setData('material_kind_id', e.target.value === '' ? '' : Number(e.target.value))}>
                                    <option value="">—</option>
                                    {materialKinds.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                                </select>
                            </Field>
                            <Field label="دربارهٔ کدام درمان" error={form.errors.service_id}>
                                <select className="input" value={form.data.service_id} onChange={(e) => form.setData('service_id', e.target.value === '' ? '' : Number(e.target.value))}>
                                    <option value="">—</option>
                                    {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                                </select>
                            </Field>
                        </div>
                        <Toggle checked={form.data.is_essential} onChange={(v) => form.setData('is_essential', v)} label="ضروری: دستیار پیش از کار باید بخواند و تأیید کند" />
                    </>
                )}
                {it && <Toggle checked={form.data.minor} onChange={(v) => form.setData('minor', v)} label="فقط اصلاح نوشتاری؛ خوانندگان دوباره تأیید نکنند" />}
                <div className="flex flex-wrap gap-2">
                    <button type="submit" className="btn-primary" disabled={form.processing}>ذخیره</button>
                    <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                    {it && <button type="button" className="btn-ghost ms-auto text-bad" onClick={remove}><Trash2 size={15} />حذف</button>}
                </div>
            </form>
        </Modal>
    );
}
