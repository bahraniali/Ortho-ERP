/**
 * Locators for the clinic's design primitives (client/src/Components/ui.tsx) by what a person reads on screen.
 * The flows use these instead of CSS classes, so a restyled screen keeps its tests.
 * Never: click anything here; these only find.
 */
import type { Locator, Page } from 'playwright/test';

type Scope = Page | Locator;

/**
 * The control of a `Field` by its label («نام», «دندان‌ها»…). A required field's label ends in « *», which the
 * match ignores. `Field` draws its label beside the control rather than wrapping it, so getByLabel cannot see it.
 */
export function field(scope: Scope, label: string): Locator {
    const exact = new RegExp(`^\\s*${escape(label)}(\\s*\\*)?\\s*$`);
    return scope.locator('label').filter({ hasText: exact }).locator('xpath=../..').locator('input, select, textarea').first();
}

/** The dialog on top (a dialog can open another). */
export const dialog = (page: Page): Locator => page.getByRole('dialog').last();

/** A button by its exact words, among those a person can see (the phone and desktop layouts both exist in the page). */
export const button = (scope: Scope, name: string | RegExp): Locator =>
    scope.getByRole('button', { name, exact: typeof name === 'string' }).filter({ visible: true }).first();

/** A choice card (`ChoiceCards`, single choice) whose title starts with these words. */
export const choice = (scope: Scope, title: string): Locator => scope.getByRole('radio', { name: new RegExp(`^${escape(title)}`) }).first();

/** A choice card in a multiple-choice group. */
export const tick = (scope: Scope, title: string): Locator => scope.getByRole('checkbox', { name: new RegExp(`^${escape(title)}`) }).first();

/** A tab of a page (the patient file's «درمان‌ها», «مدارک»…). */
export const tab = (page: Page, name: string): Locator => page.getByRole('tab', { name: new RegExp(`^${escape(name)}`) }).first();

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
