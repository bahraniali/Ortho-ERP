/**
 * A package discount above its editor's cap waits for approval (decisions/0307, offers' rule of decisions/0132: «منشی
 * تا سقف خودش، بیشتر با تأیید مدیر»): the file shows it waiting, and someone whose cap covers it approves it here.
 * The file cannot be started while it waits (treatments/fileDiscount.ts).
 */
import { router } from '@inertiajs/react';
import { Badge } from '@/Components/ui';
import { Check } from '@/lib/icons';

export default function DiscountWait({ planId, canApprove }: { planId: number; canApprove: boolean }) {
    return (
        <p className="flex flex-wrap items-center gap-2 text-[13px]">
            <Badge tone="warn">تخفیف منتظر تأیید</Badge>
            <span className="text-muted">تا تأیید، درمان‌های این پرونده شروع نمی‌شوند.</span>
            {canApprove && <button type="button" className="btn-secondary min-h-9 text-[13px]" onClick={() => router.post(route('plans.approve_discount', planId), {}, { preserveScroll: true })}><Check size={14} />تأیید تخفیف</button>}
        </p>
    );
}
