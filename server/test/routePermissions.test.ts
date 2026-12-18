import { beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { db } from '../src/db/index.js';
import { ROLES, type Permission } from '../src/domain/identity/roles.js';
import { startTreatment } from '../src/domain/services/store.js';
import { routeGuards, type RouteGuard } from '../src/http/router.js';
import { nextWeekday, World, type Person } from './world.js';

/**
 * Every staff route is guarded on the server, and no clinic reaches another's records (decisions/0044).
 * These tests read the route table itself, so a new route cannot slip in without a permission or a
 * stated reason, and a new `:id` route is tried across clinics without anyone writing a test for it.
 */

/**
 * Staff routes open to every signed-in member, each with why. A new entry needs a reason a reviewer
 * can check; the `/app` chat and photo screens get their own permission in phase 0's next step.
 */
const OPEN_TO_ALL_STAFF: Record<string, string> = {
    'GET /': 'the dashboard shows each person only their own work',
    'GET /dashboard/widgets/:widget': 'dashboard: each widget checks its own permissions (403 otherwise, domain/dashboard/widgets.ts)',
    // «گزارش‌ها» (decisions/0345): domain/reports/access.ts checks each report's dataset permission, module and needs.
    'GET /reports': 'reports: the catalogue lists only the reports the person may see (domain/reports/access.ts)',
    'GET /reports/:report': 'reports: each report is opened only with its dataset\'s permission and module (403/404 otherwise, domain/reports/access.ts)',
    'POST /dashboard/pins': 'reports: a person pins only a report they may open, to their own «خانه» (domain/reports/pins.ts)',
    'DELETE /dashboard/pins/:pin': 'reports: a person\'s own pin only, else 404 (domain/reports/pins.ts)',
    'GET /dashboard/pins/:pin': 'reports: a person\'s own pin, while they may still open its report, else 404 (domain/reports/pins.ts)',
    'POST /clinic/switch': 'a person moves between their own clinics (checked in the controller)',
    'GET /account': 'a person\'s own account',
    'PUT /account/password': 'a person\'s own password',
    'PUT /account/main-office': 'a person\'s own «مطب اصلی», only among their own clinics (domain/ortho/mainOffice.ts)',
    'DELETE /account/space': 'a person\'s own Ortho Space link',
    'GET /settings': 'only links to the settings screens, each guarded on its own',
    'GET /lab/finance/return': 'only a flash message and a redirect after the lab\'s gateway',
    'GET /settings/wallet/return': 'only a flash message and a redirect after Core\'s gateway',
    'GET /app/packages/return': 'only a flash message and a redirect after the lab\'s gateway',
    'GET /completion': 'completion: each person sees only the gaps their permissions and patients let them fill',
    'POST /completion/marks': 'completion: a person answers only a gap they own (404 otherwise)',
    'GET /search': 'global search: each group runs only with its own permission, a group the person may not search is left out (domain/search/globalSearch.ts, decisions/0274)',
    'GET /exceptions': 'exceptions: each source is shown only to whoever holds its permission',
    'GET /notifications': 'notifications: a person\'s own notifications only',
    'POST /notifications/read-all': 'notifications: marks only the person\'s own',
    'POST /notifications/:notification/open': 'notifications: the person\'s own only (404 otherwise)',
    'GET /earnings/mine': 'earnings.mine: a clinician\'s own earnings only (403 for anyone else)',
    'GET /earnings/mine/settlements/:earning_settlement': 'earnings: a provider\'s own settlement statement only, else 404 (decisions/0339)',
    'GET /attendance/mine': 'attendance: a person\'s own month only (decisions/0336)',
    'POST /attendance/clock': 'attendance: a person clocks only themselves in, on the clinic\'s internet (decisions/0336)',
    'GET /payroll/mine': 'payroll: a person\'s own final payslips only (decisions/0337)',
    'GET /payroll/mine/:payslip': 'payroll: a person\'s own final payslip only, else 404 (decisions/0337)',
    // «دانشنامه» (decisions/0340): domain/knowledge/books.ts lets each person read the clinic's book, and a doctor's book
    // only as that doctor, the staff manager or an assigned assistant; it writes only as the manager or the doctor.
    ...Object.fromEntries(
        [
            'GET /knowledge', 'GET /knowledge/clinic', 'GET /knowledge/doctors/:staff', 'POST /knowledge/items', 'PUT /knowledge/items/:knowledge_item',
            'DELETE /knowledge/items/:knowledge_item', 'POST /knowledge/items/:knowledge_item/files', 'GET /knowledge/items/:knowledge_item/files/:knowledge_file',
            'DELETE /knowledge/items/:knowledge_item/files/:knowledge_file', 'POST /knowledge/read',
        ].map((k) => [k, 'knowledge: each book\'s readers and writers are checked in domain/knowledge/books.ts (403 otherwise)']),
    ),
    'GET /clinic-images/:image': 'the clinic\'s logo and stamps, shown in its own menu and on its pages (decisions/0282)',
    // The patient app's settings and packages: appSettings.appModule lets only the owner and clinicians in.
    'GET /settings/app': 'appSettings.appModule: owner and clinicians',
    'PUT /settings/app': 'appSettings.appModule: owner and clinicians',
    'GET /app/packages': 'appSettings.appModule: owner and clinicians',
    'POST /app/packages/buy': 'appSettings.appModule: owner and clinicians',
    // «ارتو»: Ortho.ir decides each user's rights by their Core account (decisions/0032, 0039).
    ...Object.fromEntries(
        [
            'GET /ortho-ir', 'GET /ortho-ir/profile', 'PUT /ortho-ir/profile', 'GET /ortho-ir/schedule', 'PUT /ortho-ir/schedule',
            'GET /ortho-ir/booking', 'PUT /ortho-ir/booking', 'GET /ortho-ir/bookings', 'POST /ortho-ir/bookings/:id/status',
            'GET /ortho-ir/leads', 'POST /ortho-ir/leads/:id/status', 'GET /ortho-ir/affiliations', 'POST /ortho-ir/affiliations',
            'POST /ortho-ir/affiliations/:id/respond', 'DELETE /ortho-ir/affiliations/:id', 'GET /ortho-ir/secretaries',
            'POST /ortho-ir/secretaries', 'DELETE /ortho-ir/secretaries/:id', 'GET /ortho-ir/keys', 'POST /ortho-ir/keys', 'POST /ortho-ir/keys/:id/revoke',
        ].map((k) => [k, 'Ortho.ir checks the person\'s rights by their Core account']),
    ),
};

const key = (g: RouteGuard) => `${g.method.toUpperCase()} ${g.path}`;
const staffRoutes = () => routeGuards().filter((g) => g.staff);

/** The path with every `:param` filled from `ids` (or 1). */
function fill(path: string, ids: Record<string, number | string> = {}): string {
    return path.replace(/:(\w+)/g, (_m, p: string) => String(ids[p] ?? 1));
}

describe('every staff route is guarded', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('has a permission, or a stated reason to be open to every staff member', () => {
        const open = staffRoutes().filter((g) => !g.permissions.length).map(key).sort();
        expect(open).toEqual(Object.keys(OPEN_TO_ALL_STAFF).sort());
    });

    it('refuses each role the routes its permissions do not cover, before any work is done', async () => {
        const roles: Array<[Person, readonly Permission[]]> = [
            [w.reception, ROLES.reception.permissions],
            [w.assistant, ROLES.assistant.permissions],
            [w.finance, ROLES.finance.permissions],
        ];
        let checked = 0;
        for (const [person, perms] of roles) {
            const as = await w.as(person);
            for (const g of staffRoutes()) {
                // Refused when some guard on the route asks for permissions this role has none of.
                if (!g.permissions.some((need) => !need.some((p) => perms.includes(p)))) continue;
                const url = fill(g.path);
                const r = g.method === 'get' ? await as.json(url) : await as[g.method === 'patch' ? 'put' : g.method](url, {});
                expect(r.status, `${key(g)} as ${person.mobile}`).toBe(403);
                checked++;
            }
        }
        // Guards against the loop silently checking nothing.
        expect(checked).toBeGreaterThan(100);
    });
});

