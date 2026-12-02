/**
 * «نسخهٔ تازه» on «خانه» for a self-hosted public install (decisions/0376): a newer version is out, and the one command
 * that installs it on the server. In Components/rare/: only such a server, and only while it runs an older version,
 * draws it, so the dashboard loads it with `lazy()` and every other server's first page stays as small (decisions/0106).
 * Never: show on a server that takes its updates from Ortho Core (the server sends no notice there).
 */
import { useState } from 'react';
import { toPersianDigits } from '@/lib/format';
import { RefreshCw } from '@/lib/icons';

/** What the server sends as the dashboard's `update` prop; null when the server is current or takes Core's updates. */
export interface PublicUpdateProps { version: string; notes_url: string | null }

const COMMAND = 'sudo ortho-clinic-update';

/** The notice card: the version, a link to its notes and the command, with a copy button. */
export default function PublicUpdateNotice({ version, notes_url }: PublicUpdateProps) {
    const [copied, setCopied] = useState(false);
    const copy = () => navigator.clipboard?.writeText(COMMAND).then(() => setCopied(true), () => undefined);
    return (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-[14px] leading-7 lg:col-span-3">
            <RefreshCw size={20} className="shrink-0 text-brand-600" />
            <div className="min-w-0 flex-1">
                <p className="font-bold">نسخهٔ <span dir="ltr">{toPersianDigits(version)}</span> برنامه آماده است</p>
                <p className="text-[13px]">
                    برای نصب، این دستور را روی سرور اجرا کنید: <code dir="ltr" className="rounded bg-surface px-1.5">{COMMAND}</code>
                    {notes_url && <> · <a href={notes_url} target="_blank" rel="noreferrer" className="underline">تغییرات این نسخه</a></>}
                </p>
            </div>
            <button type="button" onClick={copy} className="btn-secondary text-[13px]">{copied ? 'کپی شد' : 'کپی دستور'}</button>
        </div>
    );
}
