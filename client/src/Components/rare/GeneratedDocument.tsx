/**
 * «ساخت سند» (phase 3.9, decisions/0072): a person picks a template and the record it is written
 * from, reads the page exactly as it will be issued, and confirms. The issued page is locked; a later
 * issue (after the record changed) names the one it replaces, and both stay. The preview is shown in
 * a sandboxed frame, the way the issued page is served.
 *
 * A contract, a consent or an addendum (phase 4.4, decisions/0076) is not issued by a click: a
 * six-digit code goes by SMS to the patient or a guardian, and the page is issued only with that code;
 * or, as the clinic's `signature.method` allows, the signer draws the signature on the clinic's tablet
 * (decisions/0332). An addendum's own text is written here and shown in the preview before it is signed.
 */
import { router } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import { ChoiceCards, Field, Modal } from '@/Components/ui';
import { getJson, JsonError, postJson } from '@/lib/http';
import { Check, Loader2, Send } from '@/lib/icons';
import TabletSign from './TabletSign';

interface Option { code: string; label: string; source: 'treatment' | 'payment' | 'document'; signed: boolean; needs_text: boolean; records: Array<{ id: number; label: string }> }
interface Signer { key: string; label: string; mobile: boolean }
type Method = 'both' | 'sms' | 'tablet';

const SOURCE_LABELS: Record<Option['source'], string> = { treatment: 'درمان', payment: 'پرداخت', document: 'قرارداد' };

const firstError = (e: unknown, fallback: string) => (e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : fallback);

/** What a new issue starts from: a template and record, and the earlier issue it replaces. */
export interface Reissue { code: string; source_id: number; supersedes_id: number }

/**
 * `preset`: the template and record to start from, still changeable (a treatment stage's «صدور طرح درمان» or «صدور
 * قرارداد», decisions/0297); `reissue`: a new issue of an earlier page, fixed.
 */