/**
 * Route parameters and the table each names a row of. Routes under these prefixes carry another
 * system's ids (ORTHO Lab, Ortho.ir) or a fixed word, so the clinic has no row to try.
 */
const PARAM_TABLES: Record<string, string> = {
    patient: 'patients',
    guardian: 'guardians',
    document: 'documents',
    treatment: 'patient_treatments',
    bundle: 'treatment_bundles',
    row: 'treatment_plan_rows',
    lab_job: 'lab_jobs',
    dental_lab: 'dental_labs',
    dental_lab_price: 'dental_lab_prices',
    lab_invoice: 'lab_invoices',
    stage: 'stage_instances',
    appointment: 'appointments',
    visit: 'visits',
    call: 'queue_calls',
    entry: 'waitlist_entries',
    lead: 'leads',
    payment: 'payments',
    link: 'payment_links',
    plan: 'payment_plans',
    cheque: 'cheques',
    bank_account: 'bank_accounts',
    chequebook: 'chequebooks',
    clinic_form: 'clinic_forms',
    patient_form: 'patient_forms',
    clinic_drug: 'clinic_drugs',
    club_reward: 'club_rewards',
    attendance_punch: 'attendance_punches',
    payroll_advance: 'payroll_advances',
    payslip: 'payslips',
    doctor_contract: 'doctor_contracts',
    doctor_advance: 'doctor_advances',
    earning_settlement: 'earning_settlements',
    capture_session: 'capture_sessions',
    knowledge_item: 'knowledge_items',
    saved_report: 'saved_reports',
    // A report is a ready key or a saved report's id; the id is the one that could cross clinics.
    report: 'saved_reports',
    pin: 'dashboard_pins',
    knowledge_file: 'knowledge_files',
    destination: 'backup_destinations',
    filter: 'backup_filters',
    assistant_assignment: 'assistant_assignments',
    installment: 'plan_installments',
    ledger: 'patient_ledger',
    task: 'tasks',
    line: 'task_checklist_items',
    task_file: 'task_files',
    series: 'task_series',
    absence: 'staff_absences',
    service: 'services',
    category: 'service_categories',
    process: 'process_definitions',
    staff: 'staff',
    resource: 'resources',
    block: 'schedule_blocks',
    type: 'appointment_types',
    rule: 'capacity_rules',
    advice: 'treatment_advice',
    item: 'medical_items',
    batch: 'import_batches',
    session: 'clinical_sessions',
    signature: 'signature_requests',
    incentive: 'incentive_suggestions',
    action: 'clinical_actions',
    file: 'inbox_files',
    letter: 'letters',
    image: 'clinic_images',
    colleague: 'colleague_doctors',
    stock_item: 'inventory_items',
    material_kind: 'material_kinds',
    location: 'inventory_locations',
    supplier: 'suppliers',
    purchase: 'purchases',
    usage_rule: 'usage_rules',
    usage_extra: 'session_usage_extras',
    stock_count: 'stock_counts',
    notification: 'notifications',
    intake_form: 'intake_forms',
    retention_plan: 'retention_plans',
    offer: 'treatment_offers',
    device: 'clinic_devices',
    pos_request: 'pos_requests',
    extra_charge: 'extra_charges',
    insurer: 'insurers',
    coverage: 'insurance_coverage',
    tariff: 'insurance_level_tariffs',
    insurance_claim: 'insurance_claims',
    campaign: 'lead_campaigns',
    template: 'message_templates',
    // A cover sheet is reached by its code, not its id.
    code: 'cover_sheets.code',
};
const OTHER_SYSTEMS = ['/app/', '/lab/', '/ortho-ir/', '/settings/app'];
const NOT_IDS = new Set(['step', 'module', 'role', 'kind', 'check', 'outcome', 'widget', 'purpose', 'dataset']);

