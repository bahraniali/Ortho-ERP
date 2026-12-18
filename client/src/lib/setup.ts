/** The setup checklist as the server sends it (server/src/domain/clinic/onboarding.ts). */
/** One step of the setup checklist. */
export interface SetupStep {
    key: string;
    group: 'connect' | 'features' | 'lab' | 'network';
    title: string;
    why: string;
    route: string | null;
    markable: boolean;
    available: boolean;
    /** Built, but its module is off here: «خاموش», not «به‌زودی». */
    moduleOff: boolean;
    done: boolean;
    marked: boolean;
}

export interface SetupState {
    steps: SetupStep[];
    done: number;
    total: number;
    hidden: boolean;
    /** A lab doctor's free clinic: the welcome shown above the checklist (decisions/0035). */
    welcome: string | null;
}
