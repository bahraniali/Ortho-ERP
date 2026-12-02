/**
 * «بیمه در صف قیمت» on the client (decisions/0223): the rule when the clinic's price is above an insurer's
 * tariff, with the labels the server uses (domain/payments/levelTariffs.ts `OVER_TARIFF`).
 */
export type OverTariff = 'consent' | 'without' | 'patient_choice';

export const OVER_TARIFF: Record<OverTariff, string> = {
    consent: 'انجام درمان با دریافت رضایت‌نامه',
    without: 'ارائهٔ خدمت بدون بیمه',
    patient_choice: 'به انتخاب بیمار',
};

export const OVER_TARIFF_OPTIONS = (Object.keys(OVER_TARIFF) as OverTariff[]).map((value) => ({ value, label: OVER_TARIFF[value] }));
