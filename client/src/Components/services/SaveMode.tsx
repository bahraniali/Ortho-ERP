/**
 * The treatment page's one save model (decisions/0301, the review of 2026-11-09 «سه جور ذخیره در یک صفحه»):
 * - the draft saves itself a moment after each change (Edit.tsx `useDraftAutosave`); nobody presses «ذخیره پیش‌نویس»;
 * - `PublishBar`, fixed at the bottom, says what the saved draft would change («N تغییر منتشرنشده») and holds the one
 *   «انتشار» that makes it the version new patients start on;
 * - `Instant`, a small badge beside a card's title, marks the cards that are not part of the draft and save at once
 *   (doctors, insurance, materials, fee rules, contract texts, advice, booking details), so no tab-wide label lies.
 * Never: save or publish by itself; the page passes its state and its publish action.
 */
import { Badge } from '@/Components/ui';
import { faNum } from '@/lib/format';

/** «فوری»: this card writes at once, outside the draft. */
export function Instant() {
    return <span title="همین حالا ذخیره می‌شود؛ جزو پیش‌نویس نیست." className="ms-2 align-middle"><Badge tone="gray">فوری</Badge></span>;
}

/** Where the draft's autosave stands. */
export type SaveState = 'saved' | 'pending' | 'saving' | 'failed';

/**
 * The fixed bar: the save state, and when the saved draft differs from what patients start on, how many parts it
 * changes and «انتشار». `changes` null = never published. Hidden when everything is saved and published.
 */
export function PublishBar({ state, changes, publishing, onPublish }: { state: SaveState; changes: string[] | null; publishing: boolean; onPublish: () => void }) {
    const toPublish = changes === null || changes.length > 0;
    if (state === 'saved' && !toPublish) return null;
    const saving = state === 'pending' || state === 'saving';
    const words = changes === null ? 'منتشرنشده · هنوز برای هیچ بیماری شروع نمی‌شود' : `${faNum(changes.length)} تغییر منتشرنشده · انتشار برای بیماران تازه`;
    return (
        <div role="region" aria-label="انتشار درمان" className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-surface/95 px-4 py-2 shadow-float backdrop-blur lg:bottom-0 lg:right-60 print:hidden">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1">
                <div className="min-w-0 flex-1 text-[13px]">
                    <p className="font-medium">{toPublish ? words : 'همه‌چیز منتشر شده است'}</p>
                    <p className="truncate text-[12px] text-muted" aria-live="polite">
                        {state === 'failed' ? <span className="text-bad">آخرین تغییر ذخیره نشد؛ ایرادهای بالای صفحه را ببینید.</span> : saving ? 'در حال ذخیرهٔ پیش‌نویس…' : changes?.length ? changes.join('، ') : 'پیش‌نویس ذخیره شده است.'}
                    </p>
                </div>
                {toPublish && <button type="button" className="btn-primary min-h-11" disabled={publishing || state === 'failed'} onClick={onPublish}>انتشار</button>}
            </div>
        </div>
    );
}
