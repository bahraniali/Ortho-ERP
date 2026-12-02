/**
 * «فضای کار» (decisions/0320, owner's go 2026-11-13: «بله، فضای کار»): one menu entry with three tabs, «کارهای من»,
 * «پیگیری‌ها» and «کارهای تیم». This module answers the «پیگیری‌ها» tab: the follow-up lists of the clinic, each kept
 * as the page it is (owner's answer 2026-11-12: «فقط متقاضیان تابلو»; «پیگیری بیماران» and «فهرست انتظار» stay their
 * own pages), side by side with how much waits in each.
 *
 * Rules: each list is offered only to whoever its page lets in (the same permissions as routes.ts); the counts come from
 * the functions the pages themselves use; a list with nothing in it still shows, so the door is always in one place.
 * Never: change anything, or count another clinic's records.
 */
import { leadSummary, OPEN_STATUSES } from '../crm/leads.js';
import type { AuthUser } from '../identity/users.js';
import { behindPatients } from '../patients/followUp.js';
import { waitlistEntries } from '../scheduling/waitlist.js';

/** One follow-up list as the tab shows it. */
export interface FollowUpDoor {
    key: 'leads' | 'follow_up' | 'waitlist';
    label: string;
    hint: string;
    /** How many wait in it. */
    count: number;
    /** How many of them are due today or before, where the list has days. */
    due: number | null;
    route: string;
}

/** The follow-up lists this person may open, in the order the desk works them. Reads only. */
export async function followUpDoors(user: AuthUser): Promise<FollowUpDoor[]> {
    const clinicId = user.clinic!.clinicId;
    const doors: FollowUpDoor[] = [];
    if (user.can('patients.view')) {
        const s = await leadSummary(clinicId);
        const open = OPEN_STATUSES.reduce((n, k) => n + s.counts[k], 0);
        doors.push({ key: 'leads', label: 'متقاضیان', hint: 'تابلوی متقاضیان از تماس اول تا شروع درمان', count: open, due: s.due, route: 'leads.index' });
    }
    if (user.can('appointments.manage')) {
        doors.push({ key: 'follow_up', label: 'پیگیری بیماران', hint: 'بیماران در درمان که نوبتی ندارند', count: (await behindPatients(clinicId)).length, due: null, route: 'follow_up' });
    }
    if (user.can('appointments.view')) {
        doors.push({ key: 'waitlist', label: 'فهرست انتظار', hint: 'بیمارانی که نوبت زودتر می‌خواهند', count: (await waitlistEntries(clinicId)).length, due: null, route: 'waitlist' });
    }
    return doors;
}
