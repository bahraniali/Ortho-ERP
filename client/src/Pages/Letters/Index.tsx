/**
 * «نامه‌ها» (phase 6, decisions/0086): the clinic's letters and referrals, newest first, by status;
 * «برای من» narrows them to the letters colleagues sent this person (decisions/0091).
 * A letter is written from the patient's page; this list finds it again.
 */
import { Link, router } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort } from '@/lib/format';

interface Line { id: number; subject: string; status: string; status_label: string; patient: { id: number; name: string }; recipient: string; created_at: string; sent_at: string | null }

const TONES: Record<string, 'gray' | 'brand' | 'ok' | 'warn' | 'bad'> = { draft: 'warn', sent: 'brand', opened: 'brand', acknowledged: 'ok', answered: 'ok', closed: 'gray', cancelled: 'gray' };

/** `mine`: only the letters colleagues sent this person, «برای من» (decisions/0091). */
export default function LettersIndex({ letters, statuses, status, mine }: { letters: Line[]; statuses: Record<string, string>; status: string; mine: boolean }) {
    const pick = (s: string, forMe = mine) => router.get(route('letters.index'), { ...(s ? { status: s } : {}), ...(forMe ? { mine: 1 } : {}) }, { preserveScroll: true });
    return (
        <AppLayout title="نامه‌ها">
            <PageHeader title="نامه‌ها و ارجاع‌ها" subtitle="نامهٔ تازه را از پروندهٔ بیمار بنویسید. نامهٔ ارسال‌شده دیگر تغییر نمی‌کند." />
            <div className="mb-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => pick(status ?? '', !mine)} className={`rounded-xl border px-3 py-1.5 text-[13px] font-medium ${mine ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface'}`}>برای من</button>
                {[['', 'همه'], ...Object.entries(statuses)].map(([k, label]) => (
                    <button key={k} type="button" onClick={() => pick(k)} className={`rounded-xl border px-3 py-1.5 text-[13px] ${status === k ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface'}`}>{label}</button>
                ))}
            </div>
            {!letters.length ? <EmptyState title="نامه‌ای نیست">از پروندهٔ بیمار، دکمهٔ «نامه» را بزنید.</EmptyState> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {letters.map((l) => (
                            <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                                <div className="min-w-0 flex-1">
                                    <Link href={route('letters.show', l.id)} className="font-medium hover:text-brand-700">{l.subject}</Link>
                                    <p className="text-muted">{l.patient.name} · به {l.recipient} · {faDayShort((l.sent_at ?? l.created_at).slice(0, 10))}</p>
                                </div>
                                <Badge tone={TONES[l.status] ?? 'gray'}>{l.status_label}</Badge>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
        </AppLayout>
    );
}
