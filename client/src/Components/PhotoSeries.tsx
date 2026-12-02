/**
 * The standard orthodontic photo series (phase 3.3, decisions/0066): the eight pictures on the usual
 * 3×3 sheet (faces on top, occlusals in the middle row around an empty centre, the three intraoral
 * views at the bottom), shown per session of photos and uploaded one cell at a time.
 *
 * A series is the photos with a view taken on one day for one treatment phase. The sheet shows which
 * views are there without loading the pictures (each opening of a file is audited); a cell opens the
 * viewer on that picture, with the series' others one swipe away.
 */
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Field } from '@/Components/ui';
import { faDayShort, faNum } from '@/lib/format';
import { CheckCircle2, Loader2, Photo } from '@/lib/icons';
import type { DocumentRow } from '@/types';
import { sendDocument, uploadError } from '@/Components/DocumentUpload';

/** The sheet's cells, row by row, left to right as the sheet is printed (null: the empty centre). */
export const SHEET: Array<{ view: string; label: string } | null> = [
    { view: 'extra_profile', label: 'نیم‌رخ' },
    { view: 'extra_front', label: 'صورت روبه‌رو' },
    { view: 'extra_smile', label: 'لبخند' },
    { view: 'occlusal_upper', label: 'اکلوزال بالا' },
    null,
    { view: 'occlusal_lower', label: 'اکلوزال پایین' },
    { view: 'intra_right', label: 'داخل دهان، راست' },
    { view: 'intra_front', label: 'داخل دهان، روبه‌رو' },
    { view: 'intra_left', label: 'داخل دهان، چپ' },
];

/** One series: the photos of one day and phase, by view. */
export interface Series { key: string; day: string; label: string; photos: Record<string, DocumentRow> }

/** The patient's series, newest first; a later photo of a view on the same day replaces the earlier. */
export function seriesOf(documents: DocumentRow[]): Series[] {
    const map = new Map<string, Series>();
    for (const d of [...documents].reverse()) {
        if (!d.view || !d.has_file) continue;
        const day = d.taken_on ?? d.created_at.slice(0, 10);
        const key = `${d.treatment_id ?? '-'}|${d.phase ?? '-'}|${day}`;
        const s = map.get(key) ?? { key, day, label: [d.treatment, d.phase_label].filter(Boolean).join('، '), photos: {} };
        s.photos[d.view] = d;
        map.set(key, s);
    }
    return [...map.values()].sort((a, b) => b.day.localeCompare(a.day));
}

/** The sheet of one series; `onOpen` gets the picture to open. */
export function SeriesSheet({ series, onOpen }: { series: Series; onOpen: (doc: DocumentRow) => void }) {
    const count = Object.keys(series.photos).length;
    return (
        <div className="grid gap-2">
            <p className="flex items-center justify-between text-[13px]">
                <span className="font-medium">{faDayShort(series.day)}{series.label && <span className="font-normal text-muted"> · {series.label}</span>}</span>
                <span className="text-faint">{faNum(count)} از ۸</span>
            </p>
            <div className="grid grid-cols-3 gap-1.5" dir="ltr">
                {SHEET.map((cell, i) => {
                    if (!cell) return <span key={i} aria-hidden />;
                    const doc = series.photos[cell.view];
                    return doc ? (
                        <button key={cell.view} type="button" dir="rtl" onClick={() => onOpen(doc)} className="flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl border border-brand-100 bg-brand-50 px-1 text-center text-[11px] text-brand-700 hover:bg-brand-100">
                            <Photo size={16} />{cell.label}
                        </button>
                    ) : (
                        <span key={cell.view} dir="rtl" className="flex min-h-14 items-center justify-center rounded-xl border border-dashed border-line px-1 text-center text-[11px] text-faint">{cell.label}</span>
                    );
                })}
            </div>
        </div>
    );
}

/**
 * Upload a series: one cell per view, each sent as soon as it is picked, all with the same day and
 * the treatment chosen above (`treatmentId`, 'none' for the patient alone).
 */
export function SeriesUpload({ patientId, treatmentId, onSent }: { patientId: number; treatmentId: string; onSent: () => void }) {
    const [day, setDay] = useState('');
    const [state, setState] = useState<Record<string, 'sending' | 'sent' | string>>({});
    const send = async (view: string, file: File | undefined) => {
        if (!file) return;
        setState((s) => ({ ...s, [view]: 'sending' }));
        try {
            await sendDocument(patientId, file, { view, kind: 'photos', treatment_id: treatmentId, ...(day ? { taken_on: day } : {}) });
            setState((s) => ({ ...s, [view]: 'sent' }));
            onSent();
        } catch (e) {
            setState((s) => ({ ...s, [view]: uploadError(e) }));
        }
    };
    return (
        <div className="grid gap-3">
            <Field label="تاریخ عکس‌ها" hint="خالی یعنی امروز."><JalaliDateInput optional value={day} onChange={setDay} /></Field>
            <div className="grid grid-cols-3 gap-1.5" dir="ltr">
                {SHEET.map((cell, i) => {
                    if (!cell) return <span key={i} aria-hidden />;
                    const s = state[cell.view];
                    const failed = s && s !== 'sending' && s !== 'sent';
                    return (
                        <label key={cell.view} dir="rtl" title={failed ? s : undefined} className={`flex min-h-16 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border px-1 text-center text-[11px] ${s === 'sent' ? 'border-mint-ink/20 bg-mint text-mint-ink' : failed ? 'border-peach-ink/20 bg-peach text-peach-ink' : 'border-dashed border-line text-muted hover:bg-canvas'}`}>
                            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={s === 'sending'} onChange={(e) => send(cell.view, e.target.files?.[0])} aria-label={`عکس ${cell.label}`} />
                            {s === 'sending' ? <Loader2 size={16} className="animate-spin" /> : s === 'sent' ? <CheckCircle2 size={16} /> : <Photo size={16} />}
                            {cell.label}
                        </label>
                    );
                })}
            </div>
            {Object.values(state).filter((s) => s !== 'sending' && s !== 'sent').map((s, i) => <p key={i} className="text-[12px] text-bad">{s}</p>)}
        </div>
    );
}
