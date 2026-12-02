/**
 * Formatting for the screens: Persian dates and numbers in Tehran's time, money in the clinic's unit (toman or
 * rial; amounts arrive in rials), times of day and digit conversion.
 */
const dateFmt = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' });
const dateTimeFmt = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const longDayFmt = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortDayFmt = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'long' });
const numFmt = new Intl.NumberFormat('fa-IR');

export const faDate = (iso?: string | null) => (iso ? dateFmt.format(new Date(iso)) : '—');
export const faDateTime = (iso?: string | null) => (iso ? dateTimeFmt.format(new Date(iso)) : '—');
/** A clinic day ("YYYY-MM-DD") in words: «شنبه ۳ آبان ۱۴۰۵». */
/**
 * A date from another app that may already be words: ISO dates are formatted, anything else
 * (Ortho.ir keeps older dates as Jalali display strings, e.g. «۱۴۰۳/۰۷/۲۲ - ۱۶:۴۵») is shown as it is.
 */
export const faDateOrText = (v?: string | null) => (!v ? '—' : /^\d{4}-\d{2}-\d{2}/.test(v) ? faDate(v) : v);
export const faDay = (day?: string | null) => (day ? longDayFmt.format(new Date(`${day}T12:00:00Z`)) : '—');
export const faDayShort = (day?: string | null) => (day ? shortDayFmt.format(new Date(`${day}T12:00:00Z`)) : '—');
export const faNum = (n?: number | string | null) => (n === null || n === undefined || n === '' ? '—' : numFmt.format(Number(n)));
/**
 * How this clinic types and reads its patients' amounts (decisions/0074), from the pages' shared
 * `moneyUnit`. Amounts always travel and are stored in rials; only the words change.
 */
export type MoneyUnit = 'toman' | 'rial';
let clinicUnit: MoneyUnit = 'toman';
export const setMoneyUnit = (unit: unknown) => { clinicUnit = unit === 'rial' ? 'rial' : 'toman'; };
export const moneyUnit = (): MoneyUnit => clinicUnit;
export const moneyUnitLabel = () => (clinicUnit === 'rial' ? 'ریال' : 'تومان');
/** A rial amount in the clinic's unit: «۱۲٬۵۰۰ تومان» or «۱۲۵٬۰۰۰ ریال». For the clinic's patients' money only. */
export const money = (rial?: number | string | null) =>
    rial === null || rial === undefined ? '—' : clinicUnit === 'rial' ? `${numFmt.format(Math.round(Number(rial)))} ریال` : `${numFmt.format(Math.round(Number(rial) / 10))} تومان`;
/** Prices of other systems (the lab, Core's wallet and packages) are kept in Rial and shown in Toman, as people say them. */
export const toman = (rial?: number | string | null) => (rial === null || rial === undefined ? '—' : `${numFmt.format(Math.round(Number(rial) / 10))} تومان`);
export const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const faTime = (v: string | number) => toPersianDigits(typeof v === 'number' ? hhmm(v) : v);

export function addDays(day: string, n: number): string {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export const toLatinDigits = (s: string) => s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
export const toPersianDigits = (s: string) => s.replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
