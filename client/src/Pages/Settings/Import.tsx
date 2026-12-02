/**
 * Data import from the clinic's previous software (roadmap phase 1.7): pick what the file holds,
 * upload an Excel or CSV export, check which column is which, run a check, then import. Patients
 * first, then visits (a visit row is matched to a patient already in the clinic).
 */
import { router } from '@inertiajs/react';
import { useRef, useState } from 'react';
import { Badge, Card, ChoiceCards, EmptyState, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faNum } from '@/lib/format';
import { JsonError, postJson, uploadFile } from '@/lib/http';
import { CheckCircle2, FileText, Loader2, Upload } from '@/lib/icons';

type Kind = 'patients' | 'appointments' | 'payments';
interface FieldDef { label: string; required?: boolean }
interface Issue { row: number; message: string }
interface Report { kind: Kind; dry_run: boolean; total: number; created: number; skipped: Issue[]; errors: Issue[] }
interface Preview { batch: number; kind: Kind; headers: string[]; sample: string[][]; rows: number; mapping: Record<string, number | null> }
interface PastImport { id: number; kind_label: string; file_name: string | null; rows: number; status: string; created_at: string; report: Report | null }

export default function Import({ kinds, fields, imports }: { kinds: Record<Kind, string>; fields: Record<Kind, Record<string, FieldDef>>; imports: PastImport[] }) {
    const [kind, setKind] = useState<Kind>('patients');
    const [preview, setPreview] = useState<Preview | null>(null);
    const [mapping, setMapping] = useState<Record<string, number | null>>({});
    const [report, setReport] = useState<Report | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const input = useRef<HTMLInputElement>(null);

    const fail = (e: unknown) => setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'اتصال برقرار نشد؛ دوباره امتحان کنید');
    const upload = async (file: File) => {
        setBusy(true);
        setError(null);
        setReport(null);
        try {
            const p = await uploadFile<Preview>(route('settings.import.preview') + `?kind=${kind}&name=${encodeURIComponent(file.name)}`, file);
            setPreview(p);
            setMapping(p.mapping);
        } catch (e) {
            fail(e);
        } finally {
            setBusy(false);
            if (input.current) input.current.value = '';
        }
    };
    const run = async (dryRun: boolean) => {
        if (!preview) return;
        setBusy(true);
        setError(null);
        try {
            const r = await postJson<Report>(route('settings.import.run', preview.batch), { mapping, dry_run: dryRun });
            setReport(r);
            if (!dryRun) {
                setPreview(null);
                router.reload({ only: ['imports'] });
            }
        } catch (e) {
            fail(e);
        } finally {
            setBusy(false);
        }
    };
    const columns = preview ? [{ value: -1, label: '—' }, ...preview.headers.map((h, i) => ({ value: i, label: h || `ستون ${faNum(i + 1)}` }))] : [];

    return (
        <AppLayout title="آوردن بیماران از نرم‌افزار قبلی">
            <PageHeader title="آوردن بیماران از نرم‌افزار قبلی" subtitle="خروجی اکسل نرم‌افزار قبلی را بارگذاری کنید. اول بیماران، بعد نوبت‌ها." />
            <div className="grid gap-4">
                <Card title="۱. فایل">
                    <div className="grid gap-4">
                        <Field label="این فایل چه دارد؟"><ChoiceCards size="sm" columns={2} value={kind} onChange={(v) => { setKind(v); setPreview(null); setReport(null); }} options={Object.entries(kinds).map(([value, label]) => ({ value: value as Kind, label }))} /></Field>
                        <div className="flex flex-wrap items-center gap-3">
                            <input ref={input} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
                            <button type="button" className="btn-primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}انتخاب فایل</button>
                            <p className="text-[13px] text-muted">اکسل (xlsx) یا فایل اکسل، ردیف اول عنوان ستون‌ها. فایل‌های قدیمی xls را در اکسل با «Save As» به xlsx تبدیل کنید.</p>
                        </div>
                        {error && <p role="alert" className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{error}</p>}
                    </div>
                </Card>

                {preview && (
                    <Card title={`۲. ستون‌ها (${faNum(preview.rows)} ردیف)`}>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {Object.entries(fields[preview.kind]).map(([field, f]) => (
                                <Field key={field} label={`${f.label}${f.required ? ' *' : ''}`}>
                                    <select className="input" value={mapping[field] ?? -1} onChange={(e) => setMapping({ ...mapping, [field]: Number(e.target.value) < 0 ? null : Number(e.target.value) })}>
                                        {columns.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                                    </select>
                                </Field>
                            ))}
                        </div>
                        <div className="mt-4 overflow-x-auto">
                            <table className="w-full min-w-[480px] text-[13px]">
                                <thead><tr className="text-faint">{preview.headers.map((h, i) => <th key={i} className="border-b border-line px-2 py-1 text-start font-medium">{h}</th>)}</tr></thead>
                                <tbody>{preview.sample.map((r, i) => <tr key={i}>{preview.headers.map((_, j) => <td key={j} className="border-b border-line px-2 py-1">{r[j]}</td>)}</tr>)}</tbody>
                            </table>
                        </div>
                        <div className="mt-4 flex flex-wrap justify-end gap-2">
                            <button type="button" className="btn-secondary" disabled={busy} onClick={() => run(true)}>بررسی بدون ورود</button>
                            <button type="button" className="btn-primary" disabled={busy || !report?.dry_run || report.created === 0} onClick={() => run(false)}><CheckCircle2 size={18} />ورود نهایی</button>
                        </div>
                        {!report && <p className="mt-2 text-end text-[12px] text-faint">ورود نهایی بعد از بررسی فعال می‌شود.</p>}
                    </Card>
                )}

                {report && <ReportCard report={report} />}

                <Card title="ورودهای قبلی" padded={false}>
                    {imports.length ? (
                        <ul className="divide-y divide-line">
                            {imports.map((i) => (
                                <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                                    <FileText size={18} className="text-muted" />
                                    <div className="min-w-0 flex-1">
                                        <p className="font-medium">{i.kind_label}{i.file_name ? `، ${i.file_name}` : ''}</p>
                                        <p className="text-[12px] text-muted">{faDateTime(i.created_at)}، {faNum(i.rows)} ردیف{i.report ? `، ${faNum(i.report.created)} وارد شد، ${faNum(i.report.skipped.length)} تکراری، ${faNum(i.report.errors.length)} خطا` : ''}</p>
                                    </div>
                                    <Badge tone={i.status === 'done' ? 'ok' : 'gray'}>{i.status === 'done' ? 'انجام شد' : 'بررسی نشده'}</Badge>
                                </li>
                            ))}
                        </ul>
                    ) : <EmptyState title="هنوز چیزی وارد نشده است." />}
                </Card>
            </div>
        </AppLayout>
    );
}

function ReportCard({ report }: { report: Report }) {
    const issues = [...report.errors.map((x) => ({ ...x, tone: 'bad' as const })), ...report.skipped.map((x) => ({ ...x, tone: 'gray' as const }))].sort((a, b) => a.row - b.row);
    return (
        <Card title={report.dry_run ? 'نتیجهٔ بررسی' : 'نتیجهٔ ورود'}>
            <p className="text-[14px]">
                از {faNum(report.total)} ردیف، {faNum(report.created)} {report.dry_run ? 'وارد می‌شود' : 'وارد شد'}، {faNum(report.skipped.length)} تکراری است و {faNum(report.errors.length)} خطا دارد.
            </p>
            {issues.length > 0 && (
                <ul className="mt-3 max-h-72 overflow-y-auto text-[13px]">
                    {issues.slice(0, 300).map((x) => (
                        <li key={`${x.row}-${x.message}`} className="flex gap-2 border-b border-line py-1">
                            <span className="w-16 shrink-0 text-faint">ردیف {faNum(x.row)}</span>
                            <span className={x.tone === 'bad' ? 'text-bad' : 'text-muted'}>{x.message}</span>
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}