/**
 * A body clinic B's owner would succeed with on their own record, for the routes that check the
 * body before the record: an empty body would stop at validation (422) and prove nothing.
 */
const VALID_BODIES: Record<string, (b: { service: number; day: string; resource: number }) => object> = {
    'PUT /patients/:patient': () => ({ first_name: 'هک', last_name: 'شده', mobile: '09350000000' }),
    'PUT /patients/:patient/instructions': () => ({ instructions: [{ title: 'هک', body: 'هک' }] }),
    'POST /patients/:patient/guardians': () => ({ name: 'هک شده', mobile: '09352222222' }),
    'POST /patients/:patient/documents': () => ({ kind: 'opg' }),
    'POST /patients/:patient/retention': () => ({ upper_kind: 'removable', lower_kind: 'fixed', started_on: '2026-01-01' }),
    'POST /retention/:retention_plan/checks': () => ({ seq: 0, status: 'done' }),
    'POST /patients/:patient/pos': () => ({ device_id: 1, amount: 1_000_000 }),
    'POST /patients/:patient/teeth': () => ({ teeth: [16], state: 'caries' }),
    'POST /patients/:patient/treatments': (b) => ({ service_id: b.service, form: { jaw: 'both', bracket: 'metal', months: '18' } }),
    'POST /treatments/:treatment/stop': () => ({ reason: 'هک' }),
    'POST /stages/:stage/checklist': () => ({ line: 0, done: true }),
    'PUT /bundles/:bundle': () => ({ title: 'هک' }),
    'POST /patients/:patient/app': () => ({ treatment_type: 'fixed' }),
    'PUT /patients/:patient/app/plan': () => ({ treatment_type: 'fixed' }),
    'POST /appointments/:appointment/status': () => ({ status: 'cancelled_by_clinic', reason: 'هک' }),
    'POST /appointments/:appointment/move': (b) => ({ day: b.day, start: '11:00' }),
    'POST /payments/:payment/review': () => ({ approve: true }),
    'POST /visits/:visit/seat': (b) => ({ resource_id: b.resource }),
    'POST /appointments/:appointment/payments': () => ({ amount: 1_000, method: 'cash' }),
    'POST /patients/:patient/plans': () => ({ title: 'هک', total: 90_000_000, count: 2, first_due_on: '2026-01-01' }),
    'POST /plans/:plan/cancel': () => ({ reason: 'هک' }),
    'POST /plans/:plan/payments': () => ({ amount: 1_000, method: 'cash' }),
    'POST /installments/:installment/payments': () => ({ amount: 1_000, method: 'cash' }),
    'POST /documents/:document/receipt': () => ({ amount: 1_000, method: 'cash' }),
    'POST /documents/:document/receipt/dismiss': () => ({ note: 'هک شده' }),
    'POST /signatures/:signature/confirm': () => ({ code: '123456' }),
    'POST /incentives/:incentive/decide': () => ({ approve: true }),
    'POST /completion/visits/:visit/record': () => ({ mode: 'note', text: 'هک شده' }),
    'POST /patients/:patient/ledger': () => ({ kind: 'discount', amount: 1_000, note: 'هک شده' }),
    'POST /ledger/:ledger/reverse': () => ({ reason: 'هک شده' }),
    'PUT /services/:service': () => ({ name: 'هک' }),
    'PUT /processes/:process': () => ({ name: 'هک' }),
    'PUT /settings/staff/:staff': () => ({ role: 'reception' }),
    'POST /tasks/team/:staff/absences': () => ({ from_day: '2099-01-01', to_day: '2099-01-02' }),
    'PUT /settings/resources/:resource': () => ({ kind: 'chair', name: 'هک' }),
    'PUT /services/:service/advice/:advice': () => ({ title: 'هک', body: 'هک', in_app: true, sms: true }),
    'PUT /sessions/:session/advice': () => ({ items: [] }),
    'POST /sessions/:session/actions': () => ({ code: 'note', details: { text: 'هک' } }),
    'POST /sessions/:session/actions/batch': () => ({ actions: [{ code: 'note', details: { text: 'هک' } }] }),
    'POST /sessions/:session/sign': () => ({ version: 2 }),
    'POST /sessions/:session/amend': () => ({ reason: 'اصلاح ساختگی' }),
    'POST /patients/:patient/letters': () => ({ template: 'opinion' }),
    'PUT /letters/:letter/request': () => ({ items: [{ code: 'extraction', details: { teeth: [14] } }] }),
    'PUT /letters/:letter': () => ({ subject: 'هک شده', body: 'متن ساختگی برای آزمون' }),
    'PUT /colleagues/:colleague': () => ({ name: 'دکتر هکر' }),
    'PUT /inventory/items/:stock_item': () => ({ name: 'هک شده', category: 'other', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 1 }),
    'PUT /inventory/kinds/:material_kind': () => ({ name: 'هک شده' }),
    'POST /inventory/kinds/:material_kind/merge': () => ({ kind_ids: [1] }),
    'PUT /inventory/locations/:location': () => ({ name: 'هک شده' }),
    'PUT /inventory/suppliers/:supplier': () => ({ name: 'هک شده' }),
    'POST /inventory/purchases/:purchase/void': () => ({ reason: 'هک شده' }),
    'PUT /inventory/rules/:usage_rule': () => ({ source: 'action', action_code: 'bond', item_id: 1, qty: 1 }),
    'PUT /inventory/counts/:stock_count': () => ({ counts: {} }),
    'POST /sessions/:session/usage': () => ({ item_id: 1, qty: 1 }),
    'PUT /inventory/purchases/:purchase': () => ({ invoice_date: '2026-10-31', location_id: 1 }),
    'PUT /settings/medical-items/:item': () => ({ code: 'hacked', label: 'هک شده', kind: 'yes_no', severity: 'info' }),
};

