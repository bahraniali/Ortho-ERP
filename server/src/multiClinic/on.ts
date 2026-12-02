/**
 * Whether this server hosts many clinics (decisions/0372): the multi-clinic package is in the build and this is not a
 * desktop clinic server, which always keeps one clinic (owner's decision 2026-11-30, plugins/phases-2026-11-30.md).
 * Never: read anything but the build and the edition, so the answer is fixed for the life of the process.
 */
import { config } from '../config.js';
import { multiClinic } from './index.js';

/** True when «ساخت مطب», `create-clinic` and the cloud handover are offered here. */
export function multiClinicOn(): boolean {
    return multiClinic.available && config.edition !== 'desktop';
}
