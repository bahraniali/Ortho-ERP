/**
 * A new treatment's code, made from its name (decisions/0301, owner's rule of decisions/0288: «کسی کد انگلیسی تایپ
 * نمی‌کند»). The code is the treatment's stable name inside the software (its visits are `<code>_<n>`, plan order
 * rules and events name it); a person never sees or types it.
 *
 * Rules it guarantees:
 * - the code is lower-case Latin letters, digits and `_`, starts with a letter and is at most 24 characters, so
 *   its visits' codes (`<code>_<n>`) stay inside the 40 characters an appointment type's code may have;
 * - a Persian name is written in Latin letters (letter by letter, no vowels guessed: «ترمیم» →
 *   `trmim`; it only has to be readable in a log); a name with no usable letter becomes `treatment`;
 * - the code is never one the clinic already uses: `_2`, `_3`… is added until it is free.
 * Never: read the database (the caller passes the codes in use) or change a code once made.
 */

/** Persian and Arabic letters in Latin, one sound each; letters not listed are dropped. */
const LETTERS: Record<string, string> = {
    ا: 'a', آ: 'a', أ: 'a', إ: 'e', ب: 'b', پ: 'p', ت: 't', ث: 's', ج: 'j', چ: 'ch', ح: 'h', خ: 'kh', د: 'd', ذ: 'z', ر: 'r', ز: 'z', ژ: 'zh',
    س: 's', ش: 'sh', ص: 's', ض: 'z', ط: 't', ظ: 'z', ع: 'a', غ: 'gh', ف: 'f', ق: 'gh', ک: 'k', ك: 'k', گ: 'g', ل: 'l', م: 'm', ن: 'n',
    و: 'v', ه: 'h', ة: 'h', ی: 'i', ي: 'i', ئ: 'i', ء: '',
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

/** The longest code made here; `<code>_<n>` must fit an appointment type's 40 characters. */
export const MAX_SERVICE_CODE = 24;

/** The name in Latin letters as a code stem: words joined by `_`, starting with a letter. Pure. */
export function codeStem(name: string): string {
    const latin = [...name.toLowerCase()].map((ch) => (/[a-z0-9]/.test(ch) ? ch : LETTERS[ch] ?? (/\s|[-_‌]/.test(ch) ? '_' : ''))).join('');
    const stem = latin.replace(/_+/g, '_').replace(/^[_0-9]+/, '').replace(/_+$/, '').slice(0, MAX_SERVICE_CODE - 4).replace(/_+$/, '');
    return stem.length >= 2 ? stem : 'treatment';
}

/** A free code for a treatment named `name`, given the codes the clinic already uses. Pure. */
export function serviceCodeFor(name: string, used: ReadonlySet<string>): string {
    const stem = codeStem(name);
    if (!used.has(stem)) return stem;
    let n = 2;
    while (used.has(`${stem}_${n}`)) n++;
    return `${stem}_${n}`;
}
