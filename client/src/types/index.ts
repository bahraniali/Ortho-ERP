/**
 * The props every page shares (the signed-in person, the clinic, flash messages, modules, the plugins' menus) and
 * the small shapes several pages use.
 */
/** A plugin's side-menu item; `group` is one of AppLayout's groups, or null for the daily screens at the top. */
export interface PluginNavEntry { label: string; route: string; match: string | string[]; icon: string; group: 'follow' | 'money' | 'links' | null }
/** A plugin's settings screen, listed under «افزونه‌ها». */
export interface PluginSettingsEntry { label: string; hint: string; route: string; match: string | string[]; icon: string; keywords: string[] }
/** What the plugins add to this page's menus (server/src/plugins/menus.ts). */
export interface PluginMenus { nav: PluginNavEntry[]; settings: PluginSettingsEntry[] }

export interface SharedProps {
    [key: string]: unknown;
    appName: string;
    auth: {
        user: { id: number; name: string; mobile: string; isPlatformAdmin: boolean };
        clinic: { id: number; name: string; role: string; staffId: number; isClinician: boolean; isProvider: boolean } | null;
        memberships: Array<{ id: number; name: string; role: string }>;
        permissions: string[];
    } | null;
    portal: { mobile: string; clinic: { id: number; name: string } } | null;
    sms: boolean;
    /** Staff sign in through Ortho Core (CORE_SIGN_IN): «ساخت مطب» with an invite code is open to guests. */
    coreSignIn: boolean;
    /** The ORTHO Lab driver is on (http or fake); off hides the app and lab modules everywhere. */
    lab: boolean;
    /** The clinic's modules (server/src/domain/app/modules.ts): from Ortho Core, or the clinic's own switches. */
    modules: { app: boolean; lab: boolean; clinic: boolean; ortho_ir: boolean; space: boolean };
    /** The clinic pays through its wallet in Ortho Core; the lab's patient-app packages are not used. */
    coreBilling: boolean;
    /** How the clinic types and reads amounts (decisions/0074). */
    moneyUnit: 'toman' | 'rial';
    /** The clinic chose the simple menu: daily screens only (decisions/0126). */
    simpleMenu: boolean;
    /** The practice's branches of dentistry (decisions/0280); orthodontic screens show only with `ortho`. */
    branches: string[];
    /** The clinic's logo images (decisions/0282), by id for route('clinic_images.show', id), and the CSS of its colours (decisions/0284). */
    brand: { logo: number | null; logo_dark: number | null; css: string } | null;
    /** Unread «اعلان‌ها» of the signed-in person (decisions/0101). */
    unreadNotifications: number;
    /** «کارهای من» past their due time, the red badge on the menu and the phone's bar (decisions/0300). */
    overdueTasks: number;
    /** The clinic switched «حضور و غیاب» on and this person is one of its staff (decisions/0336). */
    attendance: boolean;
    /** The plugins' menu items and settings screens this person sees, decided by the server (decisions/0354). */
    plugins: PluginMenus;
    /** The clinic's phone system reports calls and this person sees patients (decisions/0122). */
    callerId: boolean;
    /** «تماس» dials through the clinic's Telefonchy line from this person's extension (decisions/0139). */
    canCall: boolean;
    /** Edition and clinic mode (server/src/domain/edition, decisions/0358). */
    deployment: Deployment;
    flash: { success: string | null; error: string | null; otp_sent: { mobile: string; ttl: number } | null; letter_code: string | null; device_key: string | null; undo: { url: string; data?: Record<string, string> } | null };
    errors: Record<string, string>;
}

/** standalone, primary: the desktop's clinic server; cloud, mirror: the cloud (decisions/0357). */
export type ClinicMode = 'standalone' | 'primary' | 'mirror' | 'cloud';

/** The `deployment` prop every page gets (decisions/0358). */
export interface Deployment {
    edition: 'cloud' | 'desktop';
    mode: ClinicMode;
    /** A cloud mirror of a desktop clinic: changes go through the clinic server. */
    readOnly: boolean;
    /** On a mirror, the age in seconds of the last change it received; else null. */
    lagSeconds: number | null;
    /** The signed-in clinic is being handed over to, or has moved to, a desktop. */
    held: boolean;
}

export interface Page<T> {
    data: T[];
    total: number;
    page: number;
    per_page: number;
}

export interface Window {
    from: string;
    to: string;
}

export const ROLE_LABELS: Record<string, string> = { owner: 'مدیر مطب', clinician: 'پزشک', reception: 'پذیرش', assistant: 'دستیار', finance: 'مالی' };

export interface MedicalAlert { code: string; label: string; severity: 'info' | 'warn' | 'critical'; detail: string | null; hint: string | null }

export interface LabOrderRow {
    id: number;
    patient_id: number;
    code: string | null;
    service: string;
    status: string;
    status_label: string;
    step: string | null;
    missing: string[];
    missing_labels: string[];
    notes: string | null;
    can_submit: boolean;
    created_at: string;
    updated_at: string;
    synced_at: string | null;
    /** When each state was reached (decisions/0352), by state; a state the clinic has no day for is absent. */
    reached?: Record<string, string>;
}

/** A ruler (two points, its length in mm when known) or a note (one point) on a scan (decisions/0119). */
export type ScanAnnotation = { type: 'ruler'; points: number[][]; mm: number | null } | { type: 'note'; points: number[][]; text: string };

export interface DocumentRow {
    id: number;
    kind: string;
    kind_label: string;
    /** Group of the kind and its label (decisions/0064); the portal's own lists leave them out. */
    group?: string;
    group_label?: string;
    phase?: string | null;
    phase_label?: string | null;
    /** The picture of the standard photo series it is (decisions/0066). */
    view?: string | null;
    view_label?: string | null;
    treatment_id?: number | null;
    /** Name of the treatment's service. */
    treatment?: string | null;
    has_original?: boolean;
    /** Automatic correction (decisions/0070): queued | ready | accepted | rejected | none | failed. */
    correction?: string | null;
    /** What the corrected copy changed, in words, while it waits or once accepted. */
    correction_steps?: string[];
    title: string | null;
    taken_on: string | null;
    created_at: string;
    mime: string | null;
    size: number | null;
    source: 'staff' | 'patient' | 'system';
    has_file: boolean;
    is_image: boolean;
    /** Opened in the scan viewer (decisions/0119) instead of the picture viewer or a new tab. */
    viewer?: 'dicom' | 'stl' | null;
    /** The scan's rulers and notes, in the file's own coordinates. */
    annotations?: ScanAnnotation[];
    pending: boolean;
    /** Written by the system from a template (decisions/0072): locked; `replaced` when a newer issue exists. */
    generated?: { template: string; code: string | null; source_id: number | null; replaced: boolean } | null;
    /** A signed lab order's state beside it (decisions/0291): its job, when sent, seen by the lab and back. */
    lab_order?: { job_id: number; sent_at: string | null; seen_at: string | null; back_at: string | null } | null;
}

export interface PaymentRow {
    id: number;
    amount: number;
    method: string;
    method_label: string;
    status: string;
    status_label: string;
    ref_id: string | null;
    tracking_code: string | null;
    card_pan: string | null;
    note: string | null;
    created_at: string;
    paid_at: string | null;
    receipt_document_id: number | null;
}
