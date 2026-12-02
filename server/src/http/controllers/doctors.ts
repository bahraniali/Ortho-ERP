/**
 * «پروفایل پزشک» (decisions/0218–0220): one page per doctor with tabs. Every rule lives in the domain
 * (doctors/profile.ts, payments/earnings.ts, scheduling, inventory/brands.ts); this layer only checks who may
 * open a tab and loads that tab's data alone, so a tab never pays for another's queries.
 */
import type { Request, Response } from 'express';
import { listTypes, upcomingBlocks, weeklyHours } from '../../domain/clinic/setup.js';
import { doctorHeader, doctorOpenWork, doctorPatients, doctorPerformance, doctorWeek } from '../../domain/doctors/profile.js';
import type { AuthUser } from '../../domain/identity/users.js';
import { doctorBrandChoices } from '../../domain/inventory/brands.js';
import { contractsPanel } from '../../domain/payments/doctorContracts.js';
import { earningsBoard, recentSettlements } from '../../domain/payments/earnings.js';
import { listDoctorProfiles, SPECIALTIES } from '../../domain/scheduling/doctorProfiles.js';
import { HttpError } from '../../lib/errors.js';
import { render } from '../inertia.js';
import { idParam } from '../router.js';
import { clinicOf } from '../support.js';
import { period } from './earnings.js';

/** The profile's tabs, in the order the page shows them. */
const TABS = ['week', 'patients', 'work', 'performance', 'finance', 'settings'] as const;
type Tab = (typeof TABS)[number];

const tabOf = (v: unknown): Tab => (TABS.includes(v as Tab) ? (v as Tab) : 'week');

/**
 * Which tabs this person may open on this doctor's profile. The first three come with the route's
 * `appointments.view`. «کارکرد» needs `doctors.performance` (decisions/0219), «مالی» `payments.adjust`
 * as on «کارکرد پزشکان» (decisions/0081), and the doctor sees both of their own. «تنظیمات» is the
 * manager's `settings.manage`, as on «پزشکان» (decisions/0220).
 */
function allowedTabs(user: AuthUser, isSelf: boolean): Tab[] {
    return TABS.filter((t) => {
        if (t === 'performance') return isSelf || user.can('doctors.performance');
        if (t === 'finance') return isSelf || user.can('payments.adjust');
        if (t === 'settings') return user.can('settings.manage');
        return true;
    });
}

/**
 * GET /doctors/:staff?tab=week|patients|work|performance|finance|settings[&from&to]: the doctor's profile.
 * Throws HttpError 404 when the id is not an active doctor of the clinic, 403 for a tab this person may not
 * open (allowedTabs). No side effects: no medical alerts; money only on «مالی».
 */
export async function show(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const staffId = idParam(req, 'staff');
    const doctor = await doctorHeader(clinicId, staffId);
    const tab = tabOf(req.query.tab);
    const user = req.user();
    const isSelf = user.clinic!.staffId === staffId;
    const tabs = allowedTabs(user, isSelf);
    if (!tabs.includes(tab)) throw new HttpError(403);
    const data = await tabData(tab, clinicId, staffId, req);
    await render(req, res, 'Doctors/Show', { doctor, tab, tabs, ...data, is_self: isSelf, can_book: user.can('appointments.manage'), can_settle: user.can('payments.adjust') });
}

/** The one tab's data the page asked for. */
async function tabData(tab: Tab, clinicId: number, staffId: number, req: Request) {
    switch (tab) {
        case 'patients':
            return { patients: await doctorPatients(clinicId, staffId) };
        case 'work':
            return { work: await doctorOpenWork(clinicId, staffId) };
        case 'performance': {
            const { from, to } = period(req);
            return { performance: await doctorPerformance(clinicId, staffId, from, to) };
        }
        case 'finance': {
            const { from, to } = period(req);
            return { board: await earningsBoard(clinicId, from, to, staffId), settlements: await recentSettlements(clinicId, staffId), panel: await contractsPanel(clinicId, staffId) };
        }
        case 'settings':
            return { settings: await settingsTab(clinicId, staffId) };
        default:
            return { week: await doctorWeek(clinicId, staffId) };
    }
}

/** «تنظیمات»: what «پزشکان» edits, for this one doctor, and the doctor's default brands. */
async function settingsTab(clinicId: number, staffId: number) {
    const [profiles, types, hours, blocks, brands] = await Promise.all([listDoctorProfiles(clinicId), listTypes(clinicId), weeklyHours(clinicId), upcomingBlocks(clinicId), doctorBrandChoices(clinicId, staffId)]);
    const mine = <T extends { owner_type: string; owner_id: number | null }>(rows: T[]) => rows.filter((r) => r.owner_type === 'staff' && r.owner_id === staffId);
    return {
        profile: profiles.find((p) => p.id === staffId)!,
        types: types.filter((t) => t.is_active && t.needs_clinician).map((t) => ({ id: t.id, name: t.name })),
        hours: mine(hours),
        blocks: mine(blocks),
        specialties: SPECIALTIES,
        brands,
    };
}
