/**
 * The night panel of the sign-in pages (design «الف · حلقهٔ شب», owner's choice 2026-12-16, decisions/0382): the Ortho
 * apps as chips, a soft glow, a ring that settles from an uneven loop into a circle (what orthodontics does), the
 * headline and subline the team sets in Ortho Core, and the O R T H O row with its English words.
 *
 * Rules it guarantees: on a phone it shrinks to the top of the page (wordmark, a smaller ring, the headline); for
 * people who ask their device for less motion the ring stays a circle, the glow does not pulse and the letters stay
 * still; it carries no form and no link, so nothing a person needs lives only here.
 * Never: take colours from the clinic's theme: it is the same night in every Ortho app.
 */
import { useEffect, useId, useState } from 'react';
import { ORTHO_GRADIENT, OrthoWordmark } from './OrthoWordmark';

/** The other Ortho apps one account opens, as the chips name them. */
const APPS = ['ارتو کلینیک', 'ارتو لب', 'ارتو اسمایل', 'ارتو اسپیس', 'ارتو کور'] as const;

/** The five steps under O R T H O, in English (owner's change 2026-12-16). */
const STEPS = [
    ['O', 'Out of alignment'],
    ['R', 'Recognize'],
    ['T', 'Transform'],
    ['H', 'Harmonize'],
    ['O', 'Order'],
] as const;

/** A perfect circle and the uneven loop it starts from, as the mockup draws them (viewBox 0 0 100 100). */
const CIRCLE =
    'M50.0 10.0C59.4 10.0 68.5 13.3 75.7 19.4C82.9 25.4 87.8 33.8 89.4 43.1C91.0 52.3 89.3 61.9 84.6 70.0C79.9 78.1 72.5 84.4 63.7 87.6C54.8 90.8 45.2 90.8 36.3 87.6C27.5 84.4 20.1 78.1 15.4 70.0C10.7 61.9 9.0 52.3 10.6 43.1C12.2 33.8 17.1 25.4 24.3 19.4C31.5 13.3 40.6 10.0 50.0 10.0Z';
const UNEVEN =
    'M50.0 10.0C59.4 10.0 70.1 10.1 78.0 16.7C85.8 23.3 86.3 34.4 87.9 43.3C89.5 52.2 91.3 62.4 86.4 71.0C81.4 79.6 71.1 82.2 62.8 85.2C54.5 88.3 45.0 92.3 35.8 89.0C26.6 85.7 17.8 80.3 12.8 71.5C7.7 62.7 11.0 52.2 12.6 43.4C14.1 34.6 16.3 24.8 23.6 18.6C31.0 12.4 40.6 10.0 50.0 10.0Z';

/** One loop of the ring, the glow and the letters, so the three move together. */
const LOOP_SECONDS = 7;

/** Whether the person's device asks for less motion, following changes while the page is open. */
function usePrefersReducedMotion(): boolean {
    const query = '(prefers-reduced-motion: reduce)';
    const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
    useEffect(() => {
        const list = window.matchMedia(query);
        const changed = () => setReduced(list.matches);
        list.addEventListener('change', changed);
        return () => list.removeEventListener('change', changed);
    }, []);
    return reduced;
}

/**
 * The panel. `headline` and `subline` come from Core's `SIGN_IN_PAGE`; `showSteps` false hides the O R T H O row;
 * `appName` is shown beside the wordmark on a phone, where the form's own header is not on screen with it.
 */
export function NightPanel({ headline, subline, showSteps, appName, className = '' }: { headline: string; subline: string; showSteps: boolean; appName: string; className?: string }) {
    const reduced = usePrefersReducedMotion();
    return (
        <aside className={`relative flex flex-col justify-between gap-6 overflow-hidden bg-[#161A2E] text-[#ECEEF4] ${className}`}>
            <div aria-hidden="true" className="night-glow pointer-events-none absolute left-1/2 top-[150px] size-[360px] -translate-x-1/2 -translate-y-1/2 rounded-full lg:top-[42%] lg:size-[560px]" style={{ background: 'radial-gradient(circle, rgba(127,149,232,.38) 0%, rgba(127,149,232,0) 65%)' }} />

            <div className="relative flex items-center justify-between text-[#F2F3F5] lg:hidden">
                <OrthoWordmark className="w-[92px]" />
                <span className="text-[12px] text-[#A7ACBC]">{appName}</span>
            </div>
            <ul className="relative hidden flex-wrap gap-2 lg:flex" aria-label="برنامه‌های ارتو">
                {APPS.map((app) => (
                    <li key={app} className="rounded-full border border-[rgba(175,192,245,.28)] bg-[rgba(127,149,232,.08)] px-3 py-1 text-[12px] text-[#C9D3F5]">{app}</li>
                ))}
            </ul>

            <div className="relative flex flex-col items-center gap-[18px] text-center lg:gap-7">
                <Ring reduced={reduced} />
                <div className="flex flex-col gap-2.5">
                    <p className="font-display text-[24px] font-extrabold leading-[1.4] lg:text-[40px] lg:leading-[1.35]">{headline}</p>
                    <p className="hidden text-[16px] leading-[1.8] text-[#A7ACBC] lg:block">{subline}</p>
                </div>
            </div>

            {showSteps ? <Steps reduced={reduced} /> : <span className="hidden lg:block" />}
        </aside>
    );
}

/** The ring: an uneven loop that settles into a circle and back, or a still circle when motion is reduced. */
function Ring({ reduced }: { reduced: boolean }) {
    const gradient = useId();
    return (
        <svg viewBox="0 0 100 100" className="size-[150px] lg:size-[250px]" role="img" aria-label="حلقهٔ ناهماهنگی که کامل می‌شود">
            <defs>
                <linearGradient id={gradient} x1="0" y1="0" x2="0.35" y2="1">
                    <stop offset="0" stopColor={ORTHO_GRADIENT.from} />
                    <stop offset="1" stopColor={ORTHO_GRADIENT.to} />
                </linearGradient>
            </defs>
            <path fill="none" stroke={`url(#${gradient})`} strokeWidth="5" strokeLinecap="round" d={CIRCLE}>
                {!reduced && (
                    <animate
                        attributeName="d"
                        dur={`${LOOP_SECONDS}s`}
                        repeatCount="indefinite"
                        calcMode="spline"
                        keyTimes="0;0.4;0.8;0.95;1"
                        keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1"
                        values={[UNEVEN, CIRCLE, CIRCLE, UNEVEN, UNEVEN].join(';')}
                    />
                )}
            </path>
        </svg>
    );
}

/** O R T H O with a word under each letter; each letter lights up in turn (still when motion is reduced). Desktop only. */
function Steps({ reduced }: { reduced: boolean }) {
    return (
        <ol dir="ltr" lang="en" className="relative hidden grid-cols-5 gap-2 border-t border-[#2D334A] pt-[18px] text-center text-[11px] text-[#8A91AA] lg:grid">
            {STEPS.map(([letter, word], i) => (
                <li key={word}>
                    <b className={`block text-[22px] font-bold text-[#5D6688] ${reduced ? '' : 'night-step'}`} style={reduced ? undefined : { animationDelay: `${i * 0.6}s` }} aria-hidden="true">
                        {letter}
                    </b>
                    <span className="sr-only">{letter}: </span>
                    {word}
                </li>
            ))}
        </ol>
    );
}
