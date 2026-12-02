/**
 * «توصیه‌ها» on the treatment page (decisions/0289, owner's decision 2026-11-09): the treatment's advice texts, each
 * with its «در اپ» and «پیامک» switches, the treatment's link to the patient app («به اپ بیمار وصل شود» with the
 * app's treatment type), and, on «بعد از جلسه», the advice each session proposes after it (decisions/0296).
 *
 * Rules: everything here saves at once (the server's services.app_link, services.advice.*, services.visit_advice),
 * unlike the treatment's versioned parts, which wait for the publish; the page says so. «در اپ» shows only
 * while the treatment is connected; «پیامک» shows how many parts the text takes, since every part is paid.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, ChoiceCards, Field, Modal, Toggle } from '@/Components/ui';
import { ask } from '@/lib/confirm';
import { faNum } from '@/lib/format';
import { Pencil, Plus, Trash2 } from '@/lib/icons';
import { smsParts } from './smsParts';

/** One advice text as domain/services/treatmentAdvice.ts sends it. */
export interface AdviceItem { id: number; title: string; body: string; in_app: boolean; sms: boolean }

/** The treatment's advice view (treatmentAdvice.ts `treatmentAdviceOf`). */
export interface TreatmentAdviceData {
    app_type: string | null;
    app_types: Array<{ value: string; label: string }>;
    items: AdviceItem[];
    /** Each visit's (appointment type code's) advice ids in order. */
    visits: Record<string, number[]>;
}

/** The card on «بعد از جلسه»: the app link and the advice list with its editor. */
export default function TreatmentAdvice({ serviceId, advice, visitNames }: { serviceId: number; advice: TreatmentAdviceData; visitNames: Record<string, string> }) {
    const [editing, setEditing] = useState<AdviceItem | 'new' | null>(null);
    const connected = !!advice.app_type;
    const remove = async (a: AdviceItem) => {
        if (await ask(`توصیهٔ «${a.title}» حذف شود؟ جلسه‌هایی که آن را فرستاده‌اند متنشان را نگه می‌دارند.`, { ok: 'حذف', danger: true })) router.delete(route('services.advice.destroy', [serviceId, a.id]), { preserveScroll: true, preserveState: true });
    };
    const usedIn = (id: number) => Object.entries(advice.visits).filter(([, ids]) => ids.includes(id)).map(([code]) => visitNames[code] ?? code);
    return (
        <Card title="توصیه‌ها" actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => setEditing('new')}><Plus size={16} />توصیهٔ تازه</button>} padded={false}>
            <div className="grid gap-3 px-4 py-3 sm:px-5">
                <p className="text-[13px] text-muted">متن‌هایی که بیمار بعد از جلسه می‌گیرد؛ پایین همین صفحه برای هر جلسه انتخاب می‌کنید کدام‌ها پیشنهاد شود و پزشک در پایان جلسه می‌فرستد. همین حالا ذخیره می‌شود.</p>
                <AppLink serviceId={serviceId} advice={advice} />
            </div>
            {advice.items.length ? (
                <ul className="divide-y divide-line border-t border-line">
                    {advice.items.map((a) => (
                        <li key={a.id} className="flex items-start gap-2 px-4 py-3 sm:px-5">
                            <div className="min-w-0 flex-1">
                                <p className="flex flex-wrap items-center gap-1.5 font-medium">
                                    {a.title}
                                    {a.in_app && connected && <Badge tone="brand">در اپ</Badge>}
                                    {a.sms && <Badge tone="gray">پیامک</Badge>}
                                </p>
                                <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-[13px] text-muted">{a.body}</p>
                                {usedIn(a.id).length > 0 && <p className="mt-1 text-[12px] text-faint">بعد از: {usedIn(a.id).join('، ')}</p>}
                            </div>
                            <button type="button" className="btn-ghost min-h-10 min-w-10 px-2" aria-label={`ویرایش ${a.title}`} onClick={() => setEditing(a)}><Pencil size={16} /></button>
                            <button type="button" className="btn-ghost min-h-10 min-w-10 px-2 text-bad" aria-label={`حذف ${a.title}`} onClick={() => remove(a)}><Trash2 size={16} /></button>
                        </li>
                    ))}
                </ul>
            ) : <p className="border-t border-line px-4 py-3 text-[13px] text-muted sm:px-5">این درمان هنوز توصیه‌ای ندارد؛ مثلاً «مراقبت بعد از کشیدن دندان».</p>}
            {editing && <AdviceEditor serviceId={serviceId} editing={editing} connected={connected} onClose={() => setEditing(null)} />}
        </Card>
    );
}

/** «به اپ بیمار وصل شود» and, when on, the app's treatment type; the app shows its «درمان» section by it. */
function AppLink({ serviceId, advice }: { serviceId: number; advice: TreatmentAdviceData }) {
    const [on, setOn] = useState(!!advice.app_type);
    const save = (app_treatment_type: string | null) => router.put(route('services.app_link', serviceId), { app_treatment_type }, { preserveScroll: true, preserveState: true });
    const toggle = (v: boolean) => {
        setOn(v);
        if (!v && advice.app_type) save(null);
    };
    return (
        <div className="grid gap-2 rounded-xl border border-line p-3">
            <Toggle checked={on} onChange={toggle} label="به اپ بیمار وصل شود" />
            {on && (
                <>
                    <ChoiceCards size="sm" columns={4} label="نوع درمان در اپ" value={advice.app_type} onChange={(v) => save(v)} options={advice.app_types} />
                    <p className="text-[12px] text-muted">اپ بخش «درمان» را با این نوع نشان می‌دهد و بیمار این درمان هنگام فعال شدن اپ همین نوع را می‌گیرد. توصیه‌های «در اپ» در فهرست دستورهای بیمار در اپ می‌مانند.</p>
                </>
            )}
        </div>
    );
}

