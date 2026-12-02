/**
 * The one fake lab, in a module of its own so the feature files can import it without importing
 * fake/index.ts back. That cycle, broken by top-level `await import()`, deadlocked the bundled
 * server at start-up (release 0.4.0 never started: "unsettled top-level await").
 */
import { FakeLab } from './registry.js';

/** The fake lab every feature file under fake/ registers its handlers on. */
export const fakeLab = new FakeLab();
