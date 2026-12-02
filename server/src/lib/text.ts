/**
 * Text helpers: HTML escaping, Persian and Arabic digits to Latin, LIKE patterns that match only themselves,
 * Iranian mobile numbers in one form, and numbers in Persian digits.
 */
export function escapeHtml(s: string): string {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Persian and Arabic digits to Latin ones. */
export const latinDigits = (s: string) =>
    s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

/** Text with LIKE's wildcards (`%`, `_`) and its escape character escaped, so it matches only itself. */
export const escapeLike = (s: string) => s.replace(/[%_\\]/g, '\\$&');

/** A LIKE pattern for values that contain the text anywhere. */
export const likeContaining = (s: string) => `%${escapeLike(s)}%`;

/** Iranian mobile numbers as 09xxxxxxxxx, or null. */
export function normalizeMobile(v: unknown): string | null {
    if (typeof v !== 'string') return null;
    let s = latinDigits(v).replace(/[\s-]/g, '');
    if (s.startsWith('+98')) s = '0' + s.slice(3);
    else if (s.startsWith('0098')) s = '0' + s.slice(4);
    else if (s.startsWith('98') && s.length === 12) s = '0' + s.slice(2);
    else if (s.startsWith('9') && s.length === 10) s = '0' + s;
    return /^09\d{9}$/.test(s) ? s : null;
}

/** Numbers in Persian digits for messages. */
export const faNum = (n: number) => n.toLocaleString('fa-IR');