/** Add or change one advice: its title, text and switches. */
function AdviceEditor({ serviceId, editing, connected, onClose }: { serviceId: number; editing: AdviceItem | 'new'; connected: boolean; onClose: () => void }) {
    const start = editing === 'new' ? { title: '', body: '', in_app: connected, sms: !connected } : editing;
    const [data, setData] = useState({ title: start.title, body: start.body, in_app: start.in_app, sms: start.sms });
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const save = () => {
        const options = { preserveScroll: true, preserveState: true, onStart: () => setBusy(true), onFinish: () => setBusy(false), onSuccess: onClose, onError: (e: Record<string, string>) => setErrors(e) };
        if (editing === 'new') router.post(route('services.advice.store', serviceId), data, options);
        else router.put(route('services.advice.update', [serviceId, editing.id]), data, options);
    };
    const parts = smsParts(`${data.title}\n${data.body}`);
    return (
        <Modal open onClose={onClose} title={editing === 'new' ? 'توصیهٔ تازه' : 'ویرایش توصیه'}>
            <div className="grid gap-4">
                <Field label="عنوان" error={errors.title}>
                    <input className="input" maxLength={120} value={data.title} onChange={(e) => setData({ ...data, title: e.target.value })} />
                </Field>
                <Field label="متن توصیه" error={errors.body}>
                    <textarea className="input min-h-28" maxLength={4000} value={data.body} placeholder="همان‌طور که بیمار باید بخواند" onChange={(e) => setData({ ...data, body: e.target.value })} />
                </Field>
                <div className="grid gap-2">
                    {connected ? <Toggle checked={data.in_app} onChange={(v) => setData({ ...data, in_app: v })} label="در اپ: در فهرست دستورهای بیمار در اپ می‌ماند" /> : <p className="text-[12px] text-muted">«در اپ» وقتی پیدا می‌شود که درمان به اپ بیمار وصل باشد.</p>}
                    <Toggle checked={data.sms} onChange={(v) => setData({ ...data, sms: v })} label="پیامک: یک بار بعد از جلسه فرستاده می‌شود" />
                    {data.sms && parts > 1 && <p className="text-[12px] text-warn">این متن حدود {faNum(parts)} پیامک می‌شود و هر بخش جدا از کیف پول کم می‌شود.</p>}
                </div>
                {errors._ && <p className="text-[13px] text-bad">{errors._}</p>}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={busy} onClick={save}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}

/** One session on «بعد از جلسه» (decisions/0296): the advice its visit proposes, and its picker. */
export function VisitAdvice({ serviceId, visit, advice }: { serviceId: number; visit: string; advice: TreatmentAdviceData }) {
    const [picking, setPicking] = useState(false);
    const chosen = (advice.visits[visit] ?? []).map((id) => advice.items.find((a) => a.id === id)).filter((a): a is AdviceItem => !!a);
    return (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-[13px]">
            <span className="text-muted">پیشنهاد:</span>
            {chosen.length ? chosen.map((a) => <Badge key={a.id} tone="brand">{a.title}</Badge>) : <span className="text-faint">توصیه‌ای ندارد</span>}
            {advice.items.length > 0 && <button type="button" className="flex min-h-10 items-center gap-1 text-[12px] text-brand-700 hover:underline" onClick={() => setPicking(true)}><Pencil size={14} />انتخاب توصیه‌ها</button>}
            {picking && <VisitAdvicePicker serviceId={serviceId} visit={visit} advice={advice} initial={chosen.map((a) => a.id)} onClose={() => setPicking(false)} />}
        </div>
    );
}

function VisitAdvicePicker({ serviceId, visit, advice, initial, onClose }: { serviceId: number; visit: string; advice: TreatmentAdviceData; initial: number[]; onClose: () => void }) {
    const [ids, setIds] = useState<number[]>(initial);
    const [busy, setBusy] = useState(false);
    const toggle = (id: number) => setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    const save = () => router.put(route('services.visit_advice', serviceId), { visit, advice_ids: ids }, { preserveScroll: true, preserveState: true, onStart: () => setBusy(true), onFinish: () => setBusy(false), onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title="توصیه‌های بعد از این جلسه">
            <p className="text-[13px] text-muted">در پایان این جلسه آماده‌اند؛ پزشک می‌تواند همان را بفرستد، متن را برای همان بیمار عوض کند، توصیهٔ دیگری بیفزاید یا بردارد.</p>
            <ul className="mt-3 grid gap-2">
                {advice.items.map((a) => (
                    <li key={a.id}>
                        <label className="flex min-h-10 items-center gap-2">
                            <input type="checkbox" className="size-4" checked={ids.includes(a.id)} onChange={() => toggle(a.id)} />
                            <span>{a.title}</span>
                        </label>
                    </li>
                ))}
            </ul>
            <div className="mt-4 flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                <button type="button" className="btn-primary" disabled={busy} onClick={save}>ذخیره</button>
            </div>
        </Modal>
    );
}
