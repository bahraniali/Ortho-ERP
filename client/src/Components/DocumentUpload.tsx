/**
 * The two upload paths of phase 3.2 (decisions/0065): one slot per document a treatment asks for,
 * whose kind is known from the slot, and several files at once, each with a guessed kind the person
 * confirms. Both send the raw bytes to `patients.documents.upload`; the server files, fingerprints
 * and audits them (decisions/0064). A file the server refuses (a twin, a wrong type) is reported on its
 * own row and the others still go.
 */
import { router } from '@inertiajs/react';
import { useRef, useState } from 'react';
import { Field } from '@/Components/ui';
import { faDate, faNum } from '@/lib/format';
import { guessKind } from '@/lib/guessKind';
import { JsonError, uploadFile } from '@/lib/http';
import { ask } from '@/lib/confirm';
import { Check, CheckCircle2, Loader2, RefreshCw, Trash2, Upload } from '@/lib/icons';
import type { KindGroup } from '@/Components/PatientDocuments';

/** One kind a treatment asks for, as domain/patients/documentSlots.ts sends it. */
/** One kind a treatment asks for; `stale` documents are too old for this treatment (decisions/0197). */
export interface DocumentSlot { kind: string; label: string; required: boolean; have: number; stale?: number; newest?: { day: string; approximate: boolean } | null; requested_on?: string | null }

// DICOM radiographs and STL scans too (decisions/0119); the server checks the bytes either way.
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,.dcm,application/dicom,.stl,model/stl';

/** Send one file for a patient with its filing fields; resolves, or rejects with the server's words. */
export async function sendDocument(patientId: number, file: File, fields: Record<string, string>): Promise<void> {
    await uploadFile(`${route('patients.documents.upload', patientId)}?${new URLSearchParams(fields)}`, file);
}

/** The server's message for a failed upload, in Persian. */
export function uploadError(e: unknown): string {
    return e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'ارسال فایل ناموفق بود.';
}

/**
 * A treatment's document checklist: each kind it asks for, done or missing, with its own upload
 * button. The file goes under this treatment; its phase is guessed by the server from today.
 */
export function DocumentSlots({ patientId, treatmentId, slots, canAdd }: { patientId: number; treatmentId: number; slots: DocumentSlot[]; canAdd: boolean }) {
    const input = useRef<HTMLInputElement>(null);
    const [target, setTarget] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<{ kind: string; text: string } | null>(null);
    if (!slots.length) return null;
    const pick = (kind: string) => {
        setTarget(kind);
        input.current?.click();
    };
    const send = async (files: FileList | null) => {
        const file = files?.[0];
        if (!file || !target) return;
        setBusy(target);
        setError(null);
        try {
            await sendDocument(patientId, file, { kind: target, treatment_id: String(treatmentId) });
            router.reload({ only: ['documents', 'treatments', 'processes', 'timeline'] });
        } catch (e) {
            setError({ kind: target, text: uploadError(e) });
        } finally {
            setBusy(null);
            if (input.current) input.current.value = '';
        }
    };
    // A doctor asks for a newer one (decisions/0198): the files stay, they just stop counting.
    const renew = async (s: DocumentSlot) => {
        if (await ask(`نسخهٔ تازهٔ «${s.label}» لازم است؟ فایل‌های فعلی می‌مانند ولی تا رسیدن نسخهٔ تازه کافی شمرده نمی‌شوند.`)) {
            router.post(route('patients.documents.request', patientId), { kind: s.kind }, { preserveScroll: true });
        }
    };
    const missing = slots.filter((s) => s.required && !s.have).length;
    return (
        <div className="rounded-xl border border-line">
            <p className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-[13px] font-medium">
                مدارک لازم
                <span className={missing ? 'text-warn' : 'text-ok'}>{missing ? `${faNum(missing)} مدرک مانده` : 'کامل'}</span>
            </p>
            <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={(e) => send(e.target.files)} />
            <ul className="divide-y divide-line">
                {slots.map((s) => (
                    <li key={s.kind} className="flex min-h-12 flex-wrap items-center gap-2 px-3 py-1.5 text-[13px]">
                        {s.have ? <CheckCircle2 size={18} className="shrink-0 text-ok" /> : <span className="size-[18px] shrink-0 rounded-full border-2 border-line" aria-hidden />}
                        <span className="min-w-0 flex-1">
                            {s.label}
                            {!s.required && <span className="text-faint"> (اختیاری)</span>}
                            {s.have > 1 && <span className="text-faint"> · {faNum(s.have)} فایل</span>}
                            {!s.have && s.requested_on && <span className="block text-[12px] text-warn">نسخهٔ تازه از {faDate(s.requested_on)} خواسته شده است.</span>}
                            {!s.have && !s.requested_on && !!s.stale && s.newest && (
                                <span className="block text-[12px] text-warn">
                                    آخرین نسخه {faDate(s.newest.day)}{s.newest.approximate ? ' (تقریبی)' : ''} برای این درمان قدیمی است؛ نسخهٔ تازه لازم است.
                                </span>
                            )}
                        </span>
                        {canAdd && (
                            <button type="button" className="btn-ghost min-h-10 text-[13px]" disabled={busy !== null} onClick={() => pick(s.kind)} aria-label={`بارگذاری ${s.label}`}>
                                {busy === s.kind ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}{s.have ? 'فایل دیگر' : 'بارگذاری'}
                            </button>
                        )}
                        {canAdd && s.have > 0 && (
                            <button type="button" className="btn-ghost min-h-10 text-[13px]" onClick={() => renew(s)} aria-label={`درخواست نسخهٔ تازهٔ ${s.label}`}>
                                <RefreshCw size={15} />نسخهٔ تازه
                            </button>
                        )}
                        {error?.kind === s.kind && <p className="w-full text-[12px] text-bad">{error.text}</p>}
                    </li>
                ))}
            </ul>
        </div>
    );
}

