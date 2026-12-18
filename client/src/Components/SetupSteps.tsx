/**
 * One row per setup step (decisions/0012): done or not, why it matters, the page that does it and,
 * where allowed, a tick for "checked it" or "not needed". Coming steps are shown as coming.
 */
import { Link, router } from '@inertiajs/react';
import { Badge } from '@/Components/ui';
import { CheckCircle2, ChevronLeft } from '@/lib/icons';
import type { SetupStep } from '@/lib/setup';

export default function SetupSteps({ steps }: { steps: SetupStep[] }) {
    const mark = (s: SetupStep, done: boolean) => router.post(route('setup.mark', s.key), { done }, { preserveScroll: true });
    return (
        <ul className="divide-y divide-line">
            {steps.map((s) => (
                <li key={s.key} className={`flex items-start gap-3 px-4 py-3 sm:px-5 ${s.available ? '' : 'opacity-60'}`}>
                    <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${s.done ? 'bg-mint text-mint-ink' : 'border border-line text-faint'}`} aria-hidden>
                        {s.done && <CheckCircle2 size={18} />}
                    </span>
                    <div className="min-w-0 flex-1">
                        <p className="font-medium">{s.title}{!s.available && <span className="ms-2"><Badge>{s.moduleOff ? 'خاموش' : 'به‌زودی'}</Badge></span>}</p>
                        <p className="text-[12px] text-muted">{s.why}</p>
                        {s.moduleOff && <p className="mt-1 text-[12px] text-muted">این بخش ساخته شده و برای این مطب خاموش است؛ از «تنظیمات ← امکانات» روشن می‌شود.</p>}
                        {s.key === 'ortho_account' && !s.done && <p className="mt-1 text-[12px] text-muted">کیف پول مطب را در «پیام‌رسانی و کیف پول» وصل کنید یا یک بار با رمز عبور وارد شوید؛ حساب شما خودکار به ارتو وصل می‌شود.</p>}
                    </div>
                    {s.available && (
                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                            {s.markable && !s.done && <button type="button" className="btn-ghost text-[13px]" onClick={() => mark(s, true)}>انجام شد</button>}
                            {s.marked && <button type="button" className="btn-ghost text-[13px] text-muted" onClick={() => mark(s, false)}>برگرداندن</button>}
                            {s.route && <Link href={route(s.route)} className="btn-secondary min-h-10 text-[13px]">{s.done ? 'دیدن' : 'انجام'}<ChevronLeft size={16} /></Link>}
                        </div>
                    )}
                </li>
            ))}
        </ul>
    );
}
