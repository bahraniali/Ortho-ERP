/**
 * «توصیه‌های بعد از ویزیت» on the session page (decisions/0289, owner's decision 2026-11-09): the advice the visit
 * proposes is ready at the end of the visit; the doctor sends it as is, edits the text for this patient, adds
 * another advice of the treatment or removes one, and the signature sends it — into the patient app's list
 * («در اپ») and/or by SMS («پیامک»). After the signature the card shows what was sent and how each channel went.
 *
 * Rules: an edit is saved with «ذخیرهٔ توصیه‌ها» (sessions.advice.update), or by the signature itself: an unsaved list
 * is handed up through `onPending` and travels with «امضا», which saves it before sending (decisions/0295; the old
 * text used to go by SMS when the doctor signed without saving); «در اپ» is offered only when the patient is in the app and the treatment is connected; «پیامک» shows how
 * many parts the text takes, since each part is paid from the clinic's wallet.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, Toggle } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { Check, Trash2 } from '@/lib/icons';
import type { AdviceItem } from './TreatmentAdvice';
import { smsParts } from './smsParts';

/** One advice on the session (domain/clinical/visitAdvice.ts `SessionAdviceItem`). */
interface Item {
    advice_id: number | null;
    title: string;
    body: string;
    in_app: boolean;
    sms: boolean;
    app_result: string | null;
    sms_status: string | null;
}

/** One advice as the server saves it (sessions.advice.update and the signature's `advice`). */
export type AdviceToSave = Pick<Item, 'advice_id' | 'title' | 'body' | 'in_app' | 'sms'>;

/** The card's data (visitAdvice.ts `sessionAdviceView`). */
export interface SessionAdviceData {
    editable: boolean;
    sent: boolean;
    items: Item[];
    choices: AdviceItem[];
    can_app: boolean;
    can_sms: boolean;
    sms_prefix: string;
}

const APP_RESULTS: Record<string, { label: string; tone: 'ok' | 'warn' | 'gray' }> = {
    sent: { label: 'در اپ: رسید', tone: 'ok' },
    pending: { label: 'در اپ: در حال ارسال', tone: 'gray' },
    failed: { label: 'در اپ: نرسید', tone: 'warn' },
    full: { label: 'در اپ: فهرست دستورها پر بود', tone: 'warn' },
};
const SMS_RESULTS: Record<string, { label: string; tone: 'ok' | 'warn' | 'gray' }> = {
    queued: { label: 'پیامک: در صف', tone: 'gray' },
    sending: { label: 'پیامک: در حال ارسال', tone: 'gray' },
    sent: { label: 'پیامک: فرستاده شد', tone: 'ok' },
    failed: { label: 'پیامک: نرسید', tone: 'warn' },
    skipped: { label: 'پیامک: شماره ندارد', tone: 'warn' },
    stale: { label: 'پیامک: دیر شد و فرستاده نشد', tone: 'warn' },
    no_wallet: { label: 'پیامک: کیف پول مطب وصل نیست', tone: 'warn' },
    no_mobile: { label: 'پیامک: بیمار موبایل ندارد', tone: 'warn' },
};

/**
 * Inputs: the session, its advice card and `onPending`, told the list whenever it differs from what is saved
 * (null once saved), so the signature can carry it.
 */
export default function SessionAdvice({ sessionId, advice, onPending }: { sessionId: number; advice: SessionAdviceData; onPending?: (items: AdviceToSave[] | null) => void }) {
    return (
        <Card title="توصیه‌های بعد از ویزیت">
            {advice.editable ? <Editor sessionId={sessionId} advice={advice} onPending={onPending} /> : <Sent advice={advice} />}
        </Card>
    );
}

/** After the signature (or while an amendment is open): what went, and how. */
function Sent({ advice }: { advice: SessionAdviceData }) {
    if (!advice.items.length) return <p className="text-[13px] text-muted">{advice.sent ? 'توصیه‌ای فرستاده نشد.' : 'توصیه‌ای برای فرستادن نیست.'}</p>;
    return (
        <ul className="grid gap-3">
            {advice.items.map((x, i) => (
                <li key={i} className="grid gap-1 text-[13px]">
                    <p className="font-medium">{x.title}</p>
                    <p className="whitespace-pre-line text-muted">{x.body}</p>
                    {advice.sent && (
                        <p className="flex flex-wrap gap-1.5">
                            {x.app_result && APP_RESULTS[x.app_result] && <Badge tone={APP_RESULTS[x.app_result].tone}>{APP_RESULTS[x.app_result].label}</Badge>}
                            {x.sms && x.sms_status && SMS_RESULTS[x.sms_status] && <Badge tone={SMS_RESULTS[x.sms_status].tone}>{SMS_RESULTS[x.sms_status].label}</Badge>}
                            {!x.app_result && !x.sms && <Badge tone="gray">راهی برای فرستادن نداشت</Badge>}
                        </p>
                    )}
                </li>
            ))}
        </ul>
    );
}

