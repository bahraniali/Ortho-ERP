import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { forgetAiStatus } from '../src/domain/automation/plainWords.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/**
 * «با زبان خودتان بنویسید» (decisions/0192, 0193): a sentence becomes a draft through Ortho Core's AI,
 * checked by the runner's own schema; nothing is saved and no identifier is sent. Core is a fake on port 0.
 */
describe('rule drafts from plain words', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };

    const answer = (a: object) => {
        core.api.aiReply = JSON.stringify(a);
    };
    const opgRule = {
        trigger: { kind: 'document_added', document: 'opg' },
        wait_days: 0,
        actions: [{ type: 'create_task', title: 'تماس برای نوبت مشاوره', role: 'reception', due_days: 1 }],
    };

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        forgetAiStatus();
    });

    afterAll(async () => {
        Object.assign(settings, saved);
        forgetAiStatus();
        await core.close();
    });

    it('returns a draft that validates, sends only the sentence and the clinic words, and saves nothing', async () => {
        answer({ understood: true, name: 'تماس بعد از OPG', definition_json: JSON.stringify(opgRule), question: '' });
        const owner = await w.as(w.owner);
        const r = await owner.post('/automation/draft', { text: 'وقتی OPG بیمار رسید منشی فردا برای مشاوره تماس بگیرد' });
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({ name: 'تماس بعد از OPG', definition: { trigger: { kind: 'document_added', document: 'opg' }, actions: [{ role: 'reception' }] } });
        const sent = core.api.aiAsked.at(-1)!;
        expect(sent.use).toBe('rule_draft');
        expect(core.api.aiStatusAsked).toContain('rule_draft');
        expect(sent.messages).toEqual([{ role: 'user', content: 'وقتی OPG بیمار رسید منشی فردا برای مشاوره تماس بگیرد' }]);
        expect(sent.system).toContain('reception');
        expect(sent.json_schema).toMatchObject({ type: 'object', required: ['understood', 'name', 'definition_json', 'question'] });
        expect((await owner.page('/automation')).body.props.ai).toBe(true);
        expect(await db().selectFrom('automation_rules').select('id').where('clinic_id', '=', w.clinicId).execute()).toHaveLength(0);
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'automation.drafted').execute()).toHaveLength(1);
    });

    it('refuses an identifier before sending, and a draft that could not run', async () => {
        const owner = await w.as(w.owner);
        const before = core.api.aiAsked.length;
        const withMobile = await owner.post('/automation/draft', { text: 'برای ۰۹۱۲۳۴۵۶۷۸۹ هر هفته تماس بگیرید' });
        expect(withMobile.status).toBe(422);
        expect(core.api.aiAsked).toHaveLength(before);

        answer({ understood: true, name: 'بد', definition_json: JSON.stringify({ trigger: { kind: 'nope' }, actions: [] }), question: '' });
        expect((await owner.post('/automation/draft', { text: 'یک قانون نامفهوم برای امتحان کردن' })).body.errors.text).toContain('قابل انجام');

        answer({ understood: false, name: '', definition_json: '', question: 'منظور از «مدرک» کدام مدرک است؟' });
        expect((await owner.post('/automation/draft', { text: 'وقتی مدرک آمد خبر بده لطفاً' })).body.errors.text).toBe('منظور از «مدرک» کدام مدرک است؟');
    });

    it('is closed to staff without processes.manage, and hides the box when Core has no AI for the clinic', async () => {
        expect((await (await w.as(w.reception)).post('/automation/draft', { text: 'وقتی OPG رسید تماس بگیرید' })).status).toBe(403);
        core.api.aiAvailable = false;
        const refused = await (await w.as(w.owner)).post('/automation/draft', { text: 'وقتی OPG رسید تماس بگیرید' });
        expect(refused.status).toBe(422);
        expect(refused.body.errors.text).toContain('اتصال');
        const page = await (await w.as(w.owner)).page('/automation');
        expect(page.body.props.ai).toBe(false);
        const off = await (await w.as(w.owner)).post('/automation/draft', { text: 'وقتی OPG رسید تماس بگیرید' });
        expect(off.body.errors.text).toContain('روشن نشده');
        core.api.aiAvailable = true;
        forgetAiStatus();
    });
});
