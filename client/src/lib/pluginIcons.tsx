/**
 * The icons a plugin's menu item may name (decisions/0354), the same list as server/src/plugins/api.ts PLUGIN_ICONS.
 * A fixed map keeps every icon in the reviewed bundle; an unknown name draws the puzzle piece rather than nothing.
 */
import type { ReactNode } from 'react';
import { BarChart, Bell, Calendar, ClipboardList, FileText, Message, Puzzle, Settings2, Users, Wallet } from '@/lib/icons';

const ICONS = { puzzle: Puzzle, chart: BarChart, calendar: Calendar, clipboard: ClipboardList, file: FileText, users: Users, wallet: Wallet, settings: Settings2, bell: Bell, message: Message } as const;

/** The icon of a plugin's menu item at `size` pixels. */
export function pluginIcon(name: string, size: number): ReactNode {
    const Icon = ICONS[name as keyof typeof ICONS] ?? Puzzle;
    return <Icon size={size} />;
}
