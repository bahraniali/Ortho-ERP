/**
 * «N تغییر منتشرنشده» (decisions/0301): which parts of a treatment's saved draft differ from its published version,
 * named as the treatment page names them, so the page's fixed bar can say what «انتشار» would change.
 *
 * Rules it guarantees:
 * - parts are compared by their stored JSON with keys in a fixed order, so a draft saved again without a change
 *   counts nothing;
 * - a draft of a treatment never published is not «changes»: the caller shows «منتشرنشده» instead (result null).
 * Never: read the database or decide anything; the publish itself is store.ts `publishService`.
 */
import type { Definition } from './definition.js';

/** The parts of a definition a person edits, each with the words the page uses for it. */
const PARTS: Array<{ label: string; keys: Array<keyof Definition | 'rebuild_path'> }> = [
    { label: 'پرسش‌های شروع درمان', keys: ['fields'] },
    { label: 'قیمت', keys: ['pricing'] },
    { label: 'اقساط', keys: ['installments'] },
    { label: 'جلسه‌ها', keys: ['sessions'] },
    { label: 'کارهای جلسه', keys: ['own_actions'] },
    { label: 'شرط‌ها', keys: ['conditions'] },
    { label: 'مدارک لازم', keys: ['documents'] },
    { label: 'لابراتوار', keys: ['lab'] },
    { label: 'تیم درمان', keys: ['team'] },
    { label: 'نامه‌های پیشنهادی', keys: ['letters'] },
    { label: 'ترتیب در طرح درمان', keys: ['order'] },
    { label: 'مسیر درمان', keys: ['rebuild_path'] },
];

/** JSON with object keys sorted, so two equal values always read the same. Pure. */
function stable(v: unknown): string {
    if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
    if (v && typeof v === 'object') {
        return `{${Object.entries(v as Record<string, unknown>)
            .filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`)
            .join(',')}}`;
    }
    return JSON.stringify(v ?? null);
}

/**
 * The labels of the parts the draft changes against the published version, in the page's order; an empty list
 * when the draft equals it (or there is no draft); null when nothing was ever published. Pure.
 */
export function unpublishedChanges(published: Definition | null, draft: Definition | null): string[] | null {
    if (!published) return null;
    if (!draft) return [];
    const of = (d: Definition, keys: string[]) => stable(keys.map((k) => (d as unknown as Record<string, unknown>)[k]));
    return PARTS.filter((p) => of(published, p.keys) !== of(draft, p.keys)).map((p) => p.label);
}
