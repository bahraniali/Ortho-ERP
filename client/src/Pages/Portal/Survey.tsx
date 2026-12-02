/**
 * The survey after a visit (/s/<token>, decisions/0112): five stars and a comment, once. After a good
 * score, the link to introduce a friend. No sign-in; nothing from the record is shown.
 */
import { useForm, usePage } from '@inertiajs/react';
import { useState } from 'react';
import GuestLayout from '@/Layouts/GuestLayout';
import { CheckCircle2, Copy, Send, Star } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Props { token: string; state: 'open' | 'answered' | 'expired'; clinic: string; first_name: string; referral: string | null }

export default function Survey({ token, state, clinic, first_name, referral }: Props) {
    const { errors } = usePage<SharedProps>().props;
    const form = useForm({ score: 0, comment: '' });
    const [copied, setCopied] = useState(false);
    if (state !== 'open') {
        return (
            <GuestLayout title="نظرسنجی">
                <p className="text-[13px] text-muted">{clinic}</p>
                {state === 'answered' ? <p className="mt-3 flex items-center gap-2 text-[15px] text-ok"><CheckCircle2 size={20} />سپاس از نظرتان، {first_name}.</p> : <p className="mt-3 text-[14px]">مهلت این نظرسنجی تمام شده است.</p>}
                {referral && (
                    <div className="mt-5 grid gap-2 rounded-xl border border-line p-3 text-[14px]">
                        <p>اگر دوستی هم به درمان ارتودنسی فکر می‌کند، این لینک را برایش بفرستید تا مطب با او تماس بگیرد:</p>
                        <button type="button" className="btn-secondary min-h-11" onClick={async () => { await navigator.clipboard.writeText(referral); setCopied(true); }}><Copy size={18} />{copied ? 'کپی شد' : 'کپی لینک معرفی'}</button>
                    </div>
                )}
            </GuestLayout>
        );
    }
    return (
        <GuestLayout title="نظرسنجی">
            <p className="text-[13px] text-muted">{clinic}</p>
            <h2 className="mt-1 text-lg font-bold">{first_name} عزیز، ویزیتتان چطور بود؟</h2>
            <form className="mt-4 grid gap-4" onSubmit={(e) => { e.preventDefault(); form.post(`/s/${token}`, { preserveScroll: true }); }}>
                {(errors.form || errors.score) && <p role="alert" className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{errors.form || 'یک تا پنج ستاره بدهید.'}</p>}
                <div className="flex justify-center gap-2" role="radiogroup" aria-label="امتیاز">
                    {[1, 2, 3, 4, 5].map((n) => (
                        <button key={n} type="button" role="radio" aria-checked={form.data.score === n} aria-label={`${n} از ۵`} className="min-h-11 min-w-11" onClick={() => form.setData('score', n)}>
                            <Star size={32} className={n <= form.data.score ? 'fill-warn text-warn' : 'text-faint'} />
                        </button>
                    ))}
                </div>
                <textarea className="input min-h-24" placeholder="اگر نکته‌ای دارید بنویسید (اختیاری)" value={form.data.comment} onChange={(e) => form.setData('comment', e.target.value)} />
                <button type="submit" className="btn-primary min-h-11" disabled={form.processing || !form.data.score}><Send size={18} />فرستادن</button>
            </form>
        </GuestLayout>
    );
}
