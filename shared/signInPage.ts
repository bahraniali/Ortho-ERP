/**
 * The texts of the staff sign-in page, set by the Ortho team in Ortho Core for every app at once (decisions/0382,
 * owner's decision 2026-12-16): Core sends the setting `SIGN_IN_PAGE`, a JSON string of an object with optional
 * texts and the `showSteps` switch, and each app fills what is missing with its own defaults.
 *
 * Rules it guarantees: the result always has every field; a field that is missing, empty, not a string or longer than
 * its limit takes the default; a value that is not JSON or not an object gives all the defaults (it never throws, so
 * these texts can never stop Core's other settings from applying); `{app}` becomes the app's Persian name.
 * Never: return HTML or anything the page would render as markup (React escapes the texts).
 */

/** The resolved texts the sign-in page draws (the Inertia prop `signInPage`). */
export interface SignInPage {
    headline: string;
    subline: string;
    formTitle: string;
    formSubtitle: string;
    passwordButton: string;
    codeButton: string;
    footer: string;
    /** Whether the night panel shows the O R T H O row. */
    showSteps: boolean;
}

type TextField = Exclude<keyof SignInPage, 'showSteps'>;

/** Each text's default (the brief's contract) and its longest allowed length. */
const TEXTS: Record<TextField, { fallback: string; max: number }> = {
    headline: { fallback: 'لبخند از اینجا شروع می‌شود', max: 80 },
    subline: { fallback: 'یک حساب ارتو برای همهٔ برنامه‌های ارتو.', max: 160 },
    formTitle: { fallback: 'ورود به {app}', max: 60 },
    formSubtitle: { fallback: 'با همان حساب ارتو که در همهٔ برنامه‌های ارتو دارید.', max: 160 },
    passwordButton: { fallback: 'ورود', max: 30 },
    codeButton: { fallback: 'دریافت کد ورود', max: 30 },
    footer: { fallback: 'ارتو · لبخند از اینجا شروع می‌شود', max: 120 },
};

/**
 * The sign-in page's texts for `raw` (the setting as Core sent it, or '' when unset) and the app's Persian name.
 * Pure; never throws.
 */
export function signInPageOf(raw: string, appName: string): SignInPage {
    const given = objectOf(raw);
    const page = { showSteps: typeof given.showSteps === 'boolean' ? given.showSteps : true } as SignInPage;
    for (const [field, { fallback, max }] of Object.entries(TEXTS) as Array<[TextField, { fallback: string; max: number }]>) {
        const v = given[field];
        const text = typeof v === 'string' && v.trim() !== '' && v.trim().length <= max ? v.trim() : fallback;
        page[field] = text.replaceAll('{app}', appName);
    }
    return page;
}

/** The object `raw` holds, or an empty one when it is not JSON or not a plain object. */
function objectOf(raw: string): Record<string, unknown> {
    try {
        const v: unknown = JSON.parse(raw);
        return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}
