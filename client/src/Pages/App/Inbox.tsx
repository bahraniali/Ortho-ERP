/** The patient app's inbox: conversations with app patients, read and answered by the clinic, updated live. */
import { Link, router } from '@inertiajs/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime } from '@/lib/format';
import { getJson, postJson, putJson } from '@/lib/http';
import { ArrowRight, Loader2, Message, Send, UserRound } from '@/lib/icons';
import { refreshBadges, useLive } from '@/lib/live';

interface Conversation {
    account_id: number;
    clinic_patient_id: number | null;
    name: string;
    treatment: string;
    unread: number;
    last_message_at: string | null;
    last_message: string | null;
}

interface Msg {
    id: number;
    account_id: number;
    sender: 'patient' | 'clinic';
    sender_name: string;
    body: string;
    created_at: string;
    read_at: string | null;
}

/** The clinic's chat with its app patients: conversations on the right, the open thread on the left. */
export default function Inbox({ conversations: initial, replies, account }: { conversations: Conversation[]; replies: string[]; account: number | null }) {
    const [conversations, setConversations] = useState(initial);
    const [selected, setSelected] = useState<number | null>(account);
    const [messages, setMessages] = useState<Msg[]>([]);
    const [loading, setLoading] = useState(false);
    const [draft, setDraft] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const bottom = useRef<HTMLDivElement>(null);
    const current = conversations.find((c) => c.account_id === selected) ?? null;

    const markRead = useCallback((id: number) => {
        setConversations((cs) => cs.map((c) => (c.account_id === id ? { ...c, unread: 0 } : c)));
        putJson(route('app.inbox.read', id)).then(() => refreshBadges(), () => undefined);
    }, []);

    useEffect(() => {
        if (selected === null) return;
        let alive = true;
        const request = new AbortController();
        setLoading(true);
        setMessages([]);
        getJson<{ messages: Msg[] }>(route('app.inbox.thread', selected), { signal: request.signal })
            .then((r) => alive && setMessages(r.messages), () => alive && setError('پیام‌ها بارگذاری نشد.'))
            .finally(() => alive && setLoading(false));
        markRead(selected);
        return () => {
            alive = false;
            request.abort();
        };
    }, [selected, markRead]);

    // Braces on purpose: since Chrome 153 scrollIntoView returns a Promise, and an arrow body would
    // hand it to React as the effect's clean-up, which crashes the page (same fix as ORTHO Lab 0c58f26).
    useEffect(() => {
        bottom.current?.scrollIntoView({ block: 'end' });
    }, [messages.length]);

    useLive(
        (e) => {
            if (e.type !== 'message' || !e.data.message) return;
            const m = e.data.message as Msg;
            setConversations((cs) => {
                const row = cs.find((c) => c.account_id === m.account_id);
                if (!row) return cs;
                const unread = m.sender === 'patient' && m.account_id !== selected ? row.unread + 1 : row.unread;
                const next = { ...row, unread, last_message_at: m.created_at, last_message: m.body };
                return [next, ...cs.filter((c) => c.account_id !== m.account_id)];
            });
            if (m.account_id === selected) {
                setMessages((ms) => (ms.some((x) => x.id === m.id) ? ms : [...ms, m]));
                if (m.sender === 'patient') markRead(m.account_id);
            }
        },
        [selected, markRead],
    );

    const send = async (text: string) => {
        if (!selected || !text.trim() || sending) return;
        setSending(true);
        setError(null);
        try {
            const r = await postJson<{ message: Msg }>(route('app.inbox.send', selected), { body: text.trim() });
            setMessages((ms) => (ms.some((x) => x.id === r.message.id) ? ms : [...ms, r.message]));
            setConversations((cs) => {
                const row = cs.find((c) => c.account_id === selected);
                return row ? [{ ...row, last_message_at: r.message.created_at, last_message: r.message.body }, ...cs.filter((c) => c.account_id !== selected)] : cs;
            });
            setDraft('');
        } catch (e) {
            setError((e as Error).message || 'پیام فرستاده نشد.');
        } finally {
            setSending(false);
        }
    };

    const open = (id: number) => {
        setSelected(id);
        router.replace({ url: route('app.inbox', { account: id }), preserveState: true, preserveScroll: true });
    };

    const unreadTotal = conversations.reduce((n, c) => n + c.unread, 0);
    return (
        <AppLayout title="پیام‌های اپلیکیشن بیمار" wide>
            <PageHeader title="پیام‌ها" subtitle={unreadTotal ? `${unreadTotal} پیام خوانده‌نشده` : 'گفت‌وگو با بیمارانی که اپلیکیشن را دارند'} />
            <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
                <Card padded={false} className={`${selected !== null ? 'hidden lg:block' : ''} max-h-[calc(100vh-11rem)] overflow-y-auto`}>
                    {conversations.length ? (
                        <ul className="divide-y divide-line">
                            {conversations.map((c) => (
                                <li key={c.account_id}>
                                    <button type="button" onClick={() => open(c.account_id)} aria-current={c.account_id === selected ? 'true' : undefined}
                                        className={`flex w-full items-start gap-3 px-4 py-3 text-right transition-colors hover:bg-canvas ${c.account_id === selected ? 'bg-brand-50' : ''}`}>
                                        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-canvas text-muted"><UserRound size={18} /></span>
                                        <span className="min-w-0 flex-1">
                                            <span className="flex items-center justify-between gap-2">
                                                <span className={`truncate ${c.unread ? 'font-bold' : 'font-medium'}`}>{c.name}</span>
                                                {c.unread > 0 && <span className="rounded-full bg-brand-600 px-2 text-[11px] font-semibold leading-5 text-white">{c.unread}</span>}
                                            </span>
                                            <span className="block truncate text-[13px] text-muted">{c.last_message ?? c.treatment}</span>
                                            <span className="block text-[11px] text-faint">{c.treatment}{c.last_message_at ? ` · ${faDateTime(c.last_message_at)}` : ''}</span>
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <EmptyState title="هنوز بیماری به اپلیکیشن وصل نشده است.">از صفحه‌ی بیمار، «اپلیکیشن بیمار» را فعال کنید تا گفت‌وگو اینجا بیاید.</EmptyState>
                    )}
                </Card>
                <Card padded={false} className={`${selected === null ? 'hidden lg:flex' : 'flex'} min-h-[60vh] flex-col lg:max-h-[calc(100vh-11rem)]`}>
                    {current ? (
                        <>
                            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
                                <button type="button" className="btn-ghost min-h-10 min-w-10 lg:hidden" aria-label="بازگشت به فهرست" onClick={() => setSelected(null)}><ArrowRight size={18} /></button>
                                <div className="min-w-0 flex-1">
                                    <p className="truncate font-semibold">{current.name}</p>
                                    <p className="text-[12px] text-muted">{current.treatment}</p>
                                </div>
                                {current.clinic_patient_id && <Link href={route('patients.show', current.clinic_patient_id)} className="btn-secondary text-[13px]">پرونده</Link>}
                            </div>
                            <div className="flex-1 space-y-2 overflow-y-auto bg-canvas/60 px-4 py-4">
                                {loading && <p className="flex items-center justify-center gap-2 py-6 text-muted"><Loader2 size={18} className="animate-spin" />بارگذاری…</p>}
                                {!loading && !messages.length && <p className="py-6 text-center text-muted">هنوز پیامی رد و بدل نشده است.</p>}
                                {messages.map((m) => (
                                    <div key={m.id} className={`flex ${m.sender === 'clinic' ? 'justify-start' : 'justify-end'}`}>
                                        <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-[14px] leading-6 shadow-card ${m.sender === 'clinic' ? 'rounded-tl-sm bg-brand-600 text-white' : 'rounded-tr-sm bg-surface'}`}>
                                            <p className={`mb-0.5 text-[11px] ${m.sender === 'clinic' ? 'text-white/80' : 'text-faint'}`}>{m.sender_name}</p>
                                            <p className="whitespace-pre-wrap break-words">{m.body}</p>
                                            <p className={`mt-1 text-[10px] ${m.sender === 'clinic' ? 'text-white/70' : 'text-faint'}`}>{faDateTime(m.created_at)}</p>
                                        </div>
                                    </div>
                                ))}
                                <div ref={bottom} />
                            </div>
                            <div className="border-t border-line p-3">
                                <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
                                    {replies.map((r) => (
                                        <button key={r} type="button" className="shrink-0 rounded-full border border-line bg-surface px-3 py-1 text-[12px] text-muted hover:border-brand-200 hover:text-brand-700" onClick={() => setDraft(r)} title="پاسخ آماده">
                                            {r.length > 40 ? `${r.slice(0, 40)}…` : r}
                                        </button>
                                    ))}
                                </div>
                                {error && <p className="mb-2 text-[13px] text-bad">{error}</p>}
                                <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
                                    <label htmlFor="inbox-reply" className="sr-only">پیام به بیمار</label>
                                    <textarea id="inbox-reply" className="input min-h-11 flex-1 resize-none" rows={2} placeholder="پیام به بیمار…" value={draft} onChange={(e) => setDraft(e.target.value)}
                                        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(draft); } }} />
                                    <button type="submit" className="btn-primary min-h-11" disabled={sending || !draft.trim()} aria-label="ارسال"><Send size={18} />ارسال</button>
                                </form>
                                <p className="mt-1 text-[11px] text-faint">Ctrl+Enter برای ارسال · نام شما برای بیمار نمایش داده می‌شود.</p>
                            </div>
                        </>
                    ) : (
                        <div className="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-muted">
                            <Message size={32} />
                            <p>یک گفت‌وگو را از فهرست انتخاب کنید.</p>
                            {unreadTotal > 0 && <Badge tone="brand">{unreadTotal} خوانده‌نشده</Badge>}
                        </div>
                    )}
                </Card>
            </div>
        </AppLayout>
    );
}
