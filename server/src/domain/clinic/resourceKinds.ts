/**
 * Resource kinds: what a clinic's units, rooms and devices may be.
 * Never: rename a key; resources store it.
 */
/** The kinds of resource a clinic sets up (units, rooms, devices), with their Persian names. */
export const RESOURCE_KINDS = { chair: 'یونیت', room: 'اتاق', scanner: 'اسکنر', xray: 'رادیولوژی' } as const;