/** A 1×1 PNG: an upload clinic B's owner would succeed with on their own patient. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/**
 * Routes whose answer to another clinic's id is a harmless no-op rather than 404: the write is
 * filtered by clinic, finds nothing and says so in its own words. The snapshot proves nothing changed.
 */
const NO_OP_ANSWERS: Record<string, number> = {
    'DELETE /patients/:patient/guardians/:guardian': 303, // deletes nothing; no message either way
    'POST /patients/:patient/medical/review': 422, // «ابتدا سابقه پزشکی را ثبت کنید»: no history in this clinic
    'POST /services/:service/publish': 422, // «پیش‌نویسی برای ذخیره نیست»: no draft in this clinic
    'POST /processes/:process/publish': 422, // the same for treatment processes
};

describe('no clinic reaches another clinic\'s records', () => {
    let w: World;
    const ids: Record<string, number | string> = {};

    beforeAll(async () => {
        w = await World.build();
        await fillClinicA(w);
        for (const [param, at] of Object.entries(PARAM_TABLES)) {
            const [table, column = 'id'] = at.split('.');
            const row = await sql<{ v: number | string }>`SELECT ${sql.ref(column)} AS v FROM ${sql.table(table)} WHERE clinic_id = ${w.clinicId} ORDER BY id DESC LIMIT 1`.execute(db());
            if (row.rows[0]) ids[param] = column === 'id' ? Number(row.rows[0].v) : row.rows[0].v;
        }
    });

    it('has a record of clinic A for every id a staff route takes', () => {
        const params = new Set(
            staffRoutes()
                .filter((g) => !OTHER_SYSTEMS.some((p) => g.path.startsWith(p)))
                .flatMap((g) => [...g.path.matchAll(/:(\w+)/g)].map((m) => m[1]))
                .filter((p) => !NOT_IDS.has(p)),
        );
        expect([...params].filter((p) => !(p in PARAM_TABLES)), 'a new route parameter needs its table in PARAM_TABLES').toEqual([]);
        expect([...params].filter((p) => !(p in ids)), 'clinic A needs a row for each').toEqual([]);
    });

    it('answers 403 or 404 to clinic B\'s owner on every one of them, and changes nothing', async () => {
        const before = await snapshot(w.clinicId);
        const other = await w.as(w.otherOwner);
        const resource = (await db().selectFrom('resources').select('id').where('clinic_id', '=', w.otherClinicId).executeTakeFirstOrThrow()).id;
        const own = { service: await w.serviceId('ortho_fixed', w.otherClinicId), day: nextWeekday(6, 12), resource };
        let checked = 0;
        for (const g of staffRoutes()) {
            if (OTHER_SYSTEMS.some((p) => g.path.startsWith(p))) continue;
            const params = [...g.path.matchAll(/:(\w+)/g)].map((m) => m[1]).filter((p) => !NOT_IDS.has(p));
            if (!params.length) continue;
            const url = fill(g.path, ids);
            const data = VALID_BODIES[key(g)]?.(own) ?? {};
            const r =
                key(g) === 'POST /patients/:patient/documents/upload'
                    ? await other.raw(`${url}?kind=opg`, PNG, 'image/png')
                    : g.method === 'get'
                      ? await other.json(url)
                      : await other[g.method === 'patch' ? 'put' : g.method](url, data);
            const expected = key(g) in NO_OP_ANSWERS ? [NO_OP_ANSWERS[key(g)]] : [403, 404];
            expect(expected, `${key(g)} → ${url}: ${r.status} ${JSON.stringify(r.body)}`).toContain(r.status);
            checked++;
        }
        expect(checked).toBeGreaterThan(40);
        expect(await snapshot(w.clinicId)).toEqual(before);
    });
});

