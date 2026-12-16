/**
 * The staff sign-in page's frame, design «الف · حلقهٔ شب» (owner's choice 2026-12-16, decisions/0382). On a computer:
 * one white card on the page, the form column at the start side (right, ~500px: the Ortho wordmark and the app's
 * name, the form, a small footer) and the night panel beside it. On a phone: the night panel on top and the form in a
 * white sheet under it. The form is rendered once, so its fields, focus and errors never exist twice.
 *
 * Rules it guarantees: every text the team sets in Ortho Core arrives through `page` (Core's `SIGN_IN_PAGE`, with this
 * app's defaults already in place); the form's own colours are the app's tokens, only the night panel has its own.
 * Never: hold a form's logic; the pages that use it (Auth/Login) keep their behaviour.
 */
import { Head, usePage } from '@inertiajs/react';
import type { ReactNode } from 'react';
import { NightPanel } from '@/Components/auth/NightPanel';
import { OrthoWordmark } from '@/Components/auth/OrthoWordmark';
import type { SignInPage } from '../../../shared/signInPage';
import type { SharedProps } from '@/types';

/** `title` is the browser tab's; `page` the resolved texts; `children` the form under the page's heading. */
export default function SignInLayout({ title, page, children }: { title: string; page: SignInPage; children: ReactNode }) {
    const { appName } = usePage<SharedProps>().props;
    return (
        <div className="flex min-h-dvh bg-[#161A2E] lg:bg-canvas lg:p-10">
            <Head title={title} />
            <div className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col lg:flex-row lg:overflow-hidden lg:rounded-[32px] lg:bg-surface lg:shadow-[0_40px_80px_-40px_rgba(22,26,46,.45)]">
                <main className="rise-in relative flex flex-1 flex-col gap-8 rounded-t-[28px] bg-surface px-6 pb-6 pt-7 lg:w-[500px] lg:flex-none lg:justify-between lg:rounded-none lg:px-16 lg:py-11">
                    <div className="hidden items-center justify-between text-ink lg:flex">
                        <OrthoWordmark />
                        <span className="text-[13px] text-muted">{appName}</span>
                    </div>
                    <div className="flex flex-col gap-[22px]">
                        <div className="flex flex-col gap-1.5">
                            <h1 className="font-display text-[24px] font-extrabold leading-[1.4] text-ink lg:text-[28px]">{page.formTitle}</h1>
                            <p className="text-[14px] leading-[1.8] text-muted">{page.formSubtitle}</p>
                        </div>
                        {children}
                    </div>
                    <p className="text-[12px] text-faint">© {page.footer}</p>
                </main>
                <NightPanel
                    headline={page.headline}
                    subline={page.subline}
                    showSteps={page.showSteps}
                    appName={appName}
                    className="order-first px-6 pb-8 pt-7 lg:order-none lg:m-2 lg:flex-1 lg:rounded-[28px] lg:px-14 lg:py-11"
                />
            </div>
        </div>
    );
}
