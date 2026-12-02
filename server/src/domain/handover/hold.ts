/**
 * What a clinic on hold or moved means for the multi-clinic cloud (decisions/0367, contract §11.3): its rows are
 * being copied to, or now live on, its own clinic server, so nothing of it may change here any more.
 * Responsible for: the Persian words staff see and the one question every write path asks.
 * Never: refuse anything on a server that is not the cloud (a clinic server or a mirror has no hosting rows).
 */
import { clinicHosting, clinicMode } from '../edition/edition.js';

/** Shown to a held clinic's staff when a change is refused (contract §11.3). */
export const HOLD_MESSAGE = 'انتقال مطب به سرور مطب در جریان است؛ تا پایان آن تغییری ثبت نمی‌شود';
/** Shown once the clinic lives on its clinic server. */
export const MOVED_MESSAGE = 'این مطب به سرور مطب منتقل شده است؛ این نسخه فقط خواندنی است';

/** The refusal message when `clinicId` may not be changed on this server (on hold or moved), else null. */
export async function frozenMessage(clinicId: number | null | undefined): Promise<string | null> {
    if (!clinicId || clinicMode() !== 'cloud') return null;
    const { state } = await clinicHosting(clinicId);
    return state === 'hold' ? HOLD_MESSAGE : state === 'moved' ? MOVED_MESSAGE : null;
}
