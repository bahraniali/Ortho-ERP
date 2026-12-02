/** The public terms of use and privacy notice (server/src/domain/system/legal.ts). */
import { Head, Link } from '@inertiajs/react';
import { toPersianDigits } from '@/lib/format';

interface Section { title: string; paragraphs: string[] }

export default function Legal({ title, version, sections }: { title: string; version: string; sections: Section[] }) {
    return (
        <main className="mx-auto max-w-2xl px-4 py-10">
            <Head title={title} />
            <h1 className="text-title mb-1">{title}</h1>
            <p className="mb-6 text-[13px] text-muted">ارتو کلینیک، نسخهٔ {toPersianDigits(version)}</p>
            <div className="card grid gap-6 p-5 sm:p-6">
                {sections.map((s) => (
                    <section key={s.title}>
                        <h2 className="mb-2 font-semibold">{s.title}</h2>
                        {s.paragraphs.map((p) => <p key={p} className="mb-2 leading-7 text-[14px]">{p}</p>)}
                    </section>
                ))}
            </div>
            <nav className="mt-6 flex justify-center gap-4 text-[13px] text-muted">
                <Link href={route('terms')}>شرایط استفاده</Link>
                <Link href={route('privacy')}>حریم خصوصی</Link>
                <Link href={route('login')}>ورود</Link>
            </nav>
        </main>
    );
}
