import { describe, expect, it } from 'vitest';
import { signInPageOf } from '../../shared/signInPage.js';

/** The sign-in page's texts from Core's `SIGN_IN_PAGE` (decisions/0382): defaults field by field, never a refusal. */
describe('signInPageOf', () => {
    const defaults = {
        headline: 'لبخند از اینجا شروع می‌شود',
        subline: 'یک حساب ارتو برای همهٔ برنامه‌های ارتو.',
        formTitle: 'ورود به ارتو کلینیک',
        formSubtitle: 'با همان حساب ارتو که در همهٔ برنامه‌های ارتو دارید.',
        passwordButton: 'ورود',
        codeButton: 'دریافت کد ورود',
        footer: 'ارتو · لبخند از اینجا شروع می‌شود',
        showSteps: true,
    };

    it('gives every default, with the app’s name, when nothing is set', () => {
        expect(signInPageOf('', 'ارتو کلینیک')).toEqual(defaults);
    });

    it('takes each text the team set and puts the app’s name in place of {app}', () => {
        const raw = JSON.stringify({ headline: ' سلام ', formTitle: 'خوش آمدید به {app}', passwordButton: 'بزن بریم', showSteps: false });
        expect(signInPageOf(raw, 'ارتو کلینیک')).toEqual({ ...defaults, headline: 'سلام', formTitle: 'خوش آمدید به ارتو کلینیک', passwordButton: 'بزن بریم', showSteps: false });
    });

    it('keeps the default for a field that is empty, not a string or too long', () => {
        const raw = JSON.stringify({ headline: '   ', subline: 12, codeButton: 'x'.repeat(31), footer: 'y'.repeat(120), showSteps: 'no' });
        expect(signInPageOf(raw, 'ارتو کلینیک')).toEqual({ ...defaults, footer: 'y'.repeat(120) });
    });

    it('gives all the defaults for a value that is not JSON or not an object', () => {
        for (const raw of ['{not json', '"text"', '[1,2]', 'null', '42']) expect(signInPageOf(raw, 'ارتو کلینیک')).toEqual(defaults);
    });
});
