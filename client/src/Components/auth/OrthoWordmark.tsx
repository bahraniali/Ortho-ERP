/**
 * The Latin «Ortho» lockup of the sign-in pages (design «الف · حلقهٔ شب», decisions/0382): the ring in the Ortho
 * gradient and the letters in the current text colour, so it reads on the white form and on the night panel alike.
 * Never: carry a clinic's own logo (that stays in the app's menu, decisions/0282).
 */
import { useId } from 'react';

/** The ring's gradient, shared with the night panel's ring so both are the same brand colours. */
export const ORTHO_GRADIENT = { from: '#7F95E8', to: '#A9B9F2' } as const;

/** The wordmark; `className` sets its width (the height follows). */
export function OrthoWordmark({ className = 'w-[120px]' }: { className?: string }) {
    const gradient = useId();
    return (
        <svg viewBox="398 374 768 218" role="img" aria-label="Ortho" className={`block h-auto ${className}`} style={{ direction: 'ltr' }}>
            <defs>
                <linearGradient id={gradient} x1="0" y1="0" x2="0.35" y2="1">
                    <stop offset="0" stopColor={ORTHO_GRADIENT.from} />
                    <stop offset="1" stopColor={ORTHO_GRADIENT.to} />
                </linearGradient>
            </defs>
            <circle cx="507.5" cy="482.5" r="96" fill="none" stroke={`url(#${gradient})`} strokeWidth="22" />
            <path
                d="M659.5 569.5V502.5A45 45 0 0 1 704.5 457.5H730 M799 417V539.5A30 30 0 0 0 829 569.5H844 M773 457.5H845 M896.5 398V569.5 M896.5 507.25A49.75 49.75 0 0 1 996 507.25V569.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="20"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <path d="M1097 458A56 56 0 1 1 1096.99 458Z" fill="none" stroke="currentColor" strokeWidth="20" />
        </svg>
    );
}
