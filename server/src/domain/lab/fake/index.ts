/**
 * The fake ORTHO Lab used by tests and `LAB_DRIVER=fake`: the instance plus every feature file,
 * imported for their side effect of registering routes on it. Add a feature by adding an import line.
 * Never import this module from a feature file (import `./instance.js`): a cycle back here breaks
 * the bundled server's start-up.
 */
import { fakeLab } from './instance.js';
import { registerPatients } from './patients.js';
import './settings.js';
import './packages.js';
import './cases.js';
import './inbox.js';
import './incidents.js';
import './photos.js';
import './labWork.js';
import './desk.js';

// Last, so `/patients/settings` (above) wins over its `/patients/:account` pattern.
registerPatients(fakeLab);

export { fakeLab };