interface Pending { id: number; file: File; kind: string; state: 'ready' | 'sending' | 'sent' | 'failed'; error?: string }

/**
 * Several files at once. Each gets a guessed kind (lib/guessKind.ts) the person checks before
 * «ثبت همه»; the treatment chosen above applies to all, the phase is guessed per file by the server.
 */
export function MultiUpload({ patientId, groups, treatmentField, onDone }: { patientId: number; groups: KindGroup[]; treatmentField: (kind: string) => string; onDone: () => void }) {
    const [rows, setRows] = useState<Pending[]>([]);
    const [guessing, setGuessing] = useState(false);
    const offered = groups.flatMap((g) => g.kinds.map((k) => k.code));
    const add = async (files: FileList | null) => {
        if (!files?.length) return;
        setGuessing(true);
        const base = Date.now();
        const next = await Promise.all([...files].map(async (file, i) => ({ id: base + i, file, kind: await guessKind(file, offered), state: 'ready' as const })));
        setRows((r) => [...r, ...next]);
        setGuessing(false);
    };
    const set = (id: number, patch: Partial<Pending>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    const sendAll = async () => {
        let ok = 0;
        let failed = 0;
        for (const r of rows.filter((x) => x.state === 'ready' || x.state === 'failed')) {
            set(r.id, { state: 'sending', error: undefined });
            try {
                await sendDocument(patientId, r.file, { kind: r.kind, treatment_id: treatmentField(r.kind) });
                set(r.id, { state: 'sent' });
                ok++;
            } catch (e) {
                set(r.id, { state: 'failed', error: uploadError(e) });
                failed++;
            }
        }
        if (ok) router.reload({ only: ['documents', 'treatments', 'processes', 'timeline'] });
        setRows((r) => r.filter((x) => x.state !== 'sent'));
        if (ok && !failed) onDone();
    };
    const sending = rows.some((r) => r.state === 'sending');
    return (
        <div className="grid gap-3">
            <Field label="فایل‌ها (عکس یا PDF)" hint="نوع هر فایل حدس زده می‌شود؛ پیش از ثبت آن را ببینید و اگر لازم شد عوض کنید.">
                <input type="file" multiple accept={ACCEPT} className="input py-2" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
            </Field>
            {guessing && <p className="flex items-center gap-2 text-[13px] text-muted"><Loader2 size={15} className="animate-spin" />در حال حدس نوع فایل‌ها…</p>}
            {rows.length > 0 && (
                <ul className="divide-y divide-line rounded-xl border border-line">
                    {rows.map((r) => (
                        <li key={r.id} className="grid gap-1.5 px-3 py-2 text-[13px]">
                            <span className="truncate text-start text-muted" dir="ltr" title={r.file.name}>{r.file.name}</span>
                            <span className="flex items-center gap-2">
                                <select className="input min-w-0 flex-1" aria-label={`نوع ${r.file.name}`} value={r.kind} disabled={r.state === 'sending'} onChange={(e) => set(r.id, { kind: e.target.value })}>
                                    {groups.map((g) => (
                                        <optgroup key={g.key} label={g.label}>
                                            {g.kinds.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}
                                        </optgroup>
                                    ))}
                                </select>
                                {r.state === 'sending' ? <Loader2 size={16} className="animate-spin text-muted" /> : (
                                    <button type="button" className="btn-ghost min-h-10 min-w-10 text-bad" aria-label={`حذف ${r.file.name} از فهرست`} onClick={() => setRows((x) => x.filter((y) => y.id !== r.id))}><Trash2 size={16} /></button>
                                )}
                            </span>
                            {r.error && <p className="text-[12px] text-bad">{r.error}</p>}
                        </li>
                    ))}
                </ul>
            )}
            {rows.length > 0 && (
                <button type="button" className="btn-primary" disabled={sending} onClick={sendAll}>
                    {sending ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}ثبت همه ({faNum(rows.length)})
                </button>
            )}
        </div>
    );
}
