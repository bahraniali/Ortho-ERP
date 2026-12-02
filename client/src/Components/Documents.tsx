/**
 * A patient's files: uploads go as raw bytes (images and PDFs, up to 15 MB), files open in a new
 * tab through the app (never a public address). Staff can accept what a patient sent.
 */
import { router } from '@inertiajs/react';
import { useRef, useState } from 'react';
import { Badge, Card } from '@/Components/ui';
import { faDate } from '@/lib/format';
import { JsonError, uploadFile } from '@/lib/http';
import { Check, FileText, Loader2, Paperclip, Photo, Upload } from '@/lib/icons';
import type { DocumentRow } from '@/types';

/** The documents card: the patient's files by kind, uploading, opening and accepting. */
export function DocumentsCard({ documents, kinds, uploadUrl, fileUrl, onAccept, title = 'مدارک و تصاویر', hint }: {
    documents: DocumentRow[];
    kinds: Record<string, string>;
    uploadUrl?: (kind: string) => string;
    fileUrl: (id: number) => string;
    onAccept?: (id: number) => void;
    title?: string;
    hint?: string;
}) {
    const input = useRef<HTMLInputElement>(null);
    const [kind, setKind] = useState(Object.keys(kinds)[0] ?? 'other');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const send = async (files: FileList | null) => {
        if (!files?.length || !uploadUrl) return;
        setBusy(true);
        setError(null);
        try {
            for (const f of Array.from(files)) await uploadFile(uploadUrl(kind), f);
            router.reload();
        } catch (e) {
            setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'ارسال فایل ناموفق بود.');
        } finally {
            setBusy(false);
            if (input.current) input.current.value = '';
        }
    };

    return (
        <Card title={<span className="flex items-center gap-2"><Paperclip size={16} />{title}</span>}>
            <div className="grid gap-3">
                {uploadUrl && (
                    <div className="flex flex-wrap items-end gap-2">
                        <label className="grid min-w-36 flex-1 gap-1 text-[13px]">
                            <span className="text-muted">نوع مدرک</span>
                            <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
                                {Object.entries(kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                            </select>
                        </label>
                        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple className="hidden" onChange={(e) => send(e.target.files)} />
                        <button type="button" className="btn-secondary min-h-10" disabled={busy} onClick={() => input.current?.click()}>
                            {busy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}ارسال فایل
                        </button>
                    </div>
                )}
                {hint && <p className="text-[12px] text-faint">{hint}</p>}
                {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
                {documents.length ? (
                    <ul className="divide-y divide-line">
                        {documents.map((d) => (
                            <li key={d.id} className="flex items-center gap-3 py-2">
                                <span className="text-faint">{d.is_image ? <Photo size={18} /> : <FileText size={18} />}</span>
                                <span className="min-w-0 flex-1">
                                    {d.has_file ? (
                                        <a href={fileUrl(d.id)} target="_blank" rel="noopener" className="block truncate font-medium text-brand-700 hover:underline">{d.title || d.kind_label}</a>
                                    ) : (
                                        <span className="block truncate font-medium">{d.title || d.kind_label}</span>
                                    )}
                                    <span className="block text-[12px] text-faint">{d.kind_label} · {faDate(d.taken_on ?? d.created_at)}{!d.taken_on ? ' (تقریبی)' : ''}{d.source === 'patient' ? ' · ارسال بیمار' : ''}{!d.has_file ? ' · بدون فایل' : ''}</span>
                                </span>
                                {d.pending && (onAccept ? (
                                    <button type="button" className="btn-ghost min-h-10 text-[13px]" onClick={() => onAccept(d.id)}><Check size={15} />تأیید</button>
                                ) : <Badge tone="warn">در انتظار بررسی مطب</Badge>)}
                            </li>
                        ))}
                    </ul>
                ) : <p className="text-[13px] text-muted">مدرکی ثبت نشده است.</p>}
            </div>
        </Card>
    );
}
