/**
 * A card reader driver for trying the bridge without a reader (decisions/0116). By default it
 * answers every amount as failed with «اتصال برقرار است», so a connection test never puts money on
 * the books that was not taken (owner's rule: no made-up data). `options.approve: true` answers
 * paid instead; that is for automated tests and must never be set in a working clinic.
 */
export function createDriver(options = {}) {
    let n = 0;
    return {
        async charge() {
            n++;
            if (!options.approve) return { status: 'failed', failure: 'آزمایشی: اتصال پل و کارت‌خوان برقرار است؛ پولی گرفته نشد' };
            return { status: 'paid', reference: `9${String(Date.now()).slice(-8)}${n}`, terminal: options.terminal ?? '99999999', card_last4: '0000' };
        },
    };
}
