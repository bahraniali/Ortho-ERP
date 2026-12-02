/**
 * The read-back (decisions/0088, 0091): the recipient types the requested teeth again, ticks that they
 * will do just that and, on the link, gives their name. Used on the link page and by a colleague.
 */
import { useForm } from '@inertiajs/react';
import { toPersianDigits } from '@/lib/format';
import { CheckCircle2 } from '@/lib/icons';

export default function ReadBackForm({ action, count, withName = true }: { action: string; count: number; withName?: boolean }) {
    const form = useForm({ teeth: '', name: '', confirm: false });
    return (
        <form className="mt-5 grid gap-3 rounded-xl border border-line-strong p-4" onSubmit={(e) => { e.preventDefault(); form.post(action, { preserveScroll: true }); }}>
            <p className="font-medium">تأیید بازخوانی</p>
            <p className="text-[13px] text-muted">برای اطمینان از اینکه کار روی دندان درست انجام می‌شود، شمارهٔ {count ? `${toPersianDigits(String(count))} دندان درخواستی` : 'دندان‌ها'} را دوباره بنویسید (مثلاً ۱۴، ۲۴).</p>
            {count > 0 && <input className="input ltr min-h-11" placeholder="14, 24" value={form.data.teeth} onChange={(e) => form.setData('teeth', e.target.value)} />}
            {withName && <input className="input min-h-11" placeholder="نام و نام خانوادگی شما" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} />}
            <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" checked={form.data.confirm} onChange={(e) => form.setData('confirm', e.target.checked)} />نامه و کار درخواستی را خواندم و همین را انجام می‌دهم.</label>
            {Object.values(form.errors)[0] && <p role="alert" className="text-[13px] text-bad">{Object.values(form.errors)[0]}</p>}
            <button type="submit" className="btn-primary min-h-11" disabled={form.processing}><CheckCircle2 size={18} />ثبت تأیید</button>
        </form>
    );
}

