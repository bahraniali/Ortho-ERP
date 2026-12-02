/**
 * «راه‌اندازی مطب» (roadmap phase 2.2, decisions/0012): every setup step in the owner's order —
 * connect the apps, the clinic's features, the lab, then Ortho.ir and Space.
 */
import { router } from '@inertiajs/react';
import SetupSteps from '@/Components/SetupSteps';
import { Card, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import type { SetupState } from '@/lib/setup';

export default function Setup({ setup, groups }: { setup: SetupState; groups: Record<SetupState['steps'][number]['group'], string> }) {
    const hide = (hidden: boolean) => router.post(route('setup.hidden'), { hidden }, { preserveScroll: true });
    return (
        <AppLayout title="راه‌اندازی مطب">
            <PageHeader title="راه‌اندازی مطب" subtitle={`${faNum(setup.done)} از ${faNum(setup.total)} مرحله انجام شده`}
                actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => hide(!setup.hidden)}>{setup.hidden ? 'نمایش در خانه' : 'پنهان از خانه'}</button>} />
            <div className="mb-4 h-2 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuemin={0} aria-valuemax={setup.total} aria-valuenow={setup.done}>
                <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${setup.total ? (100 * setup.done) / setup.total : 0}%` }} />
            </div>
            {setup.welcome && <Card className="mb-4"><p className="leading-7">{setup.welcome}</p></Card>}
            <div className="grid gap-4">
                {(Object.keys(groups) as Array<keyof typeof groups>).map((g, i) => (
                    <Card key={g} title={`${faNum(i + 1)}. ${groups[g]}`} padded={false}>
                        <SetupSteps steps={setup.steps.filter((s) => s.group === g)} />
                    </Card>
                ))}
            </div>
        </AppLayout>
    );
}
