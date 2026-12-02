/**
 * A stand-in for Ortho Core in tests, on 127.0.0.1 and a free port: the product API (/api/v1) as
 * Core answers it, with HTTP Basic and the client id and secret. It keeps everything in memory.
 *
 * - Messaging, wallet, files, modules, packages, invites and grants (`api.*` switches and stores).
 * - Product sign-in (Core docs/integrations/sign-in-api.md, clinic decisions/0031): `api.people`
 *   holds Core's people by `sub` with their plain password (a fake: no hashing needed to play
 *   Core's answers), the clients they are linked to and whether they are on the Ortho team.
 *   `api.canAuthenticate` / `api.canSetPassword` play the client's switches, `api.smsOn` Core's SMS,
 *   `api.signInDown` a Core that does not answer (502), `api.locked` numbers locked by Core.
 *   Codes are always `api.code`. `/auth/migrate` checks the legacy bcrypt hash for real.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
import express from 'express';

/** A person in the fake Core. */
export interface FakePerson {
    sub: string;
    name: string;
    /** Clinic form (09…), primary first. */
    mobiles: string[];
    password: string | null;
    active: boolean;
    /** Client ids the person is linked to (Core's user_links). */
    links: Set<string>;
    team: boolean;
}

export async function startFakeCore(clientId: string, clientSecret: string) {
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.use(express.json());
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const api = {
        canMessage: true,
        /** Sign-in API (decisions/0031). */
        people: new Map<string, FakePerson>(),
        canAuthenticate: true,
        canSetPassword: true,
        smsOn: false,
        signInDown: false,
        locked: new Set<string>(),
        code: '12345',
        /** Every sign-in API call, as "METHOD path" (never the body: it carries passwords). */
        signInCalls: [] as string[],
        accounts: new Map<string, { id: string; name: string; external_ref: string; owner: string | null; balance_rials: number; active: boolean }>(),
        messages: new Map<string, { id: string; account: string; to: string; text: string; price_rials: number }>(),
        /** Leads reported to the team's CRM (Core's POST /crm/leads, its decisions/0032). */
        leads: [] as Array<Record<string, unknown>>,
        grants: new Map<string, { available: number; used: string[] }>(),
        /** Answer 409 to every grant use, as Core does when the grant was used elsewhere meanwhile. */
        grantUsedElsewhere: false,
        /** Packages on sale (Core's GET /plans) and what was bought, as Core keeps them. */
        plans: [] as Array<{ key: string; label: string; feature: string; quota_gb: number | null; prices: Array<{ months: number; price_rials: number }> }>,
        /** Stored files by id (the sealed bytes the clinic sent), and a switch that answers 507. */
        files: new Map<string, Buffer>(),
        /** Each stored file's purpose and label (X-File-Purpose, X-File-Label: backups, decisions/0342) and order of arrival. */
        fileMeta: new Map<string, { account: string; purpose: string; label: string | null; seq: number }>(),
        storageFull: false,
        /** The product's modules as Core reports them (the same for every account), Core's activations, and a switch that makes the module routes answer 503. */
        modules: [] as Array<{ key: string; label: string; pitch: string; state: 'active' | 'available' | 'not_for_residents'; via: 'pilot' | 'free' | 'package' | null; plan: string | null; prices: Array<{ months: number; price_rials: number }>; ends_at: string | null }>,
        activations: [] as Array<{ account: string; module: string; sub: string | null }>,
        modulesDown: false,
        /** Top-ups started from the clinic, and the one invite code Core accepts (it gives clinic.create once). */
        topups: [] as Array<{ account: string; amount: number; sub: string; return_url: string }>,
        inviteCode: 'ABCD-EFGH',
        /** The price per active patient-app patient per month (null = free), and the usage reports Core charged. */
        appPatientPrice: null as number | null,
        usage: [] as Array<{ account: string; period: string; quantity: number; amount: number; key: string }>,
        /** The daily health reports received (decisions/0114), as Core's board stores them. */
        health: [] as Array<{ account: string; metrics: Record<string, number> }>,
        /**
         * AI through Core (Core decisions/0034): `available` plays Core's key and the «اجازهٔ هوش مصنوعی»
         * switch (false answers 403 on /ai/messages), `aiReply` the model's text, `aiAsked` each request body.
         */
        aiAvailable: true,
        aiReply: '',
        /** The `use` of each status question. */
        aiStatusAsked: [] as string[],
        aiAsked: [] as Array<{ use: string; system: string; messages: Array<{ role: string; content: string }>; json_schema?: object }>,
        subscriptions: [] as Array<{ id: string; account: string; plan: string; label: string; feature: string; quota_gb: number | null; months: number; price_rials: number; starts_at: string; ends_at: string; key: string | null }>,
    };
    const PART_PRICE = 1000;
    const publicAccount = ({ owner: _owner, ...a }: { owner: string | null } & Record<string, unknown>) => a;
    app.use('/api/v1', (req, res, next) => {
        const [id, secret] = Buffer.from(String(req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString().split(':').map(decodeURIComponent);
        if (id !== clientId || secret !== clientSecret) return void res.status(401).json({ error: 'unauthorized', message: 'invalid client' });
        // Like Core: grant routes need only the product's credentials, not the messaging switch.
        if (!api.canMessage && !req.path.startsWith('/auth/') && !req.path.startsWith('/users/') && !req.path.startsWith('/plans') && !req.path.startsWith('/subscriptions') && !req.path.endsWith('/subscriptions') && !req.path.startsWith('/files') && !req.path.endsWith('/storage') && !req.path.includes('/modules') && !req.path.startsWith('/ai')) return void res.status(403).json({ error: 'forbidden', message: 'this product may not use messaging' });
        next();
    });
    // ---- Product sign-in API (Core's http/signInApi.ts), decisions/0031 ----
    const personJson = (p: FakePerson) => ({ sub: p.sub, name: p.name, mobiles: p.mobiles, is_active: p.active, doctor_kind: null, password_changed_at: p.password ? new Date().toISOString() : null, password_weak: !!p.password && p.password.length < 8 });
    const byMobile = (m: string) => [...api.people.values()].find((p) => p.mobiles.includes(String(m)));
    const refuse = (res: express.Response, status: number, error: string, errors?: Record<string, string>) => void res.status(status).json({ error, message: error, ...(errors ? { errors } : {}) });
    app.use(['/api/v1/auth', '/api/v1/users/ensure', '/api/v1/users/by-mobile', '/api/v1/users/:sub/password'], (req, res, next) => {
        api.signInCalls.push(`${req.method} ${req.originalUrl.replace('/api/v1', '')}`);
        if (api.signInDown) return refuse(res, 502, 'bad_gateway');
        const setting = req.method === 'PUT' && req.originalUrl.endsWith('/password');
        if (setting ? !api.canSetPassword : !api.canAuthenticate) return refuse(res, 403, 'forbidden');
        if (req.originalUrl.startsWith('/api/v1/auth') && !req.body?.client_ip) return refuse(res, 422, 'invalid', { client_ip: 'required' });
        next();
    });
    app.post('/api/v1/auth/password', (req, res) => {
        const mobile = String(req.body.mobile);
        if (api.locked.has(mobile)) return void res.status(423).set('Retry-After', '600').json({ error: 'locked', message: 'locked', retry_after: 600 });
        const p = byMobile(mobile);
        if (!p || !p.active || !p.password || p.password !== req.body.password) return refuse(res, 401, 'invalid_credentials');
        p.links.add(clientId);
        res.json({ person: personJson(p) });
    });
    app.post('/api/v1/auth/migrate', (req, res) => {
        const { mobile, name, password, legacy_hash: hash } = req.body as Record<string, string>;
        if (Buffer.byteLength(password) > 72) return refuse(res, 422, 'password_too_long', { password: 'too long' });
        if (!/^\$2[aby]\$/.test(hash) || !bcrypt.compareSync(password, hash)) return refuse(res, 422, 'invalid', { legacy_hash: 'mismatch' });
        if (api.locked.has(mobile)) return void res.status(423).json({ error: 'locked', message: 'locked', retry_after: 600 });
        let p = byMobile(mobile);
        if (p && !p.active) return refuse(res, 401, 'invalid_credentials');
        if (p && p.password && p.password !== password) return refuse(res, 409, 'password_differs');
        const created = !p;
        p ??= { sub: randomUUID(), name, mobiles: [mobile], password: null, active: true, links: new Set(), team: false };
        p.password = password;
        p.links.add(clientId);
        api.people.set(p.sub, p);
        res.status(created ? 201 : 200).json({ person: personJson(p), created });
    });
    app.post('/api/v1/auth/code', (req, res) => {
        if (!api.smsOn) return refuse(res, 503, 'unavailable');
        res.status(202).json({ sent: true, ttl: 120 });
    });
    app.post('/api/v1/auth/code/verify', (req, res) => {
        const p = byMobile(String(req.body.mobile));
        if (!p || !p.active || req.body.code !== api.code) return refuse(res, 401, 'invalid_credentials');
        p.links.add(clientId);
        res.json({ person: personJson(p) });
    });
    app.post('/api/v1/auth/register', (req, res) => {
        const { mobile, name, password, invite_code: invite, code } = req.body as Record<string, string>;
        if (byMobile(mobile)) return refuse(res, 422, 'invalid', { mobile: 'این شماره حساب دارد؛ با رمز همان حساب وارد شوید.' });
        if (!api.inviteCode || String(invite).toUpperCase() !== api.inviteCode) return refuse(res, 422, 'invalid', { invite_code: 'کد دعوت معتبر نیست.' });
        if (String(password).length < 8) return refuse(res, 422, 'invalid', { password: 'رمز عبور دست‌کم ۸ نویسه است.' });
        if (api.smsOn && code !== api.code) return refuse(res, 422, 'invalid', { code: 'کد درست نیست.' });
        api.inviteCode = '';
        const p: FakePerson = { sub: randomUUID(), name, mobiles: [mobile], password, active: true, links: new Set([clientId]), team: false };
        api.people.set(p.sub, p);
        const g = api.grants.get(p.sub) ?? { available: 0, used: [] };
        g.available++;
        api.grants.set(p.sub, g);
        res.status(201).json({ person: personJson(p), grants: ['clinic.create'] });
    });
    app.post('/api/v1/users/ensure', (req, res) => {
        const found = byMobile(String(req.body.mobile));
        const p = found ?? { sub: randomUUID(), name: String(req.body.name), mobiles: [String(req.body.mobile)], password: null, active: true, links: new Set<string>(), team: false };
        p.links.add(clientId);
        api.people.set(p.sub, p);
        res.status(found ? 200 : 201).json({ person: personJson(p), created: !found });
    });
    app.get('/api/v1/users/by-mobile/:mobile', (req, res) => {
        const p = byMobile(req.params.mobile);
        if (!p) return refuse(res, 404, 'not_found');
        res.json({ person: personJson(p) });
    });
    app.put('/api/v1/users/:sub/password', (req, res) => {
        const p = api.people.get(req.params.sub);
        if (!p || !p.active) return refuse(res, 404, 'not_found');
        const elsewhere = [...p.links].some((c) => c !== clientId);
        if (p.team || (p.password && elsewhere)) return refuse(res, 403, 'password_owned_elsewhere');
        if (String(req.body.password).length < 8) return refuse(res, 422, 'invalid', { password: 'رمز عبور دست‌کم ۸ نویسه است.' });
        p.password = String(req.body.password);
        res.status(204).end();
    });
    app.post('/api/v1/users/:sub/password', (req, res) => {
        const p = api.people.get(req.params.sub);
        if (!p || !p.active) return refuse(res, 404, 'not_found');
        if (p.password && req.body.current !== p.password) return refuse(res, 422, 'invalid', { current: 'رمز فعلی درست نیست.' });
        if (String(req.body.password).length < 8) return refuse(res, 422, 'invalid', { password: 'رمز عبور دست‌کم ۸ نویسه است.' });
        p.password = String(req.body.password);
        res.status(204).end();
    });
    app.get('/api/v1/users/:sub/grants', (req, res) => {
        const g = api.grants.get(req.params.sub) ?? { available: 0, used: [] };
        res.json({ grants: [{ grant: 'clinic.create', available: g.available, used: g.used.map((ref) => ({ ref, used_at: new Date().toISOString() })) }] });
    });
    app.post('/api/v1/users/:sub/grants/:grant/use', (req, res) => {
        const g = api.grants.get(req.params.sub);
        const ref = String(req.body.ref ?? '');
        if (req.params.grant !== 'clinic.create') return void res.status(404).json({ error: 'not_found', message: 'unknown grant' });
        if (g?.used.includes(ref)) return void res.json({ grant: { grant: 'clinic.create', ref } });
        if (!g || g.available < 1 || api.grantUsedElsewhere) return void res.status(409).json({ error: 'conflict', message: 'no unused grant' });
        g.available--;
        g.used.push(ref);
        res.json({ grant: { grant: 'clinic.create', ref } });
    });
    app.post('/api/v1/files', express.raw({ type: () => true, limit: '30mb' }), (req, res) => {
        if (!api.accounts.has(String(req.query.account))) return void res.status(404).json({ error: 'not_found', message: 'unknown account' });
        if (api.storageFull) return void res.status(507).json({ error: 'storage_full', message: 'storage quota is full' });
        const id = crypto.randomUUID();
        api.files.set(id, req.body as Buffer);
        api.fileMeta.set(id, { account: String(req.query.account), purpose: String(req.get('x-file-purpose') ?? 'file'), label: req.get('x-file-label') ?? null, seq: api.fileMeta.size });
        res.status(201).json({ file: { id, size_bytes: (req.body as Buffer).length }, usage: { used_bytes: 0, quota_bytes: null, files: api.files.size } });
    });
    // Core's listing of an account's files by purpose and label prefix, newest first, at most 1000 (decisions/0342).
    app.get('/api/v1/files', (req, res) => {
        const prefix = String(req.query.prefix ?? '');
        const files = [...api.fileMeta.entries()]
            .filter(([, m]) => m.account === String(req.query.account) && m.purpose === String(req.query.purpose ?? 'file') && (m.label ?? '').startsWith(prefix))
            .sort(([, a], [, b]) => b.seq - a.seq)
            .slice(0, 1000)
            .map(([id, m]) => ({ id, size_bytes: api.files.get(id)!.length, content_type: 'application/octet-stream', sha256: createHash('sha256').update(api.files.get(id)!).digest('hex'), purpose: m.purpose, label: m.label, created_at: new Date().toISOString() }));
        res.json({ files });
    });
    app.delete('/api/v1/files/:id', (req, res) => {
        api.files.delete(req.params.id);
        api.fileMeta.delete(req.params.id);
        res.status(204).end();
    });
    app.get('/api/v1/files/:id', (req, res) => {
        const f = api.files.get(req.params.id);
        if (!f) return void res.status(404).json({ error: 'not_found', message: 'unknown file' });
        res.type('application/octet-stream').send(f);
    });
    app.get('/api/v1/accounts/:id/storage', (_req, res) => {
        const used = [...api.files.values()].reduce((n, b) => n + b.length, 0);
        res.json({ used_bytes: used, quota_bytes: null, files: api.files.size });
    });
    const moduleStates = (account: string) =>
        api.modules.map((m) => {
            const bought = m.plan && api.subscriptions.some((s) => s.account === account && s.plan === m.plan);
            const on = api.activations.some((a) => a.account === account && a.module === m.key);
            return m.state === 'available' && (bought || on) ? { ...m, state: 'active' as const, via: bought ? ('package' as const) : ('free' as const) } : m;
        });
    app.get('/api/v1/accounts/:id/modules', (req, res) => {
        if (api.modulesDown) return void res.status(503).json({ error: 'unavailable', message: 'down' });
        res.json({ modules: moduleStates(req.params.id) });
    });
    app.post('/api/v1/accounts/:id/modules/:module/activate', (req, res) => {
        const m = moduleStates(req.params.id).find((x) => x.key === req.params.module);
        if (!m) return void res.status(404).json({ error: 'not_found', message: 'unknown module' });
        if (m.state === 'available' && m.prices.length) return void res.status(422).json({ error: 'invalid', message: 'priced', errors: { module: 'priced' } });
        if (m.state === 'available') api.activations.push({ account: req.params.id, module: m.key, sub: req.body.sub ?? null });
        res.json({ module: moduleStates(req.params.id).find((x) => x.key === req.params.module) });
    });
    app.post('/api/v1/accounts/:id/topups', (req, res) => {
        if (!api.accounts.has(req.params.id)) return void res.status(404).json({ error: 'not_found', message: 'unknown account' });
        if (!(Number(req.body.amount) >= 10_000)) return void res.status(422).json({ error: 'invalid', message: 'amount', errors: { amount: 'min' } });
        api.topups.push({ account: req.params.id, amount: Number(req.body.amount), sub: String(req.body.sub), return_url: String(req.body.return_url) });
        res.status(201).json({ url: `https://gateway.example/pay/${api.topups.length}` });
    });
    app.post('/api/v1/users/:sub/invites', (req, res) => {
        if (String(req.body.code).toUpperCase() !== api.inviteCode) return void res.status(422).json({ error: 'invalid', message: 'code', errors: { code: 'invalid' } });
        api.inviteCode = '';
        const g = api.grants.get(req.params.sub) ?? { available: 0, used: [] };
        g.available++;
        api.grants.set(req.params.sub, g);
        res.json({ grants: ['clinic.create'] });
    });
    app.get('/api/v1/meters', (_req, res) => res.json({ meters: [{ key: 'app_patient', label: 'بیمار فعال اپلیکیشن در ماه', price_rials: api.appPatientPrice }] }));
    app.post('/api/v1/accounts/:id/usage', (req, res) => {
        const a = api.accounts.get(req.params.id);
        if (!a) return void res.status(404).json({ error: 'not_found', message: 'unknown account' });
        const again = api.usage.find((u) => u.key === req.body.idempotency_key);
        const charge = (u: { period: string; quantity: number; amount: number }) => ({ meter: 'app_patient', period: u.period, quantity: u.quantity, unit_price_rials: api.appPatientPrice ?? 0, amount_rials: u.amount });
        if (again) return void res.json({ charge: charge(again), balance_rials: a.balance_rials });
        const amount = (api.appPatientPrice ?? 0) * Number(req.body.quantity);
        if (a.balance_rials < amount) return void res.status(402).json({ error: 'insufficient_balance', message: 'insufficient balance' });
        a.balance_rials -= amount;
        const u = { account: a.id, period: String(req.body.period), quantity: Number(req.body.quantity), amount, key: String(req.body.idempotency_key) };
        api.usage.push(u);
        res.status(201).json({ charge: charge(u), balance_rials: a.balance_rials });
    });
    app.post('/api/v1/accounts/:id/health', (req, res) => {
        if (!api.accounts.has(req.params.id)) return void res.status(404).json({ error: 'not_found', message: 'unknown account' });
        const metrics = (req.body ?? {}).metrics as Record<string, unknown>;
        if (!metrics || Object.values(metrics).some((v) => !Number.isInteger(v) || (v as number) < 0)) return void res.status(422).json({ error: 'invalid', message: 'metrics' });
        api.health.push({ account: req.params.id, metrics: metrics as Record<string, number> });
        res.status(204).end();
    });
    app.get('/api/v1/plans', (_req, res) => res.json({ plans: api.plans }));
    app.post('/api/v1/subscriptions', (req, res) => {
        const a = api.accounts.get(String(req.body.account));
        if (!a) return void res.status(404).json({ error: 'not_found', message: 'unknown account' });
        const again = api.subscriptions.find((s) => req.body.idempotency_key && s.key === req.body.idempotency_key);
        if (again) return void res.json({ subscription: again, balance_rials: a.balance_rials });
        const plan = api.plans.find((p) => p.key === req.body.plan);
        const price = plan?.prices.find((p) => p.months === Number(req.body.months))?.price_rials;
        if (!plan || !price) return void res.status(422).json({ error: 'invalid', message: 'not for sale', errors: { months: 'not for sale' } });
        if (a.balance_rials < price) return void res.status(402).json({ error: 'insufficient_balance', message: 'insufficient balance' });
        a.balance_rials -= price;
        const starts = new Date();
        const ends = new Date(starts);
        ends.setUTCMonth(ends.getUTCMonth() + Number(req.body.months));
        const sub = { id: randomBytes(8).toString('hex'), account: a.id, plan: plan.key, label: plan.label, feature: plan.feature, quota_gb: plan.quota_gb, months: Number(req.body.months), price_rials: price, starts_at: starts.toISOString(), ends_at: ends.toISOString(), key: req.body.idempotency_key ?? null };
        api.subscriptions.push(sub);
        res.status(201).json({ subscription: sub, balance_rials: a.balance_rials });
    });
    app.get('/api/v1/accounts/:id/subscriptions', (req, res) => {
        res.json({ subscriptions: api.subscriptions.filter((s) => s.account === req.params.id && new Date(s.ends_at) > new Date()) });
    });
    app.post('/api/v1/accounts', (req, res) => {
        const ref = String(req.body.external_ref);
        const found = [...api.accounts.values()].find((a) => a.external_ref === ref);
        const account = found ?? { id: randomBytes(8).toString('hex'), name: '', external_ref: ref, owner: null, balance_rials: 0, active: true };
        Object.assign(account, { name: req.body.name, owner: req.body.owner ?? null });
        api.accounts.set(account.id, account);
        res.status(found ? 200 : 201).json({ account: publicAccount(account) });
    });
    app.get('/api/v1/accounts/:id', (req, res) => {
        const a = api.accounts.get(req.params.id);
        if (!a) return void res.status(404).json({ error: 'not_found', message: 'no such account' });
        res.json({ account: publicAccount(a) });
    });
    app.get('/api/v1/channels', (_req, res) => res.json({ sms: { available: true, price_per_part_rials: PART_PRICE }, bale: { available: false, price_rials: null, join_url: null } }));
    app.post('/api/v1/crm/leads', (req, res) => {
        if (req.body.consent !== true) return void res.status(422).json({ errors: { consent: 'رضایت شخص لازم است.' } });
        api.leads.push(req.body);
        res.status(202).json({ accepted: true, created: true });
    });
    app.post('/api/v1/messages', (req, res) => {
        const key = String(req.body.idempotency_key);
        const again = api.messages.get(key);
        const a = api.accounts.get(String(req.body.account));
        if (!a) return void res.status(404).json({ error: 'not_found', message: 'no such account' });
        const reply = (m: { id: string; price_rials: number; to: string }, status: number) =>
            res.status(status).json({ message: { id: m.id, channel: 'sms', to: m.to, status: 'queued', parts: 1, price_rials: m.price_rials, error: null }, balance_rials: a.balance_rials });
        if (again) return void reply(again, 200);
        if (a.balance_rials < PART_PRICE) return void res.status(402).json({ error: 'insufficient_balance', message: 'the wallet does not cover this message' });
        a.balance_rials -= PART_PRICE;
        const m = { id: randomBytes(8).toString('hex'), account: a.id, to: String(req.body.to), text: String(req.body.text), price_rials: PART_PRICE };
        api.messages.set(key, m);
        reply(m, 202);
    });

    // ---- AI (Core's /api/v1/ai, its decisions/0034) ----
    app.get('/api/v1/ai', (req, res) => {
        api.aiStatusAsked.push(String(req.query.use ?? ''));
        res.json({ available: api.aiAvailable });
    });
    app.post('/api/v1/ai/messages', (req, res) => {
        if (!api.aiAvailable) return void res.status(403).json({ error: 'forbidden', message: 'this product may not use AI' });
        api.aiAsked.push(req.body);
        res.json({ text: api.aiReply, stop_reason: 'end_turn', model: 'fake-model' });
    });

    return {
        /** Core's base address, for config.core.url. */
        url,
        api,
        /** Add a person to the fake Core; returns them. */
        addPerson(p: { sub?: string; name?: string; mobiles: string[]; password?: string | null; active?: boolean; links?: string[]; team?: boolean }): FakePerson {
            const person: FakePerson = { sub: p.sub ?? randomUUID(), name: p.name ?? 'شخص', mobiles: p.mobiles, password: p.password ?? null, active: p.active ?? true, links: new Set(p.links ?? []), team: p.team ?? false };
            api.people.set(person.sub, person);
            return person;
        },
        close: () => new Promise<void>((r) => server.close(() => r())),
    };
}