/** One of every record a staff route can name, in clinic A, made the way the staff make them. */
async function fillClinicA(w: World): Promise<void> {
    const owner = await w.as(w.owner);
    const ok = (r: { status: number; body: unknown }, what: string) => expect([200, 302, 303], `${what}: ${JSON.stringify(r.body)}`).toContain(r.status);
    const patient = await w.patient();
    ok(await owner.post(`/patients/${patient}/guardians`, { name: 'مادر مینا', mobile: '09351111111', relation: 'مادر' }), 'guardian');
    ok(await owner.post(`/patients/${patient}/documents`, { kind: 'opg' }), 'document');
    ok(await owner.post(`/patients/${patient}/intake`, {}), 'intake form');
    ok(await owner.post(`/patients/${patient}/offers`, { service_id: await w.serviceId('ortho_fixed') }), 'treatment offer');
    ok(await owner.post(`/patients/${patient}/retention`, { upper_kind: 'removable', lower_kind: 'fixed', started_on: '2026-01-01' }), 'retention');
    ok(await owner.post('/settings/devices', { name: 'پذیرش', abilities: ['pos', 'folder'] }), 'device');
    const sensorPc = (await db().selectFrom('clinic_devices').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post(`/patients/${patient}/capture`, { device_id: sensorPc, kind: 'periapical' }), 'sensor capture');
    ok(await owner.post('/settings/insurers', { name: 'تأمین اجتماعی' }), 'insurer');
    const insurer = (await db().selectFrom('insurers').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.put(`/settings/insurers/${insurer}/coverage`, { target: 'all', covered: true, ceiling_percent: 30 }), 'insurance coverage');
    ok(await owner.put(`/services/${await w.serviceId('ortho_fixed')}/insurance-tariffs`, { insurer_id: insurer, level_key: 'metal', insurer_pays: 1_000_000 }), 'insurance level tariff');
    ok(await owner.post('/settings/dental-labs', { name: 'لابراتوار نمونه' }), 'dental lab');
    const dentalLab = (await db().selectFrom('dental_labs').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post(`/settings/dental-labs/${dentalLab}/prices`, { name: 'روکش', price: 1_000_000 }), 'dental lab price');
    ok(await owner.post(`/patients/${patient}/lab-jobs`, { lab_id: dentalLab, title: 'روکش' }), 'lab job');
    const labJob = (await db().selectFrom('lab_jobs').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post(`/lab-work/${labJob}/move`, { to: 'sent', confirm_unpaid: true }), 'lab job sent');
    ok(await owner.post(`/lab-work/${labJob}/move`, { to: 'received' }), 'lab job back');
    ok(await owner.post(`/lab-work/accounts/${dentalLab}/invoices`, { number: 'A-1', issued_on: '2026-01-01', amount: 1_000_000, jobs: [{ id: labJob }] }), 'lab invoice');
    const device = (await db().selectFrom('clinic_devices').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    expect((await owner.post(`/patients/${patient}/pos`, { device_id: device, amount: 1_000_000 })).status, 'card reader request').toBe(201);
    await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
    // A treatment file with one row (decisions/0305): the world publishes no general treatment, so the row is written
    // straight into the file the page's save opened.
    ok(await owner.put(`/patients/${patient}/plan`, { rows: [] }), 'treatment file');
    const file = (await db().selectFrom('treatment_bundles').select('id').where('clinic_id', '=', w.clinicId).where('kind', '=', 'general').orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
    await db().insertInto('treatment_plan_rows').values({ clinic_id: w.clinicId, bundle_id: file, service_id: await w.serviceId('ortho_fixed'), teeth: '[]' }).execute();
    const consult = await w.typeId('consult');
    ok(await owner.post('/appointments', { patient_id: patient, appointment_type_id: consult, day: nextWeekday(6), start: '09:00' }), 'appointment');
    const appointment = (await db().selectFrom('appointments').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post(`/appointments/${appointment}/payments`, { amount: 300_000, method: 'cash' }), 'payment');
    ok(await owner.post(`/patients/${patient}/plans`, { title: 'ارتودنسی', total: 90_000_000, count: 2, first_due_on: '2026-01-01' }), 'plan');
    ok(await owner.post('/visits', { patient_id: await w.patient(), kind: 'emergency', reason: 'براکت کنده شده' }), 'visit');
    ok(await owner.post('/settings/notifications/test', { event: 'completion.escalation' }), 'notification');
    const visit = (await db().selectFrom('visits').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    const chair = (await db().selectFrom('resources').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post(`/visits/${visit}/seat`, { resource_id: chair }), 'seating');
    ok(await owner.post(`/visits/${visit}/call`, {}), 'doctor call');
    ok(await owner.post(`/visits/${visit}/session`, {}), 'clinical session');
    const session = (await db().selectFrom('clinical_sessions').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post(`/sessions/${session}/actions`, { code: 'note', details: { text: 'بستن براکت' } }), 'clinical action');
    ok(await owner.post('/leads', { name: 'نگار رضایی', mobile: '09123456789' }), 'lead');
    ok(await owner.post('/tasks', { title: 'پیگیری', patient_id: patient, checklist: 'یک مورد' }), 'task');
    const task = (await db().selectFrom('tasks').select('id').where('clinic_id', '=', w.clinicId).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
    ok(await owner.raw(`/tasks/${task}/files?name=x`, PNG, 'image/png'), 'task file');
    ok(await owner.post('/tasks/recurring', { title: 'بستن صندوق', frequency: 'daily' }), 'recurring task');
    ok(await owner.post(`/tasks/team/${w.clinicianStaffId}/absences`, { from_day: '2099-01-01', to_day: '2099-01-02' }), 'leave');
    ok(await owner.post('/waitlist', { patient_id: patient, appointment_type_id: consult, earliest_day: nextWeekday(6), latest_day: nextWeekday(6, 30) }), 'waitlist');
    ok(await owner.post('/settings/blocks', { owner_type: 'clinic', from_day: nextWeekday(1, 40), to_day: nextWeekday(1, 40), reason: 'تعطیل' }), 'block');
    ok(await owner.raw('/settings/appearance/images/logo', PNG, 'image/png'), 'logo');
    ok(await owner.post('/colleagues', { name: 'دکتر رضا نوری', specialty: 'جراح فک' }), 'colleague');
    ok(await owner.raw('/settings/import/preview?kind=patients&name=a.csv', Buffer.from('نام,نام خانوادگی\nآوا,کرمی\n'), 'text/csv'), 'import');
    ok(await owner.raw('/documents/inbox/upload?name=scan.png', PNG, 'image/png'), 'inbox file');
    ok(await owner.post(`/patients/${patient}/cover-sheets`, {}), 'cover sheet');
    ok(await owner.post(`/patients/${patient}/letters`, { template: 'opinion' }), 'letter');
    ok(await owner.post('/inventory/locations', { name: 'کشوی یونیت ۱' }), 'stock place');
    ok(await owner.post('/inventory/suppliers', { name: 'پخش دندان' }), 'supplier');
    ok(await owner.post('/inventory/purchases', {}), 'purchase');
    ok(await owner.post('/inventory/items', { name: 'کیت براکت', category: 'brackets', usage_unit: 'کیت', purchase_unit: 'جعبه', per_purchase: 10, barcodes: [{ code: 'BRK-001', unit: 'purchase' }] }), 'stock item');
    const stockItem = (await db().selectFrom('inventory_items').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post('/inventory/rules', { source: 'action', action_code: 'bond', item_id: stockItem, qty: 1, qty_mode: 'per_tooth' }), 'usage rule');
    ok(await owner.post(`/sessions/${session}/usage`, { item_id: stockItem, qty: 1 }), 'usage extra');
    // An extra the doctor's signature drafted (decisions/0185), the way draftSessionCharges writes one.
    const treatment = (await db().selectFrom('patient_treatments').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    await db().insertInto('extra_charges').values({ clinic_id: w.clinicId, patient_id: patient, treatment_id: treatment, session_id: session, extra_key: 'rebond', label: 'چسباندن دوباره', qty: 1, unit_amount: 5_000_000, amount: 5_000_000 }).execute();
    // A claim is opened only by a covered treatment's start; written directly so the claim routes' id exists.
    await db().insertInto('payment_links').values({ clinic_id: w.clinicId, patient_id: patient, amount: 1_000_000, expires_at: new Date(Date.now() + 3600_000), created_by: w.owner.id }).execute();
    await db().insertInto('insurance_claims').values({ clinic_id: w.clinicId, insurer_id: insurer, patient_id: patient, treatment_id: treatment, amount: 1_000_000 }).execute();
    ok(await owner.post('/inventory/counts', { location_id: (await db().selectFrom('inventory_locations').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id }), 'stock count');
    // A signing code needs the clinic's SMS through Core; the request row is what the confirm route names.
    await db().insertInto('signature_requests').values({ clinic_id: w.clinicId, patient_id: patient, template: 'treatment_consent@1', data: '{}', page_hash: '0'.repeat(64), signer_name: 'مینا', signer_mobile: '09350000000', signer_relation: null, code_hash: '0'.repeat(64), expires_at: new Date(Date.now() + 600_000) }).execute();
    // A penalty the worker suggested, the way runIncentives writes one.
    await db().insertInto('incentive_suggestions').values({ clinic_id: w.clinicId, patient_id: patient, rule_id: 1, subject: 'no_show:appointment:0', kind: 'penalty', amount: 1_000_000, detail: 'آزمون' }).execute();
    if (!(await db().selectFrom('capacity_rules').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirst())) {
        ok(await owner.post('/settings/capacity-rules', { kind: 'max_per_day', appointment_type_id: consult, max_count: 5 }), 'capacity rule');
    }
    ok(await owner.post('/settings/campaigns', { name: 'آگهی دیوار', source: 'divar', starts_on: '2026-11-01', ends_on: '', spend_rials: 50_000_000, is_active: true }), 'campaign');
    ok(await owner.post('/settings/message-templates', { title: 'پس از تماس', body: '{name} عزیز، ممنونیم.', is_active: true }), 'message template');
    ok(await owner.post(`/patients/${patient}/receive`, { amount: 1_000_000, method: 'cheque', sayad_id: '1234567890123456', bank: 'ملت', due_on: '2026-12-01' }), 'received cheque');
    ok(await owner.post('/bank-accounts', { title: 'حساب جاری', bank: 'ملت' }), 'bank account');
    ok(await owner.post('/settings/backup/destinations', { label: 'فضای ابری', enabled: true, config: { kind: 's3', endpoint: 'https://s3.example.com', region: 'ir', bucket: 'clinic', accessKey: 'AK', secretKey: 'very-secret' } }), 'backup destination');
    ok(await owner.post('/settings/backup/filters', { name: 'بیماران', schedule: 'none', choice: { sets: { patients: {} }, files: true } }), 'saved backup filter');
    const bankAccount = (await db().selectFrom('bank_accounts').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post('/chequebooks', { bank_account_id: bankAccount, first_serial: '100', sheets: 10 }), 'chequebook');
    const chequebook = (await db().selectFrom('chequebooks').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post('/cheques/issued', { chequebook_id: chequebook, serial: '100', amount: 1_000_000, due_on: '2026-12-01', payee_kind: 'other', payee_name: 'تأمین‌کننده' }), 'issued cheque');
    ok(await owner.post('/settings/forms', { title: 'فرم رضایت', fields: [{ type: 'signature', label: 'امضا', required: true }] }), 'clinic form');
    const clinicForm = (await db().selectFrom('clinic_forms').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post(`/patients/${patient}/forms/send`, { form_id: clinicForm }), 'patient form');
    ok(await owner.post('/settings/drugs/starter'), 'starter drugs');
    ok(await owner.put('/settings/attendance', { enabled: true, source: 'device', networks: [], grace_min: 10 }), 'attendance on');
    const staffA = (await db().selectFrom('staff').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post('/attendance/punches', { staff_id: staffA, day: '2026-01-05', time: '08:00', reason: 'دستگاه خاموش بود' }), 'attendance punch');
    ok(await owner.put('/payroll/contracts', { staff_id: staffA, pay_kind: 'monthly', base: 100_000_000, housing: 0, groceries: 0, other_allowance: 0, children: 0, insured: true }), 'payroll contract');
    ok(await owner.post('/payroll/advances', { staff_id: staffA, kind: 'advance', amount: 1_000_000, given_on: '2026-01-05', method: 'cash' }), 'payroll advance');
    ok(await owner.post('/payroll/compute', { month: '1404-10' }), 'payroll compute');
    ok(await owner.post('/earnings/contracts', { staff_id: w.clinicianStaffId, starts_on: '2026-01-01', fixed_monthly: 0, minimum_on: false, tax_mode: 'doctor' }), 'doctor contract');
    ok(await owner.post('/earnings/advances', { staff_id: w.clinicianStaffId, kind: 'charge', amount: 1_000_000, given_on: '2026-01-05', note: 'اجارهٔ یونیت' }), 'doctor charge');
    ok(await owner.post('/earnings/settlements', { staff_id: w.clinicianStaffId, from: '2026-01-01', to: '2026-01-31' }), 'doctor settlement');
    ok(await owner.post('/knowledge/items', { kind: 'note', title: 'بستن رابردم', link_url: 'https://www.aparat.com/v/x' }), 'knowledge note');
    const note = (await db().selectFrom('knowledge_items').select('id').where('clinic_id', '=', w.clinicId).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
    ok(await owner.raw(`/knowledge/items/${note}/files?name=tray`, PNG, 'image/png'), 'knowledge file');
    const assistantStaff = (await db().selectFrom('staff').select('id').where('clinic_id', '=', w.clinicId).where('role', '=', 'assistant').executeTakeFirstOrThrow()).id;
    ok(await owner.post(`/knowledge/doctors/${w.clinicianStaffId}/assistants`, { assistant_id: assistantStaff }), 'assistant assignment');
    ok(await owner.post('/reports/saved', { name: 'روش پرداخت', shared: true, definition: { dataset: 'payments', group_by: ['method'], measures: [{ fn: 'count' }] } }), 'saved report');
    const report = (await db().selectFrom('saved_reports').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    ok(await owner.post('/dashboard/pins', { report: String(report) }), 'dashboard pin');
    ok(await owner.post('/settings/club-rewards', { title: 'جرم‌گیری رایگان', cost: 100, kind: 'service' }), 'club reward');
    ok(await owner.post(`/services/${await w.serviceId('ortho_fixed')}/advice`, { title: 'مسواک', body: 'بعد از هر وعده مسواک بزنید.', in_app: true, sms: false }), 'treatment advice');
}

/** Clinic A's rows in every table a cross-clinic call could change. */
async function snapshot(clinicId: number): Promise<Record<string, unknown[]>> {
    const out: Record<string, unknown[]> = {};
    // unit_assignments: no route names a seating, but a cross-clinic seat or unseat would change it.
    for (const table of new Set([...Object.values(PARAM_TABLES).map((t) => t.split('.')[0]), 'unit_assignments'])) {
        out[table] = (await sql`SELECT * FROM ${sql.table(table)} WHERE clinic_id = ${clinicId} ORDER BY id`.execute(db())).rows;
    }
    return out;
}

describe('ids in a request body name only the clinic\'s own records', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('refuses clinic A\'s patients, types, staff and services in clinic B\'s forms', async () => {
        const patientA = await w.patient();
        const consultA = await w.typeId('consult');
        const resourceA = (await db().selectFrom('resources').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        const other = await w.as(w.otherOwner);
        const patientB = await w.patient(w.otherClinicId);
        const consultB = await w.typeId('consult', w.otherClinicId);
        const day = nextWeekday(6, 20);
        const tries: Array<[string, () => Promise<{ status: number }>]> = [
            ['task for a patient', () => other.post('/tasks', { title: 'پیگیری', patient_id: patientA })],
            ['waitlist patient', () => other.post('/waitlist', { patient_id: patientA, appointment_type_id: consultB, earliest_day: day, latest_day: day })],
            ['waitlist type', () => other.post('/waitlist', { patient_id: patientB, appointment_type_id: consultA, earliest_day: day, latest_day: day })],
            ['booking type', () => other.post('/appointments', { patient_id: patientB, appointment_type_id: consultA, day, start: '10:00' })],
            ['block on a chair', () => other.post('/settings/blocks', { owner_type: 'resource', owner_id: resourceA, from_day: day, to_day: day })],
            ['block on a clinician', () => other.post('/settings/blocks', { owner_type: 'staff', owner_id: w.clinicianStaffId, from_day: day, to_day: day })],
            ['capacity rule type', () => other.post('/settings/capacity-rules', { kind: 'max_per_day', appointment_type_id: consultA, max_count: 3 })],
            ['treatment service', async () => other.post(`/patients/${patientB}/treatments`, { service_id: await w.serviceId('ortho_fixed'), form: {} })],
            ['walk-in patient', () => other.post('/visits', { patient_id: patientA, kind: 'walk_in' })],
            ['seat on a unit', async () => other.post(`/visits/${await walkInOf(w)}/seat`, { resource_id: resourceA })],
            ['call a foreign doctor', async () => other.post(`/visits/${await seatedWalkInOf(w)}/call`, { clinician_id: w.clinicianStaffId })],
            ['walk-in clinician', () => other.post('/visits', { patient_id: patientB, kind: 'walk_in', clinician_id: w.clinicianStaffId })],
            ['lead into a patient', async () => other.post(`/leads/${await leadOf(other)}/convert`, { patient_id: patientA })],
        ];
        const accepted: string[] = [];
        for (const [what, send] of tries) if (![403, 404, 422].includes((await send()).status)) accepted.push(what);
        expect(accepted.join(', ')).toBe('');
    });
});

/** An open walk-in visit in clinic B. */
async function walkInOf(w: World): Promise<number> {
    await (await w.as(w.otherOwner)).post('/visits', { patient_id: await w.patient(w.otherClinicId), kind: 'walk_in' });
    return (await db().selectFrom('visits').select('id').where('clinic_id', '=', w.otherClinicId).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
}

/** An open walk-in in clinic B, seated on one of B's units. */
async function seatedWalkInOf(w: World): Promise<number> {
    const visit = await walkInOf(w);
    const chair = (await db().selectFrom('resources').select('id').where('clinic_id', '=', w.otherClinicId).executeTakeFirstOrThrow()).id;
    await (await w.as(w.otherOwner)).post(`/visits/${visit}/seat`, { resource_id: chair });
    return visit;
}

/** A fresh lead in the signed-in clinic. */
async function leadOf(as: Awaited<ReturnType<World['as']>>): Promise<number> {
    const r = await as.post('/leads', { name: 'متقاضی تازه', mobile: `0912${String(Date.now()).slice(-7)}` });
    return Number(String(r.headers.location).split('/').pop());
}
