/**
 * Settings → «متن قرارداد و رضایت‌نامه» (phase 4.4, decisions/0076): the clinic's own wording of the
 * treatment contract's terms, the consent and the treatment plan (decisions/0173), one term per line. Each save is a new version; a page
 * already signed keeps the wording it showed, so editing here never changes a signed document.
 */
import { useForm } from '@inertiajs/react';
import { useRef, useState } from 'react';
import { Badge, Card, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Check, Pencil, Plus } from '@/lib/icons';
import UsedIn, { type UsedInMap } from '@/Components/services/UsedIn';

interface Text { code: string; label: string; body: string; version: number }

function TextCard({ text }: { text: Text }) {
    const form = useForm({ code: text.code, body: text.body });
    const save = () => form.put(route('settings.document_texts.update'), { preserveScroll: true });
    return (
        <Card title={text.label} actions={<span className="text-[12px] text-muted">{text.version ? `نسخهٔ ${text.version.toLocaleString('fa-IR')}` : 'متن پیش‌فرض'}</span>}>
            <div className="grid gap-3">
                <Field label="بندها (هر خط یک بند)" error={form.errors.body}>
                    <textarea className="input min-h-56 leading-7" value={form.data.body} onChange={(e) => form.setData('body', e.target.value)} />
                </Field>
                <div className="flex justify-end">
                    <button type="button" className="btn-primary" disabled={form.processing || form.data.body === text.body} onClick={save}><Check size={16} />ذخیره به‌عنوان نسخهٔ تازه</button>
                </div>
            </div>
        </Card>
    );
}

interface Clause { code: string; version: number; kind: 'contract' | 'consent'; title: string; body: string; condition: string; is_active: boolean }
interface Library { clauses: Clause[]; fields: Record<string, string>; conditions: Record<string, string>; kinds: Record<string, string>; used_in: UsedInMap }

/** A condition's words: the base list's, or «وقتی … در قیمت باشد» for a price item's key. */
const conditionLabel = (c: string, conditions: Record<string, string>) => conditions[c] ?? (c.startsWith('extra:') ? `خدمت جانبی «${c.slice(6)}» در پیشنهاد` : `سطح «${c.slice(6)}»`);

/**
 * «کتابخانهٔ بندها» (decisions/0187): clauses each treatment's contract or consent picks on its service
 * page. A field is inserted from the chips, never typed, so the page prints only fields chosen here.
 */
function ClauseLibrary({ clauses, fields, conditions, kinds, used_in }: Library) {
    const [editing, setEditing] = useState<Clause | 'new' | null>(null);
    const form = useForm({ code: null as string | null, kind: 'contract', title: '', body: '', condition: 'always', is_active: true });
    const body = useRef<HTMLTextAreaElement>(null);
    const open = (c: Clause | 'new') => {
        form.clearErrors();
        form.setData(c === 'new' ? { code: null, kind: 'contract', title: '', body: '', condition: 'always', is_active: true } : { code: c.code, kind: c.kind, title: c.title, body: c.body, condition: c.condition, is_active: c.is_active });
        setEditing(c);
    };
    const insert = (key: string) => {
        const el = body.current;
        const at = el?.selectionStart ?? form.data.body.length;
        form.setData('body', `${form.data.body.slice(0, at)}{{${key}}}${form.data.body.slice(at)}`);
    };
    return (
        <Card title="کتابخانهٔ بندها" actions={<button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => open('new')}><Plus size={16} />بند تازه</button>} padded={false}>
            <p className="px-4 pt-3 text-[13px] text-muted">هر درمان در تب «نامه و قرارداد» صفحهٔ خودش بندهای قرارداد و رضایت‌نامه‌اش را از این فهرست برمی‌دارد. خدمتی که بندی برنداشته، متن‌های بالا را چاپ می‌کند.</p>
            {clauses.length ? (
                <ul className="divide-y divide-line">
                    {clauses.map((c) => (
                        <li key={c.code} className={`flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px] ${c.is_active ? '' : 'opacity-60'}`}>
                            <span className="min-w-0 flex-1">
                                <span className="font-medium">{c.title}</span> <Badge>{kinds[c.kind]}</Badge>
                                <span className="block text-[12px] text-faint">{conditionLabel(c.condition, conditions)} · نسخهٔ {c.version.toLocaleString('fa-IR')}{c.is_active ? '' : ' · خاموش'}</span>
                                <UsedIn refs={used_in[c.code]} tab="letters" />
                            </span>
                            <button type="button" className="btn-ghost min-h-9 px-2" aria-label={`ویرایش ${c.title}`} onClick={() => open(c)}><Pencil size={16} /></button>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="px-5 py-6 text-center text-[13px] text-muted">هنوز بندی ننوشته‌اید.</p>
            )}
            <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'بند تازه' : 'ویرایش بند'} wide>
                <div className="grid gap-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="عنوان" error={form.errors.title}><input className="input" value={form.data.title} onChange={(e) => form.setData('title', e.target.value)} placeholder="مثلاً هزینهٔ مینی‌اسکرو" /></Field>
                        <Field label="برای" error={form.errors.kind}>
                            <select className="input" value={form.data.kind} onChange={(e) => form.setData('kind', e.target.value)}>{Object.entries(kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                        </Field>
                    </div>
                    <Field label="کِی چاپ شود" error={form.errors.condition} hint="برای خدمت جانبی یا سطح خاص، کلید آن را به شکل extra:کلید یا level:کلید بنویسید.">
                        <input className="input ltr" list="clause-conditions" value={form.data.condition} onChange={(e) => form.setData('condition', e.target.value.trim())} />
                        <datalist id="clause-conditions">{Object.entries(conditions).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</datalist>
                    </Field>
                    <Field label="متن بند" error={form.errors.body}>
                        <textarea ref={body} className="input min-h-36 leading-7" value={form.data.body} onChange={(e) => form.setData('body', e.target.value)} />
                    </Field>
                    <div className="flex flex-wrap gap-1.5" aria-label="افزودن فیلد">
                        {Object.entries(fields).map(([k, l]) => <button key={k} type="button" className="rounded-full border border-line px-2.5 py-1 text-[12px] hover:bg-canvas" onClick={() => insert(k)}>+ {l}</button>)}
                    </div>
                    <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="در سندهای تازه چاپ شود" />
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing || !form.data.title.trim() || form.data.body.trim().length < 10} onClick={() => form.put(route('settings.contract_clauses.update'), { preserveScroll: true, onSuccess: () => setEditing(null) })}><Check size={16} />ذخیره</button>
                    </div>
                </div>
            </Modal>
        </Card>
    );
}

export default function DocumentTexts({ texts, ...library }: { texts: Text[] } & Library) {
    return (
        <AppLayout title="متن قرارداد و رضایت‌نامه">
            <PageHeader
                title="متن قرارداد و رضایت‌نامه"
                subtitle="بندهایی که در قرارداد درمان و رضایت‌نامه چاپ می‌شوند و بیمار با کد پیامکی امضا می‌کند. هر ذخیره نسخهٔ تازه‌ای است؛ سندهای امضاشده با همان متنی که امضا شدند می‌مانند."
            />
            <div className="grid gap-4">
                <ClauseLibrary {...library} />
                {texts.map((t) => <TextCard key={`${t.code}:${t.version}`} text={t} />)}
            </div>
        </AppLayout>
    );
}
