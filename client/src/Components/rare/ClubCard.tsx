/**
 * «باشگاه بیماران» on the record's money tab (decisions/0335): the patient's points, level and the next one, the
 * last entries, and spending points on one of the clinic's rewards. A discount waits for finance in «تشویق و جریمه»;
 * a free service is given at the desk. Shown only while the clinic's club is on.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, Field, Modal } from '@/Components/ui';
import { faDate, faNum, money } from '@/lib/format';
import { Gift } from '@/lib/icons';

interface Reward { id: number; title: string; cost: number; kind: 'discount' | 'service'; amount: number | null }
export interface PatientClubProps {
    enabled: boolean;
    balance?: number;
    earned?: number;
    level?: string;
    next?: { name: string; needs: number } | null;
    history?: Array<{ id: number; delta: number; detail: string; created_at: string }>;
    rewards?: Reward[];
}

export default function ClubCard({ patientId, club }: { patientId: number; club: PatientClubProps }) {
    const [spending, setSpending] = useState(false);
    const [rewardId, setRewardId] = useState<number | ''>('');
    const [error, setError] = useState<string | null>(null);
    if (!club.enabled) return null;
    const balance = club.balance ?? 0;
    const affordable = (club.rewards ?? []).filter((r) => r.cost <= balance);
    const redeem = () =>
        router.post(`/patients/${patientId}/club/redeem`, { reward_id: rewardId }, {
            preserveScroll: true,
            onSuccess: () => { setSpending(false); setError(null); },
            onError: (e) => setError(e.reward_id ?? null),
        });
    return (
        <Card title={<span className="flex items-center gap-2"><Gift size={16} />باشگاه بیماران</span>} actions={affordable.length > 0 && <button type="button" className="btn-ghost text-[13px]" onClick={() => { setRewardId(affordable[0]!.id); setSpending(true); }}>خرج امتیاز</button>}>
            <div className="flex flex-wrap items-center gap-3">
                <p className="text-2xl font-bold">{faNum(balance)} <span className="text-[13px] font-normal text-muted">امتیاز</span></p>
                <Badge tone="brand">سطح {club.level}</Badge>
            </div>
            <p className="mt-1 text-[13px] text-muted">{club.next ? `${faNum(club.next.needs)} امتیاز دیگر تا سطح ${club.next.name}` : 'بالاترین سطح باشگاه'}</p>
            {!!club.history?.length && (
                <ul className="mt-3 grid gap-1 text-[13px]">
                    {club.history.slice(0, 5).map((h) => (
                        <li key={h.id} className="flex items-center gap-2">
                            <span className={`w-14 shrink-0 font-medium ${h.delta > 0 ? 'text-ok' : 'text-bad'}`} dir="ltr">{h.delta > 0 ? '+' : ''}{faNum(h.delta)}</span>
                            <span className="min-w-0 flex-1 truncate">{h.detail}</span>
                            <span className="shrink-0 text-faint">{faDate(h.created_at)}</span>
                        </li>
                    ))}
                </ul>
            )}
            <Modal open={spending} onClose={() => setSpending(false)} title="خرج امتیاز">
                <div className="grid gap-4">
                    <Field label="جایزه" error={error ?? undefined}>
                        <select className="input" value={rewardId} onChange={(e) => setRewardId(Number(e.target.value))}>
                            {affordable.map((r) => <option key={r.id} value={r.id}>{r.title} · {faNum(r.cost)} امتیاز{r.kind === 'discount' && r.amount ? ` · ${money(r.amount)}` : ''}</option>)}
                        </select>
                    </Field>
                    <p className="text-[12px] text-faint">تخفیف پس از تأیید مالی در «تشویق و جریمه» روی حساب بیمار می‌نشیند و اگر رد شود امتیاز برمی‌گردد. خدمت رایگان را همین حالا بدهید.</p>
                    <button type="button" className="btn-primary" onClick={redeem}>خرج امتیاز</button>
                </div>
            </Modal>
        </Card>
    );
}