export default function GeneratedDocument({ patientId, reissue, preset = null, onClose }: { patientId: number; reissue: Reissue | null; preset?: { code: string; source_id: number } | null; onClose: () => void }) {
    const [options, setOptions] = useState<Option[] | null>(null);
    const [signers, setSigners] = useState<Signer[]>([]);
    // Under 18 the code goes to a guardian only (decisions/0173).
    const [minor, setMinor] = useState(false);
    const [text, setText] = useState('');
    const [signer, setSigner] = useState('');
    const [sent, setSent] = useState<{ id: number; sent_to: string } | null>(null);
    const [code, setSignCode] = useState('');
    const [method, setMethod] = useState<Method>('both');
    const [way, setWay] = useState<'sms' | 'tablet'>('sms');
    const [drawing, setDrawing] = useState('');
    const start = reissue ?? preset;
    const [templateCode, setTemplateCode] = useState(start?.code ?? '');
    const [sourceId, setSourceId] = useState(start ? String(start.source_id) : '');
    const [html, setHtml] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const template = options?.find((o) => o.code === templateCode);
    const needsText = !!template?.needs_text;

    useEffect(() => {
        getJson<{ templates: Option[]; signers: Signer[]; minor?: boolean; method?: Method }>(route('patients.generated.options', patientId)).then((r) => {
            setOptions(r.templates);
            setSigners(r.signers);
            setMinor(!!r.minor);
            const m = r.method ?? 'sms';
            setMethod(m);
            // Where a code can reach nobody, the tablet is the way (if the clinic allows it).
            const startWay = m === 'tablet' || (m === 'both' && !r.signers.some((x) => x.mobile)) ? 'tablet' : 'sms';
            setWay(startWay);
            setSigner((startWay === 'sms' ? r.signers.find((x) => x.mobile) : r.signers[0])?.key ?? '');
        }, () => setError('فهرست سندها خوانده نشد.'));
    }, [patientId]);

    // The preview follows the choice (and an addendum's text, after a pause), so what is confirmed or
    // signed is what was read. A changed page voids a code already sent for the old one.
    useEffect(() => {
        setHtml(null);
        setError(null);
        setSent(null);
        setDrawing('');
        if (!templateCode || !sourceId || (needsText && text.trim().length < 10)) return;
        let stale = false;
        const timer = setTimeout(() => {
            postJson<{ html: string }>(route('patients.generated.preview', patientId), { template: templateCode, source_id: Number(sourceId), text })
                .then((r) => !stale && setHtml(r.html), (e) => !stale && setError(firstError(e, 'پیش‌نمایش ساخته نشد.')));
        }, needsText ? 500 : 0);
        return () => {
            stale = true;
            clearTimeout(timer);
        };
    }, [patientId, templateCode, sourceId, needsText, text]);

    const issue = () => {
        setBusy(true);
        router.post(route('patients.generated.store', patientId), { template: templateCode, source_id: Number(sourceId), supersedes_id: reissue?.supersedes_id ?? null }, {
            preserveScroll: true,
            onSuccess: onClose,
            onError: (e) => setError(Object.values(e)[0] ?? 'ثبت نشد.'),
            onFinish: () => setBusy(false),
        });
    };

    const sendCode = () => {
        setBusy(true);
        setError(null);
        postJson<{ id: number; sent_to: string }>(route('patients.signatures.store', patientId), { template: templateCode, source_id: Number(sourceId), text, signer })
            .then((r) => {
                setSent(r);
                setSignCode('');
            }, (e) => setError(firstError(e, 'کد فرستاده نشد.')))
            .finally(() => setBusy(false));
    };

    const confirmCode = () => {
        if (!sent) return;
        setBusy(true);
        router.post(route('signatures.confirm', sent.id), { code }, {
            preserveScroll: true,
            onSuccess: onClose,
            onError: (e) => setError(Object.values(e)[0] ?? 'امضا ثبت نشد.'),
            onFinish: () => setBusy(false),
        });
    };

    const signOnTablet = () => {
        setBusy(true);
        setError(null);
        router.post(route('patients.signatures.tablet', patientId), { template: templateCode, source_id: Number(sourceId), text, signer, drawing }, {
            preserveScroll: true,
            onSuccess: onClose,
            onError: (e) => setError(Object.values(e)[0] ?? 'امضا ثبت نشد.'),
            onFinish: () => setBusy(false),
        });
    };
    const chooseWay = (w: 'sms' | 'tablet') => {
        setWay(w);
        setSent(null);
        if (w === 'sms' && !signers.find((x) => x.key === signer)?.mobile) setSigner(signers.find((x) => x.mobile)?.key ?? '');
    };
    const reachable = signers.filter((x) => x.mobile);

    return (
        <Modal open onClose={onClose} title={reissue ? 'صدور نسخهٔ تازه' : 'ساخت سند'} wide>
            <div className="grid gap-3">
                {!options ? <p className="flex items-center gap-2 text-muted"><Loader2 size={16} className="animate-spin" />در حال خواندن…</p> : (
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="سند">
                            <select className="input" value={templateCode} disabled={!!reissue} onChange={(e) => { setTemplateCode(e.target.value); setSourceId(''); setText(''); }}>
                                <option value="">انتخاب کنید</option>
                                {options.map((o) => <option key={o.code} value={o.code} disabled={!o.records.length}>{o.label}{!o.records.length && ' (موردی نیست)'}</option>)}
                            </select>
                        </Field>
                        {template && (
                            <Field label={SOURCE_LABELS[template.source]}>
                                <select className="input" value={sourceId} disabled={!!reissue} onChange={(e) => setSourceId(e.target.value)}>
                                    <option value="">انتخاب کنید</option>
                                    {template.records.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                                </select>
                            </Field>
                        )}
                    </div>
                )}
                {needsText && (
                    <Field label="متن الحاقیه" hint="هر خط یک بند. قرارداد امضاشده تغییر نمی‌کند؛ این متن سند جداگانه‌ای است که به آن اشاره می‌کند.">
                        <textarea className="input min-h-28 leading-7" value={text} onChange={(e) => setText(e.target.value)} />
                    </Field>
                )}
                {error && <p className="text-[13px] text-bad">{error}</p>}
                {html && <iframe title="پیش‌نمایش سند" sandbox="" srcDoc={html} className="h-[60vh] w-full rounded-xl border border-line bg-white" />}
                {template?.signed ? (
                    <div className="grid gap-3 rounded-xl border border-line p-3">
                        {minor && <p className="text-[13px] text-muted">بیمار زیر ۱۸ سال است؛ ولی او امضا می‌کند.</p>}
                        {method === 'both' && (
                            <ChoiceCards columns={2} size="sm" label="روش امضا" value={way} onChange={chooseWay}
                                options={[{ value: 'sms', label: 'کد پیامکی' }, { value: 'tablet', label: 'امضا روی تبلت مطب' }]} />
                        )}
                        {way === 'sms' ? (
                            <>
                                {!reachable.length ? <p className="text-[13px] text-bad">{minor ? 'برای ولی بیمار شمارهٔ همراهی ثبت نشده است؛ اول ولی را در «همراه و سرپرست» با شماره‌اش ثبت کنید.' : 'برای بیمار یا ولی او شمارهٔ همراهی ثبت نشده است؛ اول شماره را در پرونده بنویسید.'}{method === 'both' && ' یا روی تبلت مطب امضا کنید.'}</p> : (
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        <Field label="کد امضا برای">
                                            <select className="input" value={signer} onChange={(e) => { setSigner(e.target.value); setSent(null); }}>
                                                {reachable.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                                            </select>
                                        </Field>
                                        {sent && (
                                            <Field label={`کدی که به ${sent.sent_to} رفت`}>
                                                <input className="input text-center tracking-[0.4em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setSignCode(e.target.value)} />
                                            </Field>
                                        )}
                                    </div>
                                )}
                                <p className="text-[12px] text-muted">بیمار متن بالا را می‌خواند و کدی را که با پیامک گرفته می‌گوید. با ثبت کد، سند با امضای پیامکی در «مدارک» بیمار و اپلیکیشن او ثبت می‌شود و تغییر نمی‌کند. کد ۱۵ دقیقه اعتبار دارد.</p>
                                <div className="flex justify-end gap-2">
                                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                                    <button type="button" className={sent ? 'btn-secondary' : 'btn-primary'} disabled={!html || !signer || busy} onClick={sendCode}><Send size={16} />{sent ? 'ارسال دوباره' : 'ارسال کد امضا'}</button>
                                    {sent && <button type="button" className="btn-primary" disabled={code.trim().length < 6 || busy} onClick={confirmCode}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}تأیید امضا</button>}
                                </div>
                            </>
                        ) : (
                            <TabletSign signers={signers} signer={signer} onSigner={setSigner} drawing={drawing} onDrawing={setDrawing} canSign={!!html && !busy} busy={busy} onSign={signOnTablet} onClose={onClose} />
                        )}
                    </div>
                ) : (
                    <>
                        <p className="text-[12px] text-muted">پس از ثبت، سند در «مدارک» بیمار می‌ماند و تغییر نمی‌کند. اگر پرونده عوض شد، نسخهٔ تازه بسازید؛ نسخهٔ قبلی هم نگه داشته می‌شود.</p>
                        <div className="flex justify-end gap-2">
                            <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                            <button type="button" className="btn-primary" disabled={!html || busy} onClick={issue}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}ثبت در پرونده</button>
                        </div>
                    </>
                )}
            </div>
        </Modal>
    );
}
