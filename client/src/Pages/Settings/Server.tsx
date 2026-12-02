/**
 * Settings → «سرور مطب» (desktop edition, docs/desktop/contract.md §13.2, decisions/0368): how the
 * clinic's other PCs reach this server: its addresses on the clinic's network, the fingerprint of
 * the certificate the server made for itself, and a QR the desktop app scans. The fingerprint is
 * what makes the connection safe: a PC that is told to trust this server compares it before it
 * does, so it must be read from this page, never from a message.
 */
import { useState } from 'react';
import { Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Copy, Download } from '@/lib/icons';

interface Props {
    addresses: string[];
    tls: boolean;
    fingerprint: { grouped: string; short: string } | null;
    link: string | null;
    qr: string | null;
    serverId: string;
    version: string;
}

export default function Server({ addresses, tls, fingerprint, link, qr, serverId, version }: Props) {
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        if (!link) return;
        await navigator.clipboard.writeText(link);
        setCopied(true);
    };
    return (
        <AppLayout title="سرور مطب">
            <PageHeader title="سرور مطب" subtitle="رایانه‌های دیگر مطب با این نشانی‌ها به این سرور وصل می‌شوند" />
            <div className="grid max-w-3xl gap-4">
                <Card title="نشانی در شبکهٔ مطب">
                    {addresses.length ? (
                        <ul className="grid gap-1">
                            {addresses.map((a) => <li key={a}><code className="ltr select-all rounded bg-canvas px-2 py-1 text-[14px]">{a}</code></li>)}
                        </ul>
                    ) : (
                        <EmptyState title="این رایانه به شبکه وصل نیست">کابل شبکه یا وای‌فای را بررسی کنید.</EmptyState>
                    )}
                    <p className="mt-3 text-[13px] text-muted">برنامهٔ ارتو کلینیک روی رایانه‌های دیگر معمولاً این سرور را خودش پیدا می‌کند. اگر پیدا نکرد، یکی از این نشانی‌ها را وارد کنید یا رمزینهٔ پایین را اسکن کنید.</p>
                </Card>
                {tls && (
                    <Card title="اثر انگشت گواهی امنیتی">
                        {fingerprint ? (
                            <div className="grid gap-3 text-[14px] leading-7">
                                <p>هنگام وصل کردن رایانهٔ تازه، این شانزده نویسه را با آنچه آن رایانه نشان می‌دهد مقایسه کنید. اگر یکی نبود وصل نکنید.</p>
                                <p className="ltr text-center text-[22px] font-bold tracking-widest">{fingerprint.short}</p>
                                <details>
                                    <summary className="cursor-pointer text-[13px] text-muted">اثر انگشت کامل</summary>
                                    <code className="ltr mt-2 block break-all rounded bg-canvas px-2 py-1 text-[12px]">{fingerprint.grouped}</code>
                                </details>
                                <div className="flex justify-end">
                                    <a href="/api/desktop/v1/ca.crt" className="btn-ghost text-[13px]"><Download size={16} />دریافت گواهی برای مرورگر</a>
                                </div>
                            </div>
                        ) : (
                            <EmptyState title="گواهی هنوز ساخته نشده است">سرویس سرور مطب را یک بار دوباره راه‌اندازی کنید.</EmptyState>
                        )}
                    </Card>
                )}
                {link && qr && (
                    <Card title="رمزینهٔ اتصال">
                        <div className="flex flex-wrap items-center gap-4">
                            <img src={qr} alt="رمزینهٔ اتصال به سرور مطب" className="size-48 rounded-lg border border-line bg-white" />
                            <div className="grid min-w-0 flex-1 gap-2 text-[13px]">
                                <p>برنامهٔ ارتو کلینیک روی رایانهٔ دیگر این رمزینه را می‌خواند یا پیوند آن را می‌پذیرد.</p>
                                <button type="button" className="btn-ghost justify-self-start text-[13px]" onClick={copy}><Copy size={16} />{copied ? 'کپی شد' : 'کپی پیوند اتصال'}</button>
                            </div>
                        </div>
                    </Card>
                )}
                <p className="ltr text-[12px] text-muted">server {serverId} · v{version}</p>
            </div>
        </AppLayout>
    );
}