/** Before the signature: the list to send, editable item by item, saved as a whole. */
function Editor({ sessionId, advice, onPending }: { sessionId: number; advice: SessionAdviceData; onPending?: (items: AdviceToSave[] | null) => void }) {
    const [list, setList] = useState<Item[]>(advice.items);
    const [dirty, setDirty] = useState(false);
    const [busy, setBusy] = useState(false);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const toSave = (items: Item[]): AdviceToSave[] => items.map(({ advice_id, title, body, in_app, sms }) => ({ advice_id, title, body, in_app, sms }));
    const change = (next: Item[]) => {
        setList(next);
        setDirty(true);
        onPending?.(toSave(next));
    };
    const update = (i: number, patch: Partial<Item>) => change(list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const add = (id: number) => {
        const a = advice.choices.find((c) => c.id === id);
        if (a) change([...list, { advice_id: a.id, title: a.title, body: a.body, in_app: a.in_app && advice.can_app, sms: a.sms, app_result: null, sms_status: null }]);
    };
    const save = () =>
        router.put(route('sessions.advice.update', sessionId), { items: toSave(list) }, {
            preserveScroll: true,
            onStart: () => setBusy(true),
            onFinish: () => setBusy(false),
            onSuccess: () => { setDirty(false); setErrors({}); onPending?.(null); },
            onError: (e) => setErrors(e as Record<string, string>),
        });
    const unused = advice.choices.filter((c) => !list.some((x) => x.advice_id === c.id));
    const firstError = Object.values(errors)[0];
    return (
        <div className="grid gap-4">
            <p className="text-[13px] text-muted">با امضای جلسه فرستاده می‌شود. {advice.can_app ? '«در اپ» به فهرست دستورهای بیمار در اپ اضافه می‌شود.' : 'بیمار اپ ندارد یا این درمان به اپ وصل نیست؛ فقط پیامک می‌رود.'}{!advice.can_sms && ' پیامک فرستاده نمی‌شود: کیف پول مطب وصل نیست یا بیمار موبایل ندارد.'}</p>
            {list.map((x, i) => {
                const parts = smsParts(`${advice.sms_prefix}${x.title}\n${x.body}`);
                return (
                    <section key={i} className="grid gap-2 rounded-xl border border-line p-3" aria-label={x.title || 'توصیه'}>
                        <div className="flex items-center gap-1">
                            <input className="input flex-1" aria-label="عنوان توصیه" maxLength={120} value={x.title} onChange={(e) => update(i, { title: e.target.value })} />
                            <button type="button" className="btn-ghost min-h-11 min-w-11 px-2 text-bad" aria-label={`برداشتن ${x.title}`} onClick={() => change(list.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                        </div>
                        <textarea className="input min-h-24" aria-label="متن توصیه برای این بیمار" maxLength={4000} value={x.body} onChange={(e) => update(i, { body: e.target.value })} />
                        <div className="flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
                            {advice.can_app && <Toggle checked={x.in_app} onChange={(v) => update(i, { in_app: v })} label="در اپ" />}
                            <Toggle checked={x.sms} onChange={(v) => update(i, { sms: v })} label="پیامک" />
                        </div>
                        {x.sms && parts > 1 && <p className="text-[12px] text-warn">حدود {faNum(parts)} پیامک می‌شود؛ هر بخش جدا از کیف پول کم می‌شود.</p>}
                        {!x.sms && !(x.in_app && advice.can_app) && <p className="text-[12px] text-faint">هیچ راهی روشن نیست؛ این توصیه فرستاده نمی‌شود.</p>}
                    </section>
                );
            })}
            {!list.length && <p className="text-[13px] text-muted">توصیه‌ای فرستاده نمی‌شود.</p>}
            <div className="flex flex-wrap items-center gap-2">
                {unused.length > 0 && (
                    <select className="input min-h-11 w-auto" aria-label="افزودن توصیهٔ دیگر" value="" onChange={(e) => add(Number(e.target.value))}>
                        <option value="">افزودن توصیهٔ دیگر…</option>
                        {unused.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                    </select>
                )}
                {dirty && <button type="button" className="btn-primary min-h-11" disabled={busy} onClick={save}><Check size={16} />ذخیرهٔ توصیه‌ها</button>}
            </div>
            {dirty && <p className="text-[12px] text-warn">تغییرها هنوز ذخیره نشده‌اند؛ با «امضا» همین متن ذخیره و فرستاده می‌شود.</p>}
            {firstError && <p role="alert" className="text-[13px] text-bad">{firstError}</p>}
        </div>
    );
}
