/**
 * The practice's branches of dentistry on the client (decisions/0280): screens that belong to one branch, like
 * orthodontic retention or the wire sequence, ask here. The server guards the same routes; this only hides.
 */
import { usePage } from '@inertiajs/react';
import type { SharedProps } from '@/types';

/** Whether the signed-in person's practice works in this branch (e.g. `ortho`). */
export function useBranch(branch: string): boolean {
    return (usePage<SharedProps>().props.branches ?? []).includes(branch);
}
