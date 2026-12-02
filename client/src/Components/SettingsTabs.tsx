/**
 * The follow-up settings in two pages (decisions/0320, owner's go 2026-11-13; the earlier panel's «پنج صفحه به دو»):
 * «یادآورها و پیگیری‌ها» holds the reminders and automatic tasks and the clinic's own follow-up rules, «متقاضیان» holds
 * the enquiries' sources, campaigns, messages and their reasons to defer or decline. Each pair stays two screens with
 * their own forms; these tabs make them read as one settings item, and the settings menu lists one item per pair
 * (lib/settingsMenu.tsx). A tab shows only to whoever its page lets in. Never: fetch anything; it is links only.
 */
import { Link, usePage } from '@inertiajs/react';
import type { SharedProps } from '@/types';

const GROUPS = {
    follow: [
        { label: 'یادآورها و کارهای خودکار', route: 'settings.reminders', permission: 'settings.manage' },
        { label: 'قانون‌های پیگیری', route: 'automation.index', permission: 'processes.manage' },
    ],
    leads: [
        { label: 'منبع، کمپین و پیام', route: 'settings.lead_setup', permission: 'settings.manage' },
        { label: 'دلایل انصراف و تعویق', route: 'settings.lead_reasons', permission: 'settings.manage' },
    ],
} as const;

export default function SettingsTabs({ group }: { group: keyof typeof GROUPS }) {
    const { auth } = usePage<SharedProps>().props;
    const tabs = GROUPS[group].filter((t) => auth?.permissions.includes(t.permission));
    if (tabs.length < 2) return null;
    return (
        <nav className="mb-4 flex gap-1 overflow-x-auto border-b border-line" aria-label={group === 'follow' ? 'یادآورها و پیگیری‌ها' : 'متقاضیان'}>
            {tabs.map((t) => {
                const active = route().current(t.route);
                return (
                    <Link key={t.route} href={route(t.route)} aria-current={active ? 'page' : undefined} className={`press -mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[14px] ${active ? 'border-brand-500 font-semibold text-brand-700' : 'border-transparent text-muted hover:text-ink'}`}>
                        {t.label}
                    </Link>
                );
            })}
        </nav>
    );
}
