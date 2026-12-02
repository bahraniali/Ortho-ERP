import { beforeAll, describe, expect, it } from 'vitest';
import { saveItem } from '../src/domain/inventory/items.js';
import { saveRule } from '../src/domain/inventory/usage.js';
import { treatmentPath } from '../src/domain/services/treatmentPath.js';
import { World } from './world.js';

/**
 * «مسیر درمان» (decisions/0241): the process's stages with type, duration, role and kit. The patient's advice
 * moved from the stages to the visits (decisions/0289, test/treatmentAdvice.test.ts).
 */
describe('treatment path', () => {
    let w: World;
    let consultation: number;

    beforeAll(async () => {
        w = await World.build();
        consultation = await w.serviceId('consultation');
        const fin = await w.user(w.finance);
        const mirror = await saveItem(fin, null, { name: 'آینه یک‌بارمصرف', category: 'other', usage_unit: 'عدد', purchase_unit: 'جعبه', per_purchase: 50 });
        await saveRule(fin, null, { source: 'kit', appointment_type_id: await w.typeId('consult'), item_id: mirror, qty: 2 });
    });

    it('shows each stage with its type, duration, role and kit', async () => {
        const path = await treatmentPath(w.clinicId, consultation);
        expect(path.process).toMatchObject({ name: 'مشاوره و تشکیل پرونده', version: 1 });
        const visit = path.stages.find((s) => s.key === 'consult_visit')!;
        expect(visit).toMatchObject({ kind: 'appointment', role: 'clinician', role_label: 'پزشک', appointment_type: { code: 'consult', name: 'مشاوره', duration_min: 30 } });
        expect(visit.kit).toEqual([{ item: 'آینه یک‌بارمصرف (عدد)', qty: 2, qty_mode: 'fixed' }]);
        expect(path.stages.find((s) => s.key === 'file_and_advance')).toMatchObject({ kind: 'task', appointment_type: null, kit: [] });
    });

    it('rejects another clinic\'s treatment', async () => {
        await expect(treatmentPath(w.otherClinicId, consultation)).rejects.toMatchObject({ status: 404 });
        const page = await (await w.as(w.owner)).page(`/services/${consultation}`);
        expect(page.body.props.path.stages.find((s: { key: string }) => s.key === 'consult_visit').appointment_type.code).toBe('consult');
    });
});
