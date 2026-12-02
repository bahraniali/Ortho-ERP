import { beforeAll, describe, expect, it } from 'vitest';
import { clinicModules, saveModules } from '../src/domain/app/modules.js';
import { labErrorMessage } from '../src/domain/app/errors.js';
import { settingsActor } from '../src/domain/app/settingsActor.js';
import { LabError } from '../src/domain/lab/client.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { FAKE_OFFER, tierPrice } from '../src/domain/lab/fake/packages.js';
import { World } from './world.js';

/** The patient-app module: its settings page, the packages page and the owner's module switches, against the fake lab. */
describe('patient app settings and packages', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
    });

    it('hides the app screens until the owner turns the module on', async () => {
        const as = await w.as(w.owner);
        // The app module is on by default once a lab driver is configured; the owner may turn it off.
        await saveModules(w.clinicId, { app: false, lab: false });
        expect((await as.page('/settings/app')).status).toBe(403);
        expect((await as.page('/app/packages')).status).toBe(403);
        const r = await as.put('/settings/modules', { app: true });
        expect([302, 303]).toContain(r.status);
        expect(await clinicModules(w.clinicId)).toEqual({ app: true, lab: false, clinic: true, ortho_ir: false, space: false });
        // The other clinic is untouched.
        expect(await clinicModules(w.otherClinicId)).toEqual({ app: true, lab: false, clinic: true, ortho_ir: false, space: false });
        const page = await as.page('/settings/clinic');
        expect(page.body.props.modules).toEqual({ app: true, lab: false, clinic: true, ortho_ir: false, space: false });
        expect(page.body.props.lab).toBe(true);
    });

    it('refuses the module switch to a non-owner', async () => {
        const as = await w.as(w.reception);
        expect((await as.put('/settings/modules', { lab: true })).status).toBe(403);
        expect(await clinicModules(w.clinicId)).toEqual({ app: true, lab: false, clinic: true, ortho_ir: false, space: false });
    });

    it('makes the lab call for the clinic owner as the doctor, with the acting role', async () => {
        const owner = await settingsActor(await w.user(w.owner));
        expect(owner.role).toBe('owner');
        expect(owner.doctor.mobile).toBe(w.owner.mobile);
        expect(owner.clinic.id).toBe(w.clinicId);
        const secretary = await settingsActor(await w.user(w.reception));
        expect(secretary.role).toBe('secretary');
        expect(secretary.doctor.mobile).toBe(w.owner.mobile);
    });

    it('shows the settings page to the owner and keeps a secretary out', async () => {
        const as = await w.as(w.owner);
        const page = await as.page('/settings/app');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('Settings/PatientApp');
        expect(page.body.props.settings.photoEvery).toBe(14);
        expect(page.body.props.settings.kidsRewards.enabled).toBe(false);
        expect(page.body.props.doctor.mobile).toBe(w.owner.mobile);
        for (const p of [w.reception, w.assistant, w.finance]) {
            const s = await w.as(p);
            expect((await s.page('/settings/app')).status).toBe(403);
            expect((await s.put('/settings/app', { photos: false })).status).toBe(403);
            expect((await s.page('/app/packages')).status).toBe(403);
            expect((await s.post('/app/packages/buy', { quantity: 10, months: 12 })).status).toBe(403);
        }
    });

    it('round-trips the settings through the fake lab, passing unknown fields through', async () => {
        const as = await w.as(w.owner);
        const current = (await as.page('/settings/app')).body.props.settings;
        const next = {
            ...current,
            photos: true,
            photoEvery: '۷',
            wearTarget: 20,
            lowWearHours: 16,
            chat: true,
            chatDays: [6, 0, 1],
            chatFrom: '۱۰:۳۰',
            chatTo: '16:00',
            emergencyPhone: '۰۹۱۲۱۲۳۴۵۶۷',
            urgentSms: true,
            kidsRewards: { enabled: true, starsPerReward: 5, rewards: ['برچسب', 'مداد رنگی'], theme: 'space' },
            futureField: { fromTheLab: 1 },
        };
        const r = await as.put('/settings/app', next);
        expect([302, 303], JSON.stringify(r.body)).toContain(r.status);
        const after = await as.page('/settings/app');
        expect(after.body.props.flash.success).toBe('تنظیمات اپلیکیشن بیمار ذخیره شد.');
        const s = after.body.props.settings;
        expect(s.photoEvery).toBe(7);
        expect(s.chatFrom).toBe('10:30');
        expect(s.emergencyPhone).toBe('09121234567');
        expect(s.urgentSms).toBe(true);
        expect(s.kidsRewards).toEqual({ enabled: true, starsPerReward: 5, rewards: ['برچسب', 'مداد رنگی'], theme: 'space' });
        expect(s.futureField).toEqual({ fromTheLab: 1 });
    });

    it('validates the settings before calling the lab', async () => {
        const as = await w.as(w.owner);
        const current = (await as.page('/settings/app')).body.props.settings;
        const bad = await as.put('/settings/app', { ...current, chatFrom: '25:00', urgentSms: true, emergencyPhone: '', photoEvery: 0 });
        expect(bad.status).toBe(422);
        expect(bad.body.errors.chatFrom).toBeTruthy();
        expect(bad.body.errors.emergencyPhone).toBeTruthy();
        expect(bad.body.errors.photoEvery).toBeTruthy();
        expect((await as.page('/settings/app')).body.props.settings.chatFrom).toBe('10:30');
    });

    it('shows the offer, my packages and the capacity', async () => {
        const as = await w.as(w.owner);
        const page = await as.page('/app/packages');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('App/Packages');
        expect(page.body.props.offer.presets).toEqual([10, 30, 100]);
        expect(page.body.props.offer.tiers).toHaveLength(4);
        expect(page.body.props.offer.tiers[3].up_to).toBeNull();
        expect(page.body.props.mine).toEqual({ active: [], capacity: { total: 0, used: 0, free_aligner: 0 } });
        expect(page.body.props.lab_error).toBeNull();
    });

    it('buys a package: redirects to the lab payment URL, which returns here with a flash', async () => {
        const as = await w.as(w.owner);
        const buy = await as.post('/app/packages/buy', { quantity: 30, months: 12 });
        expect([302, 303]).toContain(buy.status);
        const url = new URL(buy.headers.location);
        expect(url.pathname).toBe('/app/packages/return');
        expect(url.searchParams.get('invoice')).toBe('1');
        expect(url.searchParams.get('status')).toBe('paid');
        expect(tierPrice(30)).toBe(30 * FAKE_OFFER.tiers[1].unit_price);
        const ret = await as.get(url.pathname + url.search);
        expect(ret.status).toBe(302);
        expect(ret.headers.location).toBe('/app/packages');
        const page = await as.page('/app/packages');
        expect(page.body.props.flash.success).toContain('پرداخت بسته انجام شد');
        expect(page.body.props.mine.active).toHaveLength(1);
        expect(page.body.props.mine.active[0].quantity).toBe(30);
        expect(page.body.props.mine.capacity.total).toBe(30);
    });

    it('flashes an error when the gateway returns unpaid, and rejects an impossible quantity', async () => {
        const as = await w.as(w.owner);
        await as.get('/app/packages/return?invoice=9&status=failed');
        expect((await as.page('/app/packages')).body.props.flash.error).toContain('ناموفق');
        const bad = await as.post('/app/packages/buy', { quantity: 1, months: 12 });
        expect(bad.status).toBe(422);
        expect(bad.body.errors.quantity).toBeTruthy();
        const badMonths = await as.post('/app/packages/buy', { quantity: 10, months: 6 });
        expect(badMonths.status).toBe(422);
    });

    it('maps lab errors to Persian messages', () => {
        expect(labErrorMessage(new LabError(409, 'no_capacity'))).toBe('ظرفیت بسته‌ی شما پر است؛ برای افزودن بیمار بسته بخرید.');
        expect(labErrorMessage(new LabError(422, 'validation', { quantity: 'زیاد است' }))).toBe('زیاد است');
        expect(labErrorMessage(new LabError(418, 'teapot'))).toContain('teapot');
    });

    it('keeps the module switch and the app screens apart between clinics', async () => {
        await saveModules(w.otherClinicId, { app: false, lab: true });
        const other = await w.as(w.otherOwner);
        expect((await other.page('/settings/app')).status).toBe(403);
        expect((await other.page('/settings/clinic')).body.props.modules).toEqual({ app: false, lab: true, clinic: true, ortho_ir: false, space: false });
    });
});
