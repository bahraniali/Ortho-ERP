/**
 * «کار باز این بیمار» (phase 7.3, decisions/0191): what still waits for someone on this patient, at the
 * top of the record (domain/patients/openWork.ts). Late items come first and are marked; an item with a
 * page opens it, the rest are done in their section below. Display only.
 */
import { Link } from '@inertiajs/react';
import type { ComponentType } from 'react';
import { Hourglass, ListCheck, Pencil, Receipt, Route } from '@/lib/icons';

/** One piece of open work, as the server sends it. */
export interface OpenWork {
    key: string;
    kind: 'task' | 'stage' | 'extra' | 'offer' | 'signature';
    title: string;
    detail: string | null;
    warn: boolean;
    link: { route: string; id: number } | null;
}

const ICONS: Record<OpenWork['kind'], ComponentType<{ size?: number }>> = { task: ListCheck, stage: Route, extra: Receipt, offer: Receipt, signature: Pencil };

/** The bar; nothing when the patient has no open work. */
export default function OpenWorkBar({ items }: { items: OpenWork[] }) {
    if (!items.length) return null;
    return (
        <section aria-label="کار باز این بیمار" className="rounded-2xl border border-line bg-surface px-3 py-2.5">
            <p className="mb-2 flex items-center gap-1.5 text-[13px] font-medium"><Hourglass size={16} />کار باز این بیمار</p>
            <ul className="flex gap-2 overflow-x-auto pb-1">
                {items.map((w) => {
                    const Icon = ICONS[w.kind];
                    const body = (
                        <>
                            <Icon size={15} />
                            <span className="whitespace-nowrap">{w.title}</span>
                            {w.detail && <span className="whitespace-nowrap text-faint">· {w.detail}</span>}
                        </>
                    );
                    const cls = `flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[12px] ${w.warn ? 'border-bad/40 bg-bad/5 text-bad' : 'border-line text-muted'}`;
                    return <li key={w.key} className="shrink-0">{w.link ? <Link href={route(w.link.route, w.link.id)} className={`${cls} hover:bg-canvas`}>{body}</Link> : <span className={cls}>{body}</span>}</li>;
                })}
            </ul>
        </section>
    );
}
