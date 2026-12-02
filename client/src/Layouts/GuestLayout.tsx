/** The layout of the pages before sign-in (sign-in, install): one centred card with the app's name. */
import { Head, usePage } from '@inertiajs/react';
import type { ReactNode } from 'react';
import { Tooth } from '@/lib/icons';
import type { SharedProps } from '@/types';

export default function GuestLayout({ title, children }: { title: string; children: ReactNode }) {
    const { appName } = usePage<SharedProps>().props;
    return (
        <div className="flex min-h-screen items-center justify-center p-4">
            <Head title={title} />
            <div className="rise-in w-full max-w-sm">
                <div className="mb-6 flex flex-col items-center gap-2 text-center">
                    <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-navy text-white"><Tooth size={26} /></span>
                    <h1 className="text-title">{appName}</h1>
                </div>
                <div className="card p-5 sm:p-6">{children}</div>
            </div>
        </div>
    );
}
