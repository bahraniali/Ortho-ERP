import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { saveItem } from '../src/domain/inventory/items.js';
import { rulesUse, treatmentUsageRules } from '../src/domain/inventory/treatmentRules.js';
import { clinicRules, saveRule } from '../src/domain/inventory/usage.js';
import { World } from './world.js';

/** The usage rules a treatment's page shows and edits (decisions/0241): kits of its types, rules of its actions. */
describe('treatment usage rules', () => {
    let w: World;
    let fixed: number;
    let aligner: number;
    let retractor: number;
    let bracket: number;
    let kitOnOwned: number;
    let kitOnGeneral: number;
    let kitElsewhere: number;
    let bondRule: number;
    let fillingRule: number;

    beforeAll(async () => {
        w = await World.build();
        const fin = await w.user(w.finance);
        fixed = await w.serviceId('ortho_fixed');
        aligner = await w.serviceId('ortho_aligner');
        retractor = await saveItem(fin, null, { name: 'رتراکتور گونه', category: 'other', usage_unit: 'عدد', purchase_unit: 'جعبه', per_purchase: 10 });
        bracket = await saveItem(fin, null, { name: 'براکت متال', category: 'other', usage_unit: 'عدد', purchase_unit: 'جعبه', per_purchase: 10 });
        // «adjustment» is listed by the fixed treatment alone, so the starter gave it to that treatment (decisions/0209);
        // «emergency» is listed by both and stays general; «aligner_checkup» belongs to the aligner.
        kitOnOwned = await saveRule(fin, null, { source: 'kit', appointment_type_id: await w.typeId('adjustment'), item_id: retractor, qty: 1 });
        kitOnGeneral = await saveRule(fin, null, { source: 'kit', appointment_type_id: await w.typeId('emergency'), item_id: retractor, qty: 2 });
        kitElsewhere = await saveRule(fin, null, { source: 'kit', appointment_type_id: await w.typeId('aligner_checkup'), item_id: retractor, qty: 1 });
        // Every orthodontic treatment owns «bond» since decisions/0288; none owns «filling», a restorative action.
        bondRule = await saveRule(fin, null, { source: 'action', action_code: 'bond', conditions: [{ field: 'bracket', value: 'metal' }], item_id: bracket, qty: 1, qty_mode: 'per_tooth' });
        fillingRule = await saveRule(fin, null, { source: 'action', action_code: 'filling', item_id: bracket, qty: 1 });
    });

    it('lists the kits of the treatment\'s own and listed types, not those of another treatment\'s type', async () => {
        const owned = (await db().selectFrom('appointment_types').select('service_id').where('code', '=', 'adjustment').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).service_id;
        expect(owned).toBe(fixed);
        const rules = await treatmentUsageRules(w.clinicId, fixed);
        const adjustment = rules.kits.find((k) => k.type.code === 'adjustment')!;
        expect(adjustment.type.owned).toBe(true);
        expect(adjustment.rules.map((r) => r.id)).toEqual([kitOnOwned]);
        const emergency = rules.kits.find((k) => k.type.code === 'emergency')!;
        expect(emergency.type.owned).toBe(false);
        expect(emergency.rules.map((r) => r.id)).toEqual([kitOnGeneral]);
        const all = rules.kits.flatMap((k) => k.rules.map((r) => r.id));
        expect(all).not.toContain(kitElsewhere);
        // Owned types come first, so the page shows the treatment's own visits before the shared ones.
        expect(rules.kits[0].type.owned).toBe(true);
        expect(rules.kits.at(-1)!.type.owned).toBe(false);
    });

    it('lists the action rules of the actions it owns (decisions/0288), with the fields a condition may use', async () => {
        const rules = await treatmentUsageRules(w.clinicId, fixed);
        const bond = rules.actions.find((a) => a.code === 'bond')!;
        expect(bond.label).toBe('باند براکت');
        expect(bond.rules.map((r) => r.id)).toEqual([bondRule]);
        expect(bond.fields.map((f) => f.key)).toContain('bracket');
        expect(rules.actions.map((a) => a.code)).not.toContain('filling');
        expect(rules.actions.flatMap((a) => a.rules.map((r) => r.id))).not.toContain(fillingRule);
    });

    it('reads a treatment\'s own action list when a definition carries one', async () => {
        const v = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', aligner).where('status', '=', 'published').executeTakeFirstOrThrow();
        const d = readJson<Record<string, unknown>>(v.definition, {});
        await db().updateTable('service_versions').set({ definition: toJson({ ...d, actions: ['filling'] }) }).where('id', '=', v.id).execute();
        const rules = await treatmentUsageRules(w.clinicId, aligner);
        expect(rules.actions.find((a) => a.code === 'filling')?.rules.map((r) => r.id)).toEqual([fillingRule]);
        await db().updateTable('service_versions').set({ definition: toJson(d) }).where('id', '=', v.id).execute();
    });

    it('says which treatments each rule is used in, a general type\'s kit by every treatment that books it', async () => {
        const use = await rulesUse(w.clinicId);
        expect(use[kitOnOwned].map((s) => s.id)).toEqual([fixed]);
        expect(use[kitElsewhere].map((s) => s.id)).toEqual([aligner]);
        expect(use[kitOnGeneral].map((s) => s.id).sort()).toEqual([fixed, aligner].sort());
        // Each treatment that owns «bond» (decisions/0288): the starter's orthodontic ones.
        expect(use[bondRule].map((s) => s.id)).toEqual(expect.arrayContaining([fixed, aligner]));
        expect(use[fillingRule]).toEqual([]);
    });

    it('hands the treatment page its rules and «کم شدن خودکار از انبار» its «استفاده در»', async () => {
        const http = await w.as(w.owner);
        const page = await http.page(`/services/${fixed}`).expect(200);
        expect(page.body.props.usage_rules.kits.some((k: { type: { code: string } }) => k.type.code === 'adjustment')).toBe(true);
        expect(page.body.props.can_edit_usage).toBe(true);
        expect(page.body.props.stock_items.map((i: { id: number }) => i.id)).toContain(retractor);
        const rulesPage = await http.page('/inventory/rules').expect(200);
        expect(rulesPage.body.props.used_in[String(kitOnOwned)].map((s: { id: number }) => s.id)).toEqual([fixed]);
    });

    it('deletes a rule from the page and audits it; another clinic\'s rule is not found', async () => {
        const http = await w.as(w.owner);
        expect((await http.delete(`/inventory/rules/${fillingRule}`)).status).toBeLessThan(400);
        expect((await clinicRules(w.clinicId)).map((r) => r.id)).not.toContain(fillingRule);
        const log = await db().selectFrom('audit_logs').select('data').where('action', '=', 'usage_rule.deleted').execute();
        expect(log).toHaveLength(1);
        expect(readJson<{ rule_id: number }>(log[0].data, { rule_id: 0 }).rule_id).toBe(fillingRule);
        const other = await w.as(w.otherOwner);
        expect((await other.delete(`/inventory/rules/${bondRule}`)).status).toBe(404);
        expect((await clinicRules(w.clinicId)).map((r) => r.id)).toContain(bondRule);
    });
});
