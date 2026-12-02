// Runs before each test file imports anything: point the app at this worker's test database (testEnv.ts).
import { applyTestEnv } from './testEnv.js';

applyTestEnv();
