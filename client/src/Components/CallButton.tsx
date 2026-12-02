/**
 * A phone number that can be called, the one way the clinic's screens dial (decisions/0139, 0300). With the
 * clinic's Telefonchy line and an extension of one's own (`canCall`) a tap rings one's own phone first and then
 * the number, and asks how the call went; otherwise it is a `tel:` link for the device in hand, and when the
 * person comes back to the app the same «نتیجه چه شد؟» sheet asks how it went (owner's go 2026-11-09), so every
 * call leaves its trace in the record and closes the person's call tasks.
 *
 * Rules: a number with neither patient nor enquiry (a «تماس برگشتی» from an unknown caller) always dials from the
 * phone in hand, since Telefonchy calls only numbers of the clinic's records; the sheets are loaded only when
 * needed (Components/rare/, decisions/0106).
 * Never: record a call nobody confirmed; closing the sheet records nothing.
 */
import { usePage } from '@inertiajs/react';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { toPersianDigits } from '@/lib/format';
import { Phone } from '@/lib/icons';
import type { SharedProps } from '@/types';

const CallSheet = lazy(() => import('@/Components/rare/CallSheet'));
const ManualCallSheet = lazy(() => import('@/Components/rare/ManualCallSheet'));

/**
 * How long to wait for the dialler to hide the page before asking anyway: a computer whose `tel:` opens a dialog
 * (or nothing) never leaves the page, and the person should still be able to record the call.
 */
const NO_DIALLER_MS = 3000;

/** After a `tel:` tap: true once the person is back on the page (or no dialler took it), to ask the result. */
function useAskOnReturn(): [boolean, () => void, () => void] {
    const [ask, setAsk] = useState(false);
    const armed = useRef<{ hidden: boolean; timer: number } | null>(null);
    useEffect(() => {
        const onVisibility = () => {
            const a = armed.current;
            if (!a) return;
            if (document.visibilityState === 'hidden') {
                a.hidden = true;
                window.clearTimeout(a.timer);
            } else if (a.hidden) {
                armed.current = null;
                setAsk(true);
            }
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            document.removeEventListener('visibilitychange', onVisibility);
            if (armed.current) window.clearTimeout(armed.current.timer);
        };
    }, []);
    const arm = () => {
        if (armed.current) window.clearTimeout(armed.current.timer);
        const timer = window.setTimeout(() => {
            if (armed.current && !armed.current.hidden) {
                armed.current = null;
                setAsk(true);
            }
        }, NO_DIALLER_MS);
        armed.current = { hidden: false, timer };
    };
    return [ask, arm, () => setAsk(false)];
}

export default function CallButton({ number, patientId, leadId, className = '', children }: { number: string; patientId?: number; leadId?: number; className?: string; children?: ReactNode }) {
    const { canCall } = usePage<SharedProps>().props;
    const [open, setOpen] = useState(false);
    const [ask, arm, done] = useAskOnReturn();
    const label = children ?? <><Phone size={14} />{toPersianDigits(number)}</>;
    const classes = `ltr inline-flex items-center gap-1 hover:text-brand-700 ${className}`;
    if (canCall && (patientId || leadId)) {
        return (
            <>
                <button type="button" className={classes} onClick={() => setOpen(true)} aria-label={`تماس با ${number}`}>{label}</button>
                {open && <Suspense fallback={null}><CallSheet number={number} patientId={patientId} leadId={leadId} onClose={() => setOpen(false)} /></Suspense>}
            </>
        );
    }
    return (
        <>
            <a href={`tel:${number}`} className={classes} onClick={arm} aria-label={`تماس با ${number}`}>{label}</a>
            {ask && <Suspense fallback={null}><ManualCallSheet number={number} patientId={patientId} leadId={leadId} onClose={done} /></Suspense>}
        </>
    );
}
