/**
 * Scenario 5 (decisions/0301): the owner makes a single-session treatment on a phone with its name alone, prices
 * it, waits for the draft to save itself and publishes it from the bar; no tab of its page asks for anything in
 * English (a code, a key, an option's code).
 */
import { expect } from 'playwright/test';
import { createTreatmentByName, englishInputsOnEveryTab, publishFromBar, setBasePrice } from '../flows/treatmentSettings';
import { test } from '../support/fixtures';

test('۵ درمان تازه فقط با نام، قیمت و انتشار', async ({ doctor }) => {
    const name = `بی‌حسی آزمون ${Date.now() % 100_000}`;
    await createTreatmentByName(doctor, name);
    await setBasePrice(doctor, '5000000');
    await publishFromBar(doctor);
    expect(await englishInputsOnEveryTab(doctor)).toEqual([]);
});
