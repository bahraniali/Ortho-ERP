/**
 * Packages: capacity for N active app patients for 12 months, priced by tiers (toman per patient),
 * like the lab's custom packages. `buy` answers with a payment URL that comes straight back to the
 * clinic's callback as paid, so the fake flow completes without a gateway.
 */
import { LabError } from '../client.js';
import { fakeLab } from './instance.js';

/** What the fake lab offers: the quantity limits, the presets and the price tiers. */
export const FAKE_OFFER = {
    min_quantity: 5,
    max_quantity: 500,
    presets: [10, 30, 100],
    months: [12],
    tiers: [
        { up_to: 10, unit_price: 120_000 },
        { up_to: 30, unit_price: 100_000 },
        { up_to: 100, unit_price: 80_000 },
        { up_to: null, unit_price: 60_000 },
    ],
    currency: 'IRT',
};

export interface FakePackage {
    id: number;
    quantity: number;
    used: number;
    starts_on: string;
    expires_on: string;
}

interface Doctor {
    packages: FakePackage[];
    used: number;
    free_aligner: number;
}

const doctors = () => fakeLab.state('packages', () => new Map<string, Doctor>());
const doctorOf = (clinicId: number, mobile: string) => {
    const k = `${clinicId}:${mobile}`;
    let d = doctors().get(k);
    if (!d) doctors().set(k, (d = { packages: [], used: 0, free_aligner: 0 }));
    return d;
};
let nextInvoice = 1;
fakeLab.onReset(() => void (nextInvoice = 1));

export function tierPrice(quantity: number): number {
    const tier = FAKE_OFFER.tiers.find((t) => t.up_to === null || quantity <= t.up_to) ?? FAKE_OFFER.tiers[FAKE_OFFER.tiers.length - 1];
    return tier.unit_price * quantity;
}

const capacity = (d: Doctor) => ({ total: d.packages.reduce((s, p) => s + p.quantity, 0), used: d.used, free_aligner: d.free_aligner });

fakeLab.on('GET', '/packages/offer', () => FAKE_OFFER);

fakeLab.on('GET', '/packages/mine', ({ actor }) => {
    const d = doctorOf(actor.clinic.id, actor.doctor.mobile);
    return { active: d.packages.map((p) => ({ ...p, used: Math.min(d.used, p.quantity) })), capacity: capacity(d) };
});

fakeLab.on('POST', '/packages/buy', ({ actor, body }) => {
    if (actor.role === 'secretary') throw new LabError(403, 'forbidden');
    const b = (body ?? {}) as { quantity?: unknown; months?: unknown; callback_url?: unknown };
    const quantity = Number(b.quantity);
    const months = Number(b.months);
    const fields: Record<string, string> = {};
    if (!Number.isInteger(quantity) || quantity < FAKE_OFFER.min_quantity || quantity > FAKE_OFFER.max_quantity) fields.quantity = `تعداد باید بین ${FAKE_OFFER.min_quantity} و ${FAKE_OFFER.max_quantity} باشد.`;
    if (!FAKE_OFFER.months.includes(months)) fields.months = 'مدت بسته معتبر نیست.';
    if (typeof b.callback_url !== 'string' || !/^https?:\/\//.test(b.callback_url)) fields.callback_url = 'نشانی بازگشت معتبر نیست.';
    if (Object.keys(fields).length) throw new LabError(422, 'validation', fields);
    const d = doctorOf(actor.clinic.id, actor.doctor.mobile);
    const invoice_id = nextInvoice++;
    const starts = new Date();
    const expires = new Date(starts);
    expires.setMonth(expires.getMonth() + months);
    d.packages.push({ id: invoice_id, quantity, used: 0, starts_on: starts.toISOString().slice(0, 10), expires_on: expires.toISOString().slice(0, 10) });
    const sep = (b.callback_url as string).includes('?') ? '&' : '?';
    return { invoice_id, amount: tierPrice(quantity), payment_url: `${b.callback_url}${sep}invoice=${invoice_id}&status=paid` };
});
