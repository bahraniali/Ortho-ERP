/**
 * Settings → «باشگاه بیماران» (decisions/0335): switch the club on, set the points of each event and the levels, and
 * the rewards points buy. Off by default; switching it on earns only from then. A discount reward reaches the patient's
 * account through finance's approval in «تشویق و جریمه»; a reward is switched off, never deleted.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum, money, moneyUnitLabel } from '@/lib/format';
import MoneyInput from '@/Components/MoneyInput';
import { Gift, Pencil, Plus, Trash2 } from '@/lib/icons';
import { CLUB_EVENTS, CLUB_REWARD_KINDS, type ClubEvent, type ClubLevel, type ClubRewardKind } from '../../../../shared/club';

interface Reward { id: number; title: string; cost: number; kind: ClubRewardKind; amount: number | null; is_active: boolean }
interface Props { settings: { enabled: boolean; points: Record<ClubEvent, number>; levels: ClubLevel[] }; rewards: Reward[] }

const EVENTS = Object.keys(CLUB_EVENTS) as ClubEvent[];

export default function Club({ settings, rewards }: Props) {
    const form = useForm({ enabled: settings.enabled, points: settings.points, levels: settings.levels });
    const [editing, setEditing] = useState<Reward | 'new' | null>(null);
    const errors = form.errors as Record<string, string | undefined>;
    const setLevel = (i: number, patch: Partial<ClubLevel>) => form.setData('levels', form.data.levels.map((l, j) => (j === i ? { ...l, ...patch } : l)));
    return (
        <AppLayout title="باشگاه بیماران">
            <PageHeader title="باشگاه بیماران" subtitle="بیمار برای کارهایی که مطب می‌خواهد امتیاز می‌گیرد، با امتیاز به سطح بالاتر می‌رسد و امتیازش را در پذیرش خرج جایزه می‌کند. امتیاز و سطح در اپ بیمار هم دیده می‌شود." />
            <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); form.put(route('settings.club.update'), { preserveScroll: true }); }}>
                <Card>
                    <Toggle checked={form.data.enabled} onChange={(v) => form.setData('enabled', v)} label="باشگاه روشن است" />
                    <p className="mt-2 text-[13px] text-muted">{settings.enabled ? 'خاموش کردن، امتیاز تازه را متوقف می‌کند؛ امتیازهای گرفته‌شده می‌مانند.' : 'از لحظهٔ روشن شدن امتیاز داده می‌شود؛ کارهای پیش از آن امتیاز نمی‌گیرند.'}</p>
                </Card>
                <Card title="امتیاز هر کار">
                    <div className="grid gap-4 sm:grid-cols-2">
                        {EVENTS.map((k) => (
                            <Field key={k} label={CLUB_EVENTS[k].label} hint={`${CLUB_EVENTS[k].hint} صفر یعنی امتیازی ندارد.`} error={errors[`points.${k}`]}>
                                <input className="input" inputMode="numeric" value={form.data.points[k]} onChange={(e) => form.setData('points', { ...form.data.points, [k]: Number(e.target.value.replace(/\D/g, '') || 0) })} />
                            </Field>
                        ))}
                    </div>
                </Card>
                <Card title="سطح‌ها" actions={form.data.levels.length < 8 && <button type="button" className="btn-ghost text-[13px]" onClick={() => form.setData('levels', [...form.data.levels, { name: '', min: 0 }])}><Plus size={16} />سطح تازه</button>}>
                    <p className="mb-3 text-[13px] text-muted">سطح با امتیازی که بیمار گرفته بالا می‌رود و با خرج امتیاز پایین نمی‌آید. سطح اول از صفر شروع می‌شود.</p>
                    <ul className="grid gap-3">
                        {form.data.levels.map((l, i) => (
                            <li key={i} className="grid grid-cols-[1fr_8rem_auto] items-end gap-2">
                                <Field label={i === 0 ? 'نام سطح' : undefined}><input className="input" value={l.name} onChange={(e) => setLevel(i, { name: e.target.value })} /></Field>
                                <Field label={i === 0 ? 'از امتیاز' : undefined}><input className="input" inputMode="numeric" value={l.min} onChange={(e) => setLevel(i, { min: Number(e.target.value.replace(/\D/g, '') || 0) })} /></Field>
                                <button type="button" className="btn-ghost" aria-label="حذف سطح" disabled={form.data.levels.length < 2} onClick={() => form.setData('levels', form.data.levels.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                            </li>
                        ))}
                    </ul>
                    {(errors.levels || Object.entries(errors).find(([k]) => k.startsWith('levels.'))?.[1]) && <p className="mt-2 text-[13px] text-bad">{errors.levels ?? Object.entries(errors).find(([k]) => k.startsWith('levels.'))?.[1]}</p>}
                </Card>
                <div><button type="submit" className="btn-primary" disabled={form.processing}>ذخیرهٔ تنظیمات</button></div>
            </form>
            <Card className="mt-5" title={<span className="flex items-center gap-2"><Gift size={16} />جایزه‌ها</span>} actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => setEditing('new')}><Plus size={16} />جایزهٔ تازه</button>}>
                {!rewards.length ? (
                    <EmptyState title="هنوز جایزه‌ای تعریف نشده است.">مثلاً «تخفیف ویزیت» با مبلغ تخفیف، یا «جرم‌گیری رایگان» که در پذیرش داده می‌شود.</EmptyState>
                ) : (
                    <ul className="divide-y divide-line">
                        {rewards.map((r) => (
                            <li key={r.id} className="flex items-start gap-3 py-3">
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2 font-medium">{r.title}{!r.is_active && <Badge>خاموش</Badge>}</p>
                                    <p className="text-[13px] text-muted">{faNum(r.cost)} امتیاز · {r.kind === 'discount' && r.amount ? `تخفیف ${money(r.amount)}` : CLUB_REWARD_KINDS[r.kind]}</p>
                                </div>
                                <button type="button" className="btn-ghost text-[13px]" onClick={() => setEditing(r)}><Pencil size={16} />ویرایش</button>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
            {editing && <RewardForm reward={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
        </AppLayout>
    );
}

function RewardForm({ reward, onClose }: { reward: Reward | null; onClose: () => void }) {
    const form = useForm({ title: reward?.title ?? '', cost: reward?.cost ?? 100, kind: reward?.kind ?? ('discount' as ClubRewardKind), amount: reward?.amount ?? 0, is_active: reward?.is_active ?? true });
    const submit = () => {
        const opts = { preserveScroll: true, onSuccess: onClose };
        if (reward) form.put(route('settings.club_rewards.update', reward.id), opts);
        else form.post(route('settings.club_rewards.store'), opts);
    };
    return (
        <Modal open onClose={onClose} title={reward ? 'ویرایش جایزه' : 'جایزهٔ تازه'}>
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                <Field label="نام جایزه" error={form.errors.title}><input className="input" placeholder="تخفیف ویزیت" value={form.data.title} onChange={(e) => form.setData('title', e.target.value)} /></Field>
                <Field label="امتیاز لازم" error={form.errors.cost}><input className="input" inputMode="numeric" value={form.data.cost} onChange={(e) => form.setData('cost', Number(e.target.value.replace(/\D/g, '') || 0))} /></Field>
                <Field label="نوع" error={form.errors.kind}>
                    <select className="input" value={form.data.kind} onChange={(e) => form.setData('kind', e.target.value as ClubRewardKind)}>
                        {(Object.keys(CLUB_REWARD_KINDS) as ClubRewardKind[]).map((k) => <option key={k} value={k}>{CLUB_REWARD_KINDS[k]}</option>)}
                    </select>
                </Field>
                {form.data.kind === 'discount' && (
                    <Field label={`مبلغ تخفیف (${moneyUnitLabel()})`} hint="پس از تأیید مالی در «تشویق و جریمه» روی حساب بیمار می‌نشیند." error={form.errors.amount}>
                        <MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} />
                    </Field>
                )}
                {reward && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="بیمار می‌تواند این جایزه را بگیرد" />}
                <div className="flex gap-2">
                    <button type="submit" className="btn-primary" disabled={form.processing}>ذخیره</button>
                    <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                </div>
            </form>
        </Modal>
    );
}
