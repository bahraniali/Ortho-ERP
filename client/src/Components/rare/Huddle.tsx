/**
 * The morning huddle strip at the top of «خانه» (owner's ask 2026-11-15): today's few numbers the team runs through
 * before the first patient, as a row of tappable pills on the page (never a pop-up). Each pill opens the list it
 * counts. Here in `Components/rare/` (the background `setup` file, lib/chunks.ts), loaded with `lazy()` while its
 * data is fetched, so the first page carries none of it and a page change never waits for it.
 * Never computes or invents a figure: the server (domain/dashboard/huddle.ts) sends only the lines this person may
 * see, those at zero already left out; with none left the strip says so calmly.
 */
import { Link } from '@inertiajs/react';
import type { HuddleItem, HuddleKey } from '@/Components/dashboard/Widgets';
import { faNum, faTime } from '@/lib/format';
import { Calendar, Check, CheckSquare, Flask, UserPlus, Wallet } from '@/lib/icons';

/** Each line's mark, its pastel (decisions/0347, the same families as the widgets) and its words. */
const LINES: Record<HuddleKey, { Icon: typeof Calendar; tone: string; noun: string; detail: (i: HuddleItem) => string }> = {
    appointments: { Icon: Calendar, tone: 'bg-sky text-sky-ink', noun: 'نوبت امروز', detail: (i) => (i.first ? `اولی ساعت ${faTime(i.first)}` : '') },
    new_patients: { Icon: UserPlus, tone: 'bg-lav text-lav-ink', noun: 'بیمار تازه', detail: () => 'اولین مراجعه' },
    debtors: { Icon: Wallet, tone: 'bg-peach text-peach-ink', noun: 'بدهکار', detail: () => 'امروز می‌آیند' },
    lab: { Icon: Flask, tone: 'bg-sun text-sun-ink', noun: 'کار لابراتوار', detail: (i) => (i.late ? `${faNum(i.late)} دیرکرده` : 'موعد امروز') },
    tasks: { Icon: CheckSquare, tone: 'bg-mint text-mint-ink', noun: 'کار باز', detail: () => 'برای شما' },
};

/** The strip: one pill per line the server sent, or one quiet line when everything is in order. */
export default function Huddle({ data }: { data: { items: HuddleItem[] } }) {
    if (!data.items.length) {
        return <p className="flex items-center gap-2 rounded-2xl bg-surface px-4 py-3 text-muted shadow-sm"><Check size={16} className="text-ok" />همه چیز مرتب است.</p>;
    }
    return (
        <ul className="flex gap-2.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
            {data.items.map((item) => {
                const { Icon, tone, noun, detail } = LINES[item.key];
                const more = detail(item);
                return (
                    <li key={item.key} className="shrink-0">
                        <Link href={route(item.route.name, item.route.params)} className="lift press flex min-h-14 items-center gap-3 rounded-2xl bg-surface py-2 ps-2 pe-4 shadow-sm">
                            <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${tone}`} aria-hidden><Icon size={19} /></span>
                            <span className="leading-5">
                                <span className="block"><b className="font-display text-[18px]">{faNum(item.count)}</b> <span className="text-[13px]">{noun}</span></span>
                                {more && <span className="block text-[12px] text-muted">{more}</span>}
                            </span>
                        </Link>
                    </li>
                );
            })}
        </ul>
    );
}
