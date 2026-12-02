/**
 * The patient portal's layout: one column for phones, the clinic's name on top, and the mirror banner when the
 * portal is served from a cloud copy.
 */
import { Head, Link, router, usePage } from '@inertiajs/react';
import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import ErrorBoundary from '@/Components/ErrorBoundary';
import { toPersianDigits } from '@/lib/format';
import { LogOut, Tooth } from '@/lib/icons';
import type { SharedProps } from '@/types';

const MirrorBanner = lazy(() => import('@/Components/rare/MirrorBanner'));

/** The patient portal: a single column for phones, the clinic's name on top. */
export default function PortalLayout({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
    const page = usePage<SharedProps>();
    const { portal, flash, appName } = page.props;
    const [toast, setToast] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
    useEffect(() => {
        if (flash.success) setToast({ tone: 'ok', text: flash.success });
        else if (flash.error) setToast({ tone: 'bad', text: flash.error });
    }, [flash.success, flash.error]);
    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(null), 6000);
        return () => clearTimeout(t);
    }, [toast]);
    return (
        <div className="min-h-screen">
            <Head title={title} />
            <header className="sticky top-0 z-20 border-b border-line bg-surface/90 backdrop-blur">
                <div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-4">
                    <Link href={route('portal')} className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-navy text-white"><Tooth size={18} /></span>
                        <span className="min-w-0">
                            <span className="block truncate font-bold leading-5">{portal?.clinic.name ?? appName}</span>
                            {portal && <span className="ltr block truncate text-right text-[12px] leading-4 text-faint">{toPersianDigits(portal.mobile)}</span>}
                        </span>
                    </Link>
                    {actions}
                    <button className="btn-ghost min-h-11 min-w-11" title="خروج" aria-label="خروج" onClick={() => router.post(route('portal.logout'))}><LogOut size={18} /></button>
                </div>
            </header>
            {page.props.deployment?.readOnly && <Suspense fallback={null}><MirrorBanner /></Suspense>}
            <main className="mx-auto max-w-2xl px-4 pt-5 pb-16"><ErrorBoundary key={page.url}>{children}</ErrorBoundary></main>
            {toast && (
                <div role="status" className={`toast-in fixed inset-x-4 bottom-5 z-50 mx-auto max-w-md rounded-2xl px-4 py-3 text-white shadow-float ${toast.tone === 'ok' ? 'bg-ok' : 'bg-bad'}`}>
                    {toast.text}
                </div>
            )}
        </div>
    );
}
