/** The fake lab's per-doctor patient-app settings, kept in memory for tests and development. */
import { LabError } from '../client.js';
import { fakeLab } from './instance.js';

/** The patient app's per-doctor settings (ClinicFeatures plus emergency and kids-reward fields), kept in memory. */
export const DEFAULT_APP_SETTINGS: Record<string, unknown> = {
    photos: true,
    appointments: true,
    photoEvery: 14,
    wearTarget: 22,
    lowWearHours: 18,
    chat: true,
    chatDays: [6, 0, 1, 2, 3],
    chatFrom: '09:00',
    chatTo: '17:00',
    emergencyPhone: '',
    urgentSms: false,
    kidsRewards: { enabled: false, starsPerReward: 10, rewards: [] },
};

const key = (clinicId: number, mobile: string) => `${clinicId}:${mobile}`;
const all = () => fakeLab.state('settings', () => new Map<string, Record<string, unknown>>());

fakeLab.on('GET', '/patients/settings', ({ actor }) => ({ ...DEFAULT_APP_SETTINGS, ...(all().get(key(actor.clinic.id, actor.doctor.mobile)) ?? {}) }));

fakeLab.on('PUT', '/patients/settings', ({ actor, body }) => {
    if (actor.role === 'secretary') throw new LabError(403, 'forbidden');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new LabError(422, 'validation', { _: 'invalid body' });
    const k = key(actor.clinic.id, actor.doctor.mobile);
    const next = { ...DEFAULT_APP_SETTINGS, ...(all().get(k) ?? {}), ...(body as Record<string, unknown>) };
    all().set(k, next);
    return next;
});
