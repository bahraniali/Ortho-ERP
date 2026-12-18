import type { ColumnType, Generated } from 'kysely';

/** Kysely types for migrations/*.sql. JSON columns are strings (MariaDB keeps JSON as text); DATE columns are "YYYY-MM-DD". */
type Json = string;
type Stamp = ColumnType<Date, Date | string | undefined, Date | string>;
type NullStamp = ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;

export interface WebSessions {
    session_id: string;
    expires: number;
    data: string | null;
}

export interface Users {
    id: Generated<number>;
    name: string;
    mobile: string;
    password_hash: string | null;
    password_changed_at: NullStamp;
    is_active: Generated<number>;
    is_platform_admin: Generated<number>;
    platform_sub: string | null;
    /** When the person first held a password in Ortho Core as far as the clinic knows (migration 0028). */
    core_linked_at: NullStamp;
    /** Ortho Core's doctor kind, copied at each sign-in through Core (migration 0029). */
    doctor_kind: string | null;
    space_user_id: number | null;
    space_username: string | null;
    space_linked_at: NullStamp;
    last_login_at: NullStamp;
    /** The clinic the person worked in last; sign-in opens it (decisions/0388, migration 0319). */
    last_clinic_id: number | null;
    /** «مطب اصلی»: the clinic that receives this doctor's office enquiries from Ortho.ir (decisions/0393). */
    ortho_ir_main_clinic_id: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

/** One-time break-glass sign-in links (migration 0028): only the token's SHA-256 is kept. */
export interface LoginLinks {
    id: Generated<number>;
    user_id: number;
    token_hash: string;
    expires_at: Date;
    used_at: NullStamp;
    created_at: Stamp;
}

export interface OtpCodes {
    id: Generated<number>;
    mobile: string;
    /** What the code may be used for (domain/identity/otp.ts `OtpPurpose`); `legacy` rows never verify (decisions/0390). */
    purpose: Generated<string>;
    /** What the code is bound to within its purpose, e.g. `patient:12`; null for a sign-in code. */
    subject: string | null;
    code_hash: string;
    attempts: Generated<number>;
    expires_at: Date;
    consumed_at: NullStamp;
    ip: string | null;
    created_at: Stamp;
}

/** A clinic's logo or a doctor's stamp image (decisions/0282): never changed or deleted, so issued pages keep theirs. */
export interface ClinicImages {
    id: Generated<number>;
    clinic_id: number;
    purpose: string;
    staff_id: number | null;
    mime: string;
    bytes: Buffer;
    created_by: number | null;
    created_at: Stamp;
}

/** The clinic's current logo, stamps and print layout (decisions/0282). */
export interface ClinicAppearance {
    clinic_id: number;
    print_layout: string | null;
    logo_id: number | null;
    logo_dark_id: number | null;
    stamps: string | null;
    theme: string | null;
    updated_by: number | null;
    updated_at: Stamp;
}

/** «پزشکان همکار» (decisions/0283): the doctors a clinic writes letters to; archived, never deleted. */
export interface ColleagueDoctors {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    specialty: string | null;
    city: string | null;
    mobile: string | null;
    address: string | null;
    note: string | null;
    ortho_id: string | null;
    last_letter_at: NullStamp;
    archived_at: NullStamp;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

export interface Clinics {
    id: Generated<number>;
    name: string;
    phone: string | null;
    city: string | null;
    address: string | null;
    is_active: Generated<number>;
    zarinpal_merchant: string | null;
    card_number: string | null;
    card_holder: string | null;
    /** How the clinic types and reads amounts (decisions/0074); stored amounts are rials either way. */
    money_unit: Generated<string>;
    /** `full` or `simple` menu (migration 0094, decisions/0126). */
    menu_mode: Generated<string>;
    /** JSON: the account codes the accounting export writes (decisions/0079). */
    accounting_codes: string | null;
    /** The clinic's billing account in Ortho Core (messages and wallet); null until connected. */
    core_account_id: string | null;
    /** The owner hid the setup card on the dashboard (decisions/0012). */
    setup_hidden_at: NullStamp;
    /** The terms of use accepted when the clinic was created from the web (decisions/0015). */
    terms_version: string | null;
    terms_accepted_at: NullStamp;
    terms_accepted_by: number | null;
    /** JSON {app: boolean, lab: boolean}: the ORTHO Lab modules this clinic turned on. */
    modules: string | null;
    /** 1: made by web sign-up; the full clinic needs the «مطب کامل» module (decisions/0017). */
    app_first: Generated<number>;
    /** Set: the lab module is on at no charge whatever Core says (a lab doctor's clinic, decisions/0035). */
    lab_free_at: NullStamp;
    /** Why the lab module is free (`lab_doctor`). */
    lab_free_reason: string | null;
    /** 1: new patients get app access by default (decisions/0019). */
    app_default_access: Generated<number>;
    /** Ortho.ir's webhooks (decisions/0026): the address token, the sealed secret, whose time a booking takes. */
    ortho_ir_hook_token: string | null;
    ortho_ir_webhook_secret: string | null;
    ortho_ir_clinician_id: number | null;
    /** The busy times last sent to Ortho.ir (decisions/0350): a SHA-256 of the intervals, and when (migration 0305). */
    ortho_ir_busy_hash: string | null;
    ortho_ir_busy_at: NullStamp;
    /** The `ortho_ir` module free for an Ortho.ir doctor's clinic (decisions/0384). */
    ortho_ir_free_at: NullStamp;
    /** The Ortho.ir doctor this free clinic was made for; unique (decisions/0384). */
    ortho_ir_doctor_id: string | null;
    /** «لبخند ارتو» (decisions/0037, migration 0034): listed in Smile's lead form, accepted treatments, the widget. */
    smile_listed: Generated<number>;
    smile_treatments: string | null;
    smile_widget_key_hash: string | null;
    smile_widget_origins: string | null;
    /** JSON list of the practice's branches of dentistry (decisions/0280, migration 0220); null reads as general + ortho. */
    branches: string | null;
    created_at: Stamp;
    updated_at: Stamp;
}

/** A visit booked on another app (Ortho.ir), kept in step with its webhooks (decisions/0026). */
export interface ExternalVisits {
    id: Generated<number>;
    clinic_id: number;
    source: string;
    external_id: string;
    /** Ortho.ir's lead code the visit belongs to, when the webhook sends it (migration 0029). */
    lead_code: string | null;
    name: string;
    phone: string | null;
    starts_at: Date | null;
    ends_at: Date | null;
    status: string;
    lead_id: number | null;
    /** The schedule block of a visit taken before decisions/0309; released on the visit's next delivery. */
    block_id: number | null;
    /** The clinic appointment the visit was booked as (migration 0277, decisions/0309). */
    appointment_id: Generated<number | null>;
    /** The `ortho_ir` payment that credits the deposit paid on Ortho.ir (migration 0277). */
    deposit_payment_id: Generated<number | null>;
    /** Why the last delivery could not be booked (migration 0277). */
    conflict: Generated<string | null>;
    created_at: Stamp;
    updated_at: Stamp;
}

/** A patient who had app access at some point in a month (decisions/0019). */
export interface AppUsage {
    clinic_id: number;
    /** 'YYYY-MM', Tehran calendar. */
    period: string;
    patient_id: number;
    /** An ORTHO Lab aligner patient: free. */
    lab_case: Generated<number>;
    created_at: Stamp;
}

/** One month's report to Ortho Core per clinic. */
export interface AppUsageBills {
    clinic_id: number;
    period: string;
    quantity: number;
    amount_rials: number | null;
    /** charged | unpaid | free */
    status: string;
    attempts: Generated<number>;
    next_attempt_at: NullStamp;
    updated_at: Stamp;
}

/** A clinic's ready instruction text for one app treatment type ('general' = every treatment). */
export interface InstructionTemplates {
    id: Generated<number>;
    clinic_id: number;
    treatment_type: string;
    title: string;
    body: string;
    position: Generated<number>;
    created_at: Stamp;
    updated_at: Stamp;
    /** When the start-up copy moved it into the treatments (migration 0227, decisions/0289); no longer edited. */
    moved_at: Generated<Date | null>;
}

/** A patient instruction template attached to a stage of a treatment's process (migration 0193, decisions/0241). */
export interface StageInstructions {
    id: Generated<number>;
    clinic_id: number;
    service_id: number;
    /** The stage's key in the process graph; the attachment follows the key across process versions. */
    stage_key: string;
    template_id: number;
    sort: Generated<number>;
    created_at: Stamp;
    /** When the start-up copy made it a visit's advice (migration 0227, decisions/0289). */
    moved_at: Generated<Date | null>;
}

/** An advice text of a treatment with its «در اپ» and «پیامک» switches (migration 0227, decisions/0289). */
export interface TreatmentAdvice {
    id: Generated<number>;
    clinic_id: number;
    service_id: number;
    title: string;
    body: string;
    in_app: Generated<number>;
    sms: Generated<number>;
    position: Generated<number>;
    /** The old «الگوی دستور» it was copied from, so the start-up copy runs once per treatment. */
    from_template_id: Generated<number | null>;
    created_at: Stamp;
    updated_at: Stamp;
}

/** A visit's default advice: the treatment's advice proposed when a session of that visit ends (decisions/0289). */
export interface VisitAdvice {
    id: Generated<number>;
    clinic_id: number;
    service_id: number;
    /** The visit's appointment type code. */
    visit_code: string;
    advice_id: number;
    sort: Generated<number>;
}

/** The advice a session sent (or the doctor's edited list before signing), kept as sent (decisions/0289). */
export interface SessionAdvice {
    id: Generated<number>;
    clinic_id: number;
    session_id: number;
    patient_id: number;
    advice_id: number | null;
    title: string;
    body: string;
    in_app: Generated<number>;
    sms: Generated<number>;
    position: Generated<number>;
    /** sent, failed, full or null (not for the app). */
    app_result: Generated<string | null>;
    /** queued, no_wallet, no_mobile or null (no SMS). */
    sms_result: Generated<string | null>;
    notice_id: Generated<number | null>;
    sent_at: NullStamp;
    created_by: number | null;
    created_at: Stamp;
}

/** An enquiry from someone who is not a patient yet (decisions/0023). */
export interface Leads {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    mobile: string | null;
    source: Generated<string>;
    /** The campaign it came from (decisions/0302); its source is the campaign's. */
    campaign_id: Generated<number | null>;
    interest: string | null;
    status: Generated<string>;
    next_follow_up_on: string | null;
    /** The day a deferred lead came back on its return day (decisions/0236). */
    returned_on: Generated<string | null>;
    assigned_to: number | null;
    patient_id: number | null;
    /** A consultation for someone already a patient (had a file number when it opened, decisions/0234). */
    former_patient: Generated<number>;
    /** The patient whose referral link brought this lead (decisions/0112). */
    referred_by_patient_id: Generated<number | null>;
    /** Free words beside the outcome; before decisions/0232 the whole hand-written lost reason. */
    outcome_note: string | null;
    /** The reason code of a deferred or lost lead (domain/crm/outcomeReasons.ts, decisions/0232). */
    outcome_reason: Generated<string | null>;
    external_ref: string | null;
    /** When the consultation happened («مشاوره شد»), the start of rule follow-ups (decisions/0137). */
    consulted_at: NullStamp;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

/** A clinic's own reason for a lead's outcome, or a base reason it hid (decisions/0232). */
export interface LeadReasons {
    id: Generated<number>;
    clinic_id: number;
    /** 'lost' | 'deferred'. */
    outcome: string;
    code: string;
    label: string | null;
    hidden: Generated<number>;
    created_by: number | null;
    created_at: Stamp;
}

/** A treatment a lead asked about (decisions/0233). */
/** «مشاورهٔ این درمان» (decisions/0308): a treatment's own consultation visit, fee and documents before booking. */
export interface ServiceConsultations {
    service_id: number;
    clinic_id: number;
    /** Null: the clinic's `consult` visit type. */
    appointment_type_id: number | null;
    /** Rials; null: the visit type's fee. */
    fee: number | null;
    /** Document kind codes (JSON array). */
    documents: Json;
    updated_by: number | null;
    updated_at: Stamp;
}

export interface LeadServices {
    lead_id: number;
    clinic_id: number;
    service_id: number;
}

/** A clinic's label on a lead. */
/** «برچسب بیمار» (decisions/0204): a free label on a patient. */
export interface PatientTags {
    patient_id: number;
    clinic_id: number;
    tag: string;
}

export interface LeadTags {
    lead_id: number;
    clinic_id: number;
    tag: string;
}

/** One entry of a lead's follow-up log; `body` is sealed. */
export interface LeadNotes {
    id: Generated<number>;
    clinic_id: number;
    lead_id: number;
    kind: string;
    body: string | null;
    /** For kind 'message': the message it records (decisions/0302). */
    message_id: Generated<number | null>;
    created_by: number | null;
    created_at: Stamp;
}

/** A clinic's own lead source, or a base source it hid (decisions/0302). */
export interface LeadSources {
    id: Generated<number>;
    clinic_id: number;
    code: string;
    label: string | null;
    hidden: Generated<number>;
    created_by: number | null;
    created_at: Stamp;
}

/** An advertising campaign: one source, its days and what it cost (decisions/0302). */
export interface LeadCampaigns {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    source: string;
    starts_on: string;
    ends_on: string | null;
    spend_rials: Generated<number>;
    is_active: Generated<number>;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

/** A clinic's saved message wording for enquiries (decisions/0302). */
export interface MessageTemplates {
    id: Generated<number>;
    clinic_id: number;
    title: string;
    body: string;
    is_active: Generated<number>;
    created_by: number | null;
    created_at: Stamp;
}

/** One message to an enquiry or a rule's patient, queued then sent through Core (decisions/0302); `text` is sealed. */
export interface CrmMessages {
    id: Generated<number>;
    clinic_id: number;
    lead_id: number | null;
    patient_id: number | null;
    mobile: string;
    /** auto | sms | bale */
    channel: Generated<string>;
    text: string;
    /** manual | rule */
    source: string;
    message_key: string;
    rule_run_id: number | null;
    template_id: number | null;
    /** queued | sending | sent | failed | dropped */
    status: Generated<string>;
    attempts: Generated<number>;
    error: string | null;
    core_message_id: string | null;
    created_by: number | null;
    created_at: Stamp;
    sent_at: NullStamp;
}

/** One instruction of one patient, in the doctor's order (shown in the patient app). */
export interface PatientInstructions {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    title: string;
    body: string;
    /** The care topic a signed action wrote this for (decisions/0063); null for the staff's own. */
    source: string | null;
    position: Generated<number>;
    created_by: number | null;
    created_at: Stamp;
}

/** The ORTHO Lab doctor account a clinic stands for (decisions/0035); one clinic per lab doctor. */
export interface ClinicLabLinks {
    id: Generated<number>;
    clinic_id: number;
    lab_doctor_id: number;
    doctor_user_id: number;
    doctor_mobile: string;
    linked_via: 'doctor' | 'secretary';
    created_at: Stamp;
}

export interface ClinicSetupMarks {
    clinic_id: number;
    step: string;
    marked_by: number | null;
    marked_at: Stamp;
}

export interface ClinicSubscriptions {
    core_id: string;
    clinic_id: number;
    plan: string;
    label: string;
    feature: string;
    quota_gb: number | null;
    months: number;
    price_rials: number;
    starts_at: Stamp;
    ends_at: Stamp;
}

export interface Staff {
    id: Generated<number>;
    clinic_id: number;
    user_id: number;
    role: string;
    title: string | null;
    /** One of SPECIALTIES in domain/scheduling/doctorProfiles.ts (decisions/0195). */
    specialty: Generated<string | null>;
    is_clinician: Generated<number>;
    color: string | null;
    is_active: Generated<number>;
    /** Temporary support (decisions/0123): the row works only until then. */
    access_until: Date | null;
    /** Their extension on the clinic's cloud phone («تلفنچی», decisions/0139). */
    phone_exten: Generated<string | null>;
    created_at: Stamp;
}

/** The clinic's cloud phone connection (decisions/0139); `token` is sealed. */
export interface TelephonySettings {
    clinic_id: number;
    provider: Generated<string>;
    token: string;
    service_id: string | null;
    hook_secret: string;
    updated_by: number | null;
    updated_at: Generated<Date>;
    connected_at: Generated<Date>;
    synced_at: NullStamp;
}

/** A call the app placed or the phone reported (decisions/0139); `note` is sealed. */
export interface PhoneCalls {
    id: Generated<number>;
    clinic_id: number;
    direction: string;
    number: string;
    staff_id: number | null;
    patient_id: number | null;
    lead_id: number | null;
    provider_ref: string | null;
    status: string;
    result: string | null;
    note: string | null;
    wait_seconds: number | null;
    talk_seconds: number | null;
    file_id: string | null;
    started_at: Generated<Date>;
    ended_at: NullStamp;
    created_by: number | null;
    /** Telefonchy's call id, from its end-of-call record or call list (decisions/0140). */
    call_ref: Generated<string | null>;
}

/** A clinic's own version of a starter role (decisions/0045); no row means roles.ts's default. */
export interface ClinicRolePermissions {
    clinic_id: number;
    role: string;
    permissions: Json;
    updated_by: number | null;
    updated_at: Stamp;
}

/** One person's exception to their role: granted 1 adds, 0 takes away (decisions/0045). */
export interface StaffPermissions {
    clinic_id: number;
    staff_id: number;
    permission: string;
    granted: number;
    updated_by: number | null;
    updated_at: Stamp;
}

export interface Resources {
    id: Generated<number>;
    clinic_id: number;
    kind: string;
    name: string;
    is_active: Generated<number>;
    sort: Generated<number>;
}

/** A visit type one doctor takes; a doctor with no row takes every type (decisions/0194). */
export interface ClinicianTypes {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    appointment_type_id: number;
}

export interface WorkingHours {
    id: Generated<number>;
    clinic_id: number;
    owner_type: string;
    owner_id: number;
    weekday: number;
    start_min: number;
    end_min: number;
}

export interface ScheduleBlocks {
    id: Generated<number>;
    clinic_id: number;
    owner_type: string;
    owner_id: number | null;
    starts_at: Date;
    ends_at: Date;
    reason: string | null;
    created_by: number | null;
    created_at: Stamp;
}

export interface Patients {
    id: Generated<number>;
    clinic_id: number;
    first_name: string;
    last_name: string;
    mobile: string | null;
    national_code: string | null;
    national_code_hash: string | null;
    birth_date: string | null;
    gender: string | null;
    medical_alerts: string | null;
    notes: string | null;
    lab_patient_ref: string | null;
    import_batch_id: number | null;
    app_account_id: number | null;
    /** 0 for a sound app link; the record's own id when its account is shared with another record here (decisions/0389). */
    app_link_conflict: Generated<number>;
    app_doctor_user_id: number | null;
    app_treatment_type: string | null;
    app_attached_at: NullStamp;
    /** Treatment over in the app (retainer mode): no longer an active patient (decisions/0019). */
    app_finished_at: NullStamp;
    /** The patient's own channel for notifications (app | message), null = the clinic's rule (decisions/0102). */
    notify_channel: Generated<string | null>;
    /** When the first treatment other than the consultation started; null = «مراجعه‌کننده» (decisions/0135). */
    became_patient_at: NullStamp;
    /** The file number, per clinic, given when the person became a patient (decisions/0135). */
    file_no: Generated<number | null>;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

export interface Guardians {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    name: string;
    mobile: string;
    relation: string | null;
    can_book: Generated<number>;
    can_pay: Generated<number>;
    /** Gets the clinic's messages when the patient has no mobile (decisions/0200). */
    receives_messages: Generated<number>;
    /** The patient's legal guardian: named in contracts. */
    is_legal: Generated<number>;
    /** Called and messaged first among the companions. */
    is_primary: Generated<number>;
}

export interface Documents {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    /** The treatment it belongs to; null for a document of the patient only (decisions/0064). */
    treatment_id: number | null;
    kind: string;
    /** initial | progress | final | retention; null where the kind's group has no phases. */
    phase: string | null;
    /** Which picture of the standard photo series it is (decisions/0066); null otherwise. */
    view: string | null;
    title: string | null;
    file_path: string | null;
    /** The file as it arrived, archived when file_path holds a corrected copy (phase 3.7). */
    original_path: string | null;
    /** queued | ready | accepted | rejected | none | failed; null for a PDF or no file (decisions/0070). */
    correction: string | null;
    /** The corrected copy waiting for a person, or accepted (then also file_path). */
    corrected_path: string | null;
    /** The kit's correction step codes, comma separated. */
    correction_steps: string | null;
    mime: string | null;
    size: number | null;
    /** SHA-256 of the plain bytes: the same file is not filed twice for one patient. */
    sha256: string | null;
    source: Generated<string>;
    /** Where an imported file came from (`app-photo:<id>`); unique per clinic. */
    source_ref: Generated<string | null>;
    /** The template and version that wrote it (`payment_receipt@1`, decisions/0072); null otherwise. */
    template: Generated<string | null>;
    /** The data it was written from, sealed JSON. */
    generated_data: Generated<string | null>;
    /** The earlier issue this one replaces; both are kept. */
    supersedes_id: Generated<number | null>;
    /** A receipt's reading by the worker (decisions/0075): done | none | failed | skipped; null waits. */
    receipt_read: Generated<string | null>;
    /** JSON: { amount, tracking_code, card_last4 } read from a receipt. */
    receipt_hint: Generated<Json | null>;
    receipt_dismissed_at: Generated<Date | null>;
    receipt_dismissed_by: Generated<number | null>;
    receipt_dismiss_note: Generated<string | null>;
    accepted_by: number | null;
    accepted_at: NullStamp;
    taken_on: string | null;
    created_by: number | null;
    created_at: Stamp;
}

/** A clinic's own document kind, or a base kind it hid (decisions/0064). */
/** A doctor's request for a newer document of a kind (decisions/0198). */
export interface DocumentRequests {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    kind: string;
    note: string | null;
    requested_by: number | null;
    requested_on: string;
    created_at: Stamp;
}

export interface DocumentKinds {
    id: Generated<number>;
    clinic_id: number;
    code: string;
    group_key: string;
    label: string | null;
    hidden: number;
    /** 'always' | 'treatment' | months as digits; null = the catalogue's default (decisions/0197). */
    validity: Generated<string | null>;
    created_by: number | null;
    created_at: Stamp;
}

/** A printed page saying whose documents follow (decisions/0069). */
export interface CoverSheets {
    id: Generated<number>;
    clinic_id: number;
    code: string;
    patient_id: number;
    treatment_id: number | null;
    kind: string | null;
    created_by: number | null;
    created_at: Stamp;
}

/** A file waiting in the unfiled inbox (decisions/0069). */
export interface InboxFiles {
    id: Generated<number>;
    clinic_id: number;
    batch: string;
    position: Generated<number>;
    name: string | null;
    /** upload | zip | folder (the bridge, decisions/0120) */
    source: Generated<string>;
    file_path: string;
    mime: string;
    size: number;
    sha256: string;
    /** pending | filed | set_aside */
    status: Generated<string>;
    /** Set when the file is itself a cover sheet. */
    cover_sheet_id: number | null;
    suggested_patient_id: number | null;
    suggested_treatment_id: number | null;
    suggested_kind: string | null;
    /** cover | ocr */
    suggested_by: string | null;
    /** 0–100 */
    confidence: number | null;
    /** The kind guessed on arrival (decisions/0120); pre-filled, never filed on its own. */
    guessed_kind: string | null;
    /** Reading the text (decisions/0071): queued | done | none | failed | skipped; null for a PDF. */
    ocr: Generated<string | null>;
    /** What an OCR suggestion rests on: national_code, mobile, kind, comma separated. */
    ocr_reason: Generated<string | null>;
    document_id: number | null;
    /** The sensor capture it arrived in (decisions/0338). */
    capture_session_id: number | null;
    /** Why a captured image could not be filed in the record. */
    capture_error: string | null;
    note: string | null;
    created_by: number | null;
    created_at: Stamp;
    decided_by: number | null;
    decided_at: NullStamp;
}

export interface PolicyValues {
    id: Generated<number>;
    clinic_id: number;
    scope: string;
    scope_id: Generated<number>;
    key: string;
    value: Json;
    updated_by: number | null;
    updated_at: Stamp;
}

/** One change of a policy at one scope (migration 0214, decisions/0271); rows are only added. */
export interface PolicyHistory {
    id: Generated<number>;
    clinic_id: number;
    scope: string;
    scope_id: Generated<number>;
    key: string;
    /** The value from then on; null when the scope's own value was cleared. */
    value: Json | null;
    effective_from: Stamp;
    set_by: number | null;
}

export interface ProcessDefinitions {
    id: Generated<number>;
    clinic_id: number;
    /** The treatment whose «مسیر درمان» this is (migration 0225, decisions/0287); null for a path no treatment owns. */
    service_id: number | null;
    code: string;
    name: string;
    summary: string | null;
    current_version_id: number | null;
    is_active: Generated<number>;
    created_at: Stamp;
    updated_at: Stamp;
}

export interface ProcessVersions {
    id: Generated<number>;
    clinic_id: number;
    process_id: number;
    version_no: number;
    status: Generated<string>;
    graph: Json;
    created_by: number | null;
    published_by: number | null;
    published_at: NullStamp;
    created_at: Stamp;
}

/** «درخت درمان» (migration 0174, decisions/0207): a category of treatments; the top level carries the branch. */
export interface ServiceCategories {
    id: Generated<number>;
    clinic_id: number;
    parent_id: number | null;
    name: string;
    branch: string;
    sort: Generated<number>;
    /** The process a new treatment in it starts with (migration 0187, decisions/0231); null = the category above. */
    default_process: string | null;
    created_at: Stamp;
}

/** A category's or a treatment's own contract or consent clauses (migration 0186, decisions/0230). */
export interface ContractLayers {
    id: Generated<number>;
    clinic_id: number;
    scope: 'category' | 'service';
    target_id: number;
    kind: 'contract' | 'consent';
    is_active: Generated<number>;
    clauses: Json;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

export interface Services {
    id: Generated<number>;
    clinic_id: number;
    code: string;
    name: string;
    category: Generated<string>;
    /** Its place in «درخت درمان» (migration 0174); `category` is the branch of that tree's top. */
    category_id: number | null;
    summary: string | null;
    /** The patient app's treatment type it is connected to (migration 0227, decisions/0289); null = not connected. */
    app_treatment_type: Generated<string | null>;
    current_version_id: number | null;
    is_active: Generated<number>;
    sort: Generated<number>;
    created_at: Stamp;
    updated_at: Stamp;
}

export interface ServiceVersions {
    id: Generated<number>;
    clinic_id: number;
    service_id: number;
    version_no: number;
    status: Generated<string>;
    definition: Json;
    created_by: number | null;
    published_by: number | null;
    published_at: NullStamp;
    created_at: Stamp;
}

export interface AppointmentTypes {
    id: Generated<number>;
    clinic_id: number;
    /** The treatment that owns it (migration 0175, decisions/0209); null for a general type any treatment may use. */
    service_id: number | null;
    code: string;
    name: string;
    duration_min: number;
    buffer_min: Generated<number>;
    needs_clinician: Generated<number>;
    resource_kind: string | null;
    self_bookable: Generated<number>;
    fee: Generated<number>;
    is_heavy: Generated<number>;
    color: string | null;
    is_active: Generated<number>;
    sort: Generated<number>;
    /** What must be ready: a JSON list of needs (domain/scheduling/needs.ts, decisions/0054); null is none. */
    needs: Generated<Json | null>;
    /** The visit waits for the patient's lab order (decisions/0111). */
    needs_lab: Generated<number>;
}

export interface CapacityRules {
    id: Generated<number>;
    clinic_id: number;
    kind: string;
    appointment_type_id: number | null;
    clinician_id: number | null;
    max_count: number;
}

/** A dental lab the clinic sends work to (decisions/0203). */
export interface DentalLabs {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    phone: string | null;
    contact: string | null;
    address: string | null;
    is_active: Generated<number>;
    created_at: Generated<Date>;
}

/** One line of a lab's price list, rials. */
export interface DentalLabPrices {
    id: Generated<number>;
    clinic_id: number;
    lab_id: number;
    name: string;
    price: Generated<number>;
    turnaround_days: number | null;
    is_active: Generated<number>;
    created_at: Generated<Date>;
}

/** A piece of work sent to a dental lab, with its cycle (decisions/0203). */
export interface LabJobs {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    treatment_id: number | null;
    lab_id: number;
    price_id: number | null;
    /** The treatment's lab work it was ordered for, and the signed session that ordered it (decisions/0290). */
    work_key: Generated<string | null>;
    session_id: Generated<number | null>;
    clinician_id: number | null;
    title: string;
    teeth: Json | null;
    shade: string | null;
    note: string | null;
    /** The try-in rounds before delivery, [{name, days, optional}] (decisions/0290); null = none planned. */
    steps: Generated<Json | null>;
    /** Days of the delivery round; null = the price line's turnaround, else a week. */
    final_days: Generated<number | null>;
    /** Times the job went to the lab. */
    rounds: Generated<number>;
    cost: Generated<number>;
    status: Generated<string>;
    due_on: string | null;
    sent_at: NullStamp;
    received_at: NullStamp;
    delivered_at: NullStamp;
    remake_of: number | null;
    remake_reason: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** A step of a lab job's cycle, who moved it and why. */
export interface LabJobEvents {
    id: Generated<number>;
    clinic_id: number;
    job_id: number;
    status: string;
    note: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

/**
 * The doctor's order of a lab job (decisions/0291): its form as the work defined it, the values sealed, the
 * signature, the fixed copy in the patient's documents and the lab's link (token sealed and as a keyed hash).
 */
export interface LabJobOrders {
    id: Generated<number>;
    clinic_id: number;
    job_id: number;
    fields: Json;
    answers: string | null;
    /** draft | signed */
    status: Generated<string>;
    signed_by: number | null;
    signed_at: NullStamp;
    document_id: number | null;
    access_token: string | null;
    access_hash: string | null;
    access_expires_at: NullStamp;
    seen_at: NullStamp;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** What the clinic owes each lab, append-only; effect + = owes more. */
export interface LabLedger {
    id: Generated<number>;
    clinic_id: number;
    lab_id: number;
    job_id: number | null;
    /** The lab invoice an `adjust` row came from or a payment was made against (decisions/0292). */
    invoice_id: Generated<number | null>;
    kind: string;
    amount: number;
    effect: number;
    note: string | null;
    occurred_at: Generated<Date>;
    created_by: number | null;
}

/** A dental lab's invoice (decisions/0292): what it asked for some jobs, against the price list's `priced`. */
export interface LabInvoices {
    id: Generated<number>;
    clinic_id: number;
    lab_id: number;
    number: string;
    issued_on: string;
    due_on: string | null;
    amount: number;
    priced: number;
    note: string | null;
    file_path: string | null;
    file_mime: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** A job an invoice covers, once: the price list's figure and the invoice's part for it. */
export interface LabInvoiceJobs {
    invoice_id: number;
    job_id: number;
    clinic_id: number;
    priced: number;
    amount: number;
}

/** «تیم درمان» (decisions/0202): the person in each role a treatment's service names. */
export interface TreatmentTeam {
    id: Generated<number>;
    clinic_id: number;
    treatment_id: number;
    role: string;
    staff_id: number | null;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

/** «دور درمان» (decisions/0199): an episode of care holding one or many treatments. */
export interface TreatmentBundles {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    /** periodic (orthodontics, one treatment) | general (any number of short treatments). */
    kind: string;
    /** null = the default title, the patient's name and the first day. */
    title: string | null;
    /** The treatment plan's package discount, in rials (migration 0260, decisions/0298). */
    discount: Generated<number>;
    discount_reason: Generated<string | null>;
    /** The discount is above its editor's cap and waits for approval (migration 0275, decisions/0307). */
    discount_awaiting: Generated<number>;
    discount_approved_by: number | null;
    discount_approved_at: NullStamp;
    /** The doctor who wrote the plan in the consultation, when one did. */
    written_by: Generated<number | null>;
    status: Generated<string>;
    opened_on: string;
    closed_at: NullStamp;
    closed_by: number | null;
    close_note: string | null;
    source_treatment_id: number | null;
    created_at: Stamp;
}

/** One row of a treatment plan (migration 0260, decisions/0298): tooth(s) + treatment + doctor, with its money. */
export interface TreatmentPlanRows {
    id: Generated<number>;
    clinic_id: number;
    bundle_id: number;
    seq: Generated<number>;
    service_id: number;
    clinician_id: number | null;
    teeth: Json;
    level: string | null;
    /** The levels offered to the patient beside `level` (migration 0275, decisions/0307); null = only `level`. */
    levels: Json | null;
    /** «خدمات جانبی» planned with the row, [{key, qty}]; null = none. */
    extras: Json | null;
    /** When the patient chose the level in the patient app. */
    chosen_in_app_at: NullStamp;
    /** Units of the row's price (migration 0271, decisions/0304): its teeth for «هر دندان», 1 for «کل درمان». */
    quantity: Generated<number>;
    insurance: string | null;
    amount: Generated<number>;
    insurance_share: Generated<number>;
    doctor_share: Generated<number>;
    patient_share: Generated<number>;
    treatment_id: number | null;
    payment_plan_id: Generated<number | null>;
    /** One contract per file (migration 0274, decisions/0306): rows of one part share a contract; a later part is an annex. NULL: own contract. */
    contract_part: number | null;
    /** plan | single | migrated | session (added from a session, decisions/0313) */
    origin: Generated<string>;
    /** general | periodic (orthodontics, its own bundle once started; migration 0275, decisions/0307). */
    kind: Generated<string>;
    /** «پروندهٔ درمان» (migration 0272, decisions/0305): proposed | accepted | later | declined | started. */
    state: Generated<string>;
    /** «بعداً»: the day to follow it up (its task is due then). */
    follow_up_on: string | null;
    /** «رد»: the reason code (crm/outcomeReasons.ts, lost list). */
    decline_reason: string | null;
    state_note: string | null;
    state_by: number | null;
    state_at: Stamp | null;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

/** «ارائهٔ طرح» (migration 0274, decisions/0306): the priced proposal of a file, its prices held until `valid_until`. */
export interface PlanProposals {
    id: Generated<number>;
    clinic_id: number;
    bundle_id: number;
    patient_id: number;
    /** open | accepted | declined | superseded */
    status: Generated<string>;
    valid_until: string;
    amount: Generated<number>;
    insurance: Generated<number>;
    discount: Generated<number>;
    payable: Generated<number>;
    snapshot: Json;
    options: Json;
    document_id: number | null;
    proposed_by: number | null;
    proposed_at: Stamp;
    closed_at: NullStamp;
}

/** «بستهٔ آماده» (migration 0261, decisions/0298): services in order that prefill a plan. */
export interface PlanTemplates {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    services: Json;
    is_active: Generated<number>;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

export interface PatientTreatments {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    /** Its bundle (decisions/0199). */
    bundle_id: Generated<number | null>;
    /** «درمان همراه» (migration 0278, decisions/0312): the treatment that started this one; null when started alone. */
    parent_treatment_id: Generated<number | null>;
    /** The «درمان همراه» stage visit that started it; null when the doctor added it to a running treatment by hand. */
    parent_stage_instance_id: Generated<number | null>;
    /** 1 while the parent's visits wait for it («منتظر بماند»). */
    holds_parent: Generated<number>;
    service_id: number;
    service_version_id: number;
    clinician_id: number | null;
    form_data: Json;
    /** FDI teeth the treatment works on (migration 0260, decisions/0298); null until the start-up move fills it. */
    teeth: Generated<Json | null>;
    /** Units its price counts (migration 0271, decisions/0304): unit price × quantity; 1 for «کل درمان». */
    quantity: Generated<number>;
    status: Generated<string>;
    started_at: Stamp;
    ended_at: NullStamp;
    created_by: number | null;
    /** The offer it started from and its frozen prices (decisions/0132); null for older treatments. */
    offer_id: Generated<number | null>;
    price: Generated<Json | null>;
    /** The insurer's cover frozen at start (migration 0177, decisions/0213; payments/patientCover.ts); null when none. */
    insurance: Generated<Json | null>;
}

export interface TreatmentOffers {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    /** The first offer of those made together (decisions/0190); null for an offer made alone. */
    group_id: number | null;
    service_id: number;
    service_version_id: number;
    choice: Json;
    discount: Generated<number>;
    discount_reason: string | null;
    status: Generated<string>;
    approved_by: number | null;
    approved_at: NullStamp;
    valid_until: string;
    treatment_id: number | null;
    created_by: number | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

export interface ProcessInstances {
    id: Generated<number>;
    clinic_id: number;
    process_version_id: number;
    patient_id: number | null;
    treatment_id: number | null;
    status: Generated<string>;
    started_at: Stamp;
    ended_at: NullStamp;
    migrated_from_version_id: number | null;
}

export interface StageInstances {
    id: Generated<number>;
    clinic_id: number;
    instance_id: number;
    stage_key: string;
    iteration: Generated<number>;
    status: Generated<string>;
    assignee_role: string | null;
    due_at: NullStamp;
    window_from: string | null;
    window_to: string | null;
    activated_at: Stamp;
    completed_at: NullStamp;
    completed_by: number | null;
    outcome_key: string | null;
    data: Json | null;
    override_reason: string | null;
    override_by: number | null;
}

export interface ProcessEvents {
    id: Generated<number>;
    clinic_id: number;
    instance_id: number;
    stage_instance_id: number | null;
    type: string;
    data: Json | null;
    actor_user_id: number | null;
    created_at: Stamp;
}

export interface ProcessTimers {
    id: Generated<number>;
    clinic_id: number;
    instance_id: number;
    stage_instance_id: number;
    fire_at: Date;
    timer_key: string;
    status: Generated<string>;
    fired_at: NullStamp;
}

/** A patient's presence in the clinic, apart from the appointment that booked it (decisions/0049). */
export interface Visits {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    appointment_id: number | null;
    /** scheduled | walk_in | emergency */
    kind: string;
    /** open | done | cancelled */
    status: Generated<string>;
    day: string;
    clinician_id: number | null;
    reason: string | null;
    arrived_at: Date;
    ended_at: Date | null;
    end_reason: string | null;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

/** Which visit sits on which unit, from when to when (decisions/0050). */
export interface UnitAssignments {
    id: Generated<number>;
    clinic_id: number;
    visit_id: number;
    resource_id: number;
    seated_at: Date;
    released_at: Date | null;
    seated_by: number | null;
    released_by: number | null;
    /** Generated: resource_id while the row is open, else null (unique). */
    open_resource_id: ColumnType<number | null, never, never>;
    /** Generated: visit_id while the row is open, else null (unique). */
    open_visit_id: ColumnType<number | null, never, never>;
}

/** The clinical record of one visit for one treatment (decisions/0057). status: draft | signed | amending (decisions/0061). */
export interface ClinicalSessions {
    id: Generated<number>;
    clinic_id: number;
    visit_id: number;
    patient_id: number;
    treatment_id: number | null;
    stage_instance_id: number | null;
    clinician_id: number | null;
    status: Generated<string>;
    version: Generated<number>;
    /** The stage outcome the signature recorded (decisions/0061); null when it moved no stage. */
    outcome: string | null;
    signed_by: number | null;
    signed_at: NullStamp;
    created_by: number | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
    treatment_key: Generated<number>;
    /** When the doctor saved the session's advice by hand (migration 0227, decisions/0289). */
    advice_edited_at: Generated<Date | null>;
}

/** An amendment of a signed session; `previous` is the sealed signed text it replaced (decisions/0061). */
export interface ClinicalSessionAmendments {
    id: Generated<number>;
    clinic_id: number;
    session_id: number;
    reason: string;
    previous: string;
    previous_signed_by: number | null;
    previous_signed_at: Date | null;
    created_by: number | null;
    created_at: Generated<Date>;
    signed_by: number | null;
    signed_at: NullStamp;
}

/** One action in a clinical session; `details` is sealed JSON (decisions/0057). */
export interface ClinicalActions {
    id: Generated<number>;
    clinic_id: number;
    session_id: number;
    code: string;
    /** The catalogue version the action was written with (decisions/0058); null for phase 2.1's notes. */
    catalogue_id: number | null;
    /** The treatment version it was written with: a template's own form (`tpl_<key>`, migration 0185, decisions/0227) or the treatment's own action (decisions/0288); null: read with the catalogue. */
    service_version_id: Generated<number | null>;
    status: Generated<string>;
    details: string | null;
    sort: Generated<number>;
    created_by: number | null;
    created_at: Generated<Date>;
    updated_by: number | null;
    updated_at: Generated<Date>;
    removed_at: NullStamp;
    removed_by: number | null;
}

/** A version of a clinic's clinical action catalogue (decisions/0058). status: draft | published | retired. */
export interface ActionCatalogues {
    id: Generated<number>;
    clinic_id: number;
    version_no: number;
    status: Generated<string>;
    definition: Json;
    created_by: number | null;
    published_by: number | null;
    published_at: NullStamp;
    created_at: Stamp;
}

/** The clinic's (staff_id null) or one doctor's clinical defaults and wire sequence (decisions/0059). */
export interface ClinicalPreferences {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number | null;
    staff_key: Generated<number>;
    prefs: Json;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

/** A call for the doctor to a seated visit (decisions/0052). status: waiting | with_doctor | done | cancelled. */
export interface QueueCalls {
    id: Generated<number>;
    clinic_id: number;
    visit_id: number;
    /** The doctor asked for; null means whichever doctor is free. */
    clinician_id: number | null;
    status: Generated<string>;
    note: string | null;
    called_at: Date;
    called_by: number | null;
    started_at: Date | null;
    /** The staff id of the doctor who took the call. */
    started_by: number | null;
    ended_at: Date | null;
    ended_by: number | null;
    /** Generated: visit_id while the call is open, else null (unique). */
    open_visit_id: ColumnType<number | null, never, never>;
}

export interface Appointments {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    stage_instance_id: number | null;
    /** The lead this consultation visit was booked for (decisions/0233). */
    lead_id: Generated<number | null>;
    appointment_type_id: number;
    /** The fee quoted at booking when a treatment's consultation set one (rials, decisions/0308); null = the type's fee. */
    fee: Generated<number | null>;
    clinician_id: number | null;
    resource_id: number | null;
    day: string;
    starts_at: Date;
    ends_at: Date;
    status: string;
    source: Generated<string>;
    hold_expires_at: Date | null;
    payment_due_at: Date | null;
    rescheduled_from_id: number | null;
    note: string | null;
    override_reason: string | null;
    /** The patient answered a reminder with «می‌آیم». */
    patient_confirmed_at: NullStamp;
    idempotency_key: string | null;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

/** One reminder for one appointment start; the unique key is the claim (migration 0007). */
export interface AppointmentReminders {
    id: Generated<number>;
    clinic_id: number;
    appointment_id: number;
    before_hours: number;
    starts_at: Date;
    status: string;
    core_message_id: string | null;
    error: string | null;
    created_at: Stamp;
}

export interface ImportBatches {
    id: Generated<number>;
    clinic_id: number;
    kind: string;
    file_name: string | null;
    row_count: number;
    sealed_rows: string | null;
    status: Generated<string>;
    result: string | null;
    created_by: number | null;
    created_at: Stamp;
    finished_at: NullStamp;
}

export interface PatientNotices {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    appointment_id: number | null;
    kind: string;
    notice_key: string;
    channel: string;
    text: string;
    status: Generated<string>;
    attempts: Generated<number>;
    core_message_id: string | null;
    error: string | null;
    created_at: Stamp;
    sent_at: NullStamp;
}

export interface WaitlistEntries {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    appointment_type_id: number;
    clinician_id: number | null;
    stage_instance_id: number | null;
    replaces_appointment_id: number | null;
    earliest_day: string;
    latest_day: string;
    priority: Generated<number>;
    note: string | null;
    source: string;
    status: Generated<string>;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

export interface WaitlistOpenings {
    appointment_id: number;
    clinic_id: number;
    status: Generated<string>;
    created_at: Stamp;
    updated_at: Stamp;
}

export interface WaitlistOffers {
    id: Generated<number>;
    clinic_id: number;
    opening_id: number;
    entry_id: number;
    starts_at: Date;
    expires_at: Date;
    status: Generated<string>;
    appointment_id: number | null;
    created_at: Stamp;
    answered_at: NullStamp;
}

export interface AppointmentEvents {
    id: Generated<number>;
    clinic_id: number;
    appointment_id: number;
    from_status: string | null;
    to_status: string;
    reason: string | null;
    actor_user_id: number | null;
    created_at: Stamp;
}

export interface BookingDays {
    clinic_id: number;
    day: string;
}

/** One of the clinic's automation rules (decisions/0134); `definition` is the JSON of automation/rules.ts. */
export interface AutomationRules {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    definition: Json;
    is_active: Generated<number>;
    /** Events before this moment are never run (switching a rule on does not replay the past). */
    active_from: Stamp;
    /** The ready-made rule it was made from, if any. */
    recipe: string | null;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

/** One event a rule caught, and where its follow-up stands (decisions/0134). */
export interface AutomationRuns {
    id: Generated<number>;
    clinic_id: number;
    rule_id: number;
    /** What the event was, e.g. `appt:12`; unique per rule, so an event runs once. */
    event_key: string;
    patient_id: number | null;
    lead_id: number | null;
    /** waiting | following | closed */
    status: Generated<string>;
    attempts: Generated<number>;
    next_at: NullStamp;
    /** The rule's last task, closed by the rule when the goal is reached. */
    task_id: number | null;
    /** skipped | reached | done | gave_up */
    outcome: string | null;
    created_at: Stamp;
    closed_at: NullStamp;
}

export interface Tasks {
    id: Generated<number>;
    clinic_id: number;
    /** front | back (decisions/0150). */
    kind: Generated<string>;
    /** A key of domain/tasks/catalogue.ts TASK_CATEGORIES. */
    category: string | null;
    title: string;
    body: string | null;
    patient_id: number | null;
    lead_id: Generated<number | null>;
    /** supplier | item | staff | device | account | lease | other (decisions/0150). */
    subject_type: Generated<string | null>;
    subject_id: Generated<number | null>;
    subject_label: Generated<string | null>;
    /** The task this one is a subtask of. */
    parent_id: Generated<number | null>;
    stage_instance_id: number | null;
    assignee_role: string | null;
    assignee_staff_id: number | null;
    /** The staff member whose task this is while someone covers their leave (decisions/0324); else null. */
    covering_for: Generated<number | null>;
    due_at: NullStamp;
    /** When the person was told the task is late (decisions/0151). */
    late_at: NullStamp;
    /** When the managers were told it is still late. */
    escalated_at: NullStamp;
    status: Generated<string>;
    source: Generated<string>;
    /** The outside thing the task stands for, e.g. `incident:<id>` (decisions/0110). */
    source_ref: Generated<string | null>;
    /** `source_ref` while the task is open, else NULL; unique per clinic (migration 0210, decisions/0260). Never written. */
    open_ref: Generated<string | null>;
    /** Where «انجام» opens, inside the clinic app (decisions/0152). */
    link: Generated<string | null>;
    /** The action that closes it when saved, a key of domain/tasks/doneWhen.ts (decisions/0153). */
    done_when: Generated<string | null>;
    /** How many times «جواب نداد» was recorded on it (decisions/0300). */
    attempts: Generated<number>;
    /** Why it was closed as «لازم نیست» (status `dropped`, decisions/0300). */
    drop_reason: Generated<string | null>;
    /** What the work came to, one of catalogue.ts TASK_RESULTS for its category (migration 0280, decisions/0320). */
    result: Generated<string | null>;
    created_by: number | null;
    done_by: number | null;
    done_at: NullStamp;
    created_at: Stamp;
}

/** What happened on a task besides its closing: claimed, no answer, dropped (decisions/0300); `body` is sealed. */
/** A staff member's leave for the task list (decisions/0324): their tasks go to a stand-in, or to their role. */
export interface StaffAbsences {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    from_day: string;
    to_day: string;
    /** Null: the work goes back to everyone of the absent person's role. */
    stand_in_staff_id: number | null;
    note: string | null;
    started_at: Date | null;
    ended_at: Date | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

export interface TaskNotes {
    id: Generated<number>;
    clinic_id: number;
    task_id: number;
    /** claimed | no_answer | dropped | referred (decisions/0320) | reopened | released (decisions/0321) | moved (decisions/0324) */
    kind: string;
    body: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** A recurring task (decisions/0151): each occurrence becomes a task. */
export interface TaskSeries {
    id: Generated<number>;
    clinic_id: number;
    title: string;
    body: string | null;
    kind: Generated<string>;
    category: string | null;
    subject_type: string | null;
    subject_id: number | null;
    subject_label: string | null;
    assignee_role: string | null;
    assignee_staff_id: number | null;
    /** JSON string[]: copied into each task. */
    checklist: string;
    /** Copied into each task (decisions/0153). */
    done_when: Generated<string | null>;
    /** daily | weekly | monthly */
    frequency: string;
    every: Generated<number>;
    weekday: number | null;
    month_day: number | null;
    anchor_month: number | null;
    workdays_only: Generated<number>;
    due_min: Generated<number>;
    lead_days: Generated<number>;
    /** DATE, read as YYYY-MM-DD. */
    next_on: string;
    is_active: Generated<number>;
    recipe: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** A clinic's own setting for one check that makes tasks from its records (decisions/0152). */
export interface TaskDataChecks {
    clinic_id: number;
    check_key: string;
    enabled: number;
    role: string | null;
    days: number | null;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

/** The clinic's default treatment conditions (migration 0255, decisions/0297): the ticked list as JSON. */
export interface TreatmentConditionDefaults {
    clinic_id: number;
    items: Json;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

/** One line of a task's checklist (decisions/0150). */
export interface TaskChecklistItems {
    id: Generated<number>;
    clinic_id: number;
    task_id: number;
    label: string;
    position: Generated<number>;
    done_by: number | null;
    done_at: NullStamp;
}

/** A sealed file kept with a task (decisions/0150). */
export interface TaskFiles {
    id: Generated<number>;
    clinic_id: number;
    task_id: number;
    path: string;
    mime: string;
    size: number;
    name: string;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** «بستن صندوق»: one closing per clinic and day, never changed (decisions/0079). */
export interface TillClosures {
    id: Generated<number>;
    clinic_id: number;
    day: string;
    /** JSON: the day's recorded totals by method, rials. */
    totals: string;
    expected_cash: number;
    counted_cash: number;
    difference: number;
    note: string | null;
    /** The newest payment when the day was closed: later ones are «پس از بستن». */
    last_payment_id: Generated<number>;
    closed_by: number;
    created_at: Generated<Date>;
}

/** A clinic's penalty or reward rule for one event, one row per version (decisions/0080). */
export interface IncentiveRules {
    id: Generated<number>;
    clinic_id: number;
    event: string;
    version: number;
    /** penalty | reward */
    kind: string;
    amount: number;
    param: Generated<number>;
    active: Generated<number>;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** A rule version a signed contract printed: only cited rules apply to its patient. */
export interface IncentiveCitations {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    document_id: number;
    rule_id: number;
    created_at: Generated<Date>;
}

/** A penalty or reward the worker found, waiting for finance. */
export interface IncentiveSuggestions {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    rule_id: number;
    subject: string;
    kind: string;
    amount: number;
    detail: string;
    /** suggested | approved | dismissed */
    status: Generated<string>;
    ledger_id: number | null;
    decided_by: number | null;
    decided_at: Date | null;
    note: string | null;
    created_at: Generated<Date>;
}

/** How one doctor is paid, one row per version (decisions/0081); basis collected | billed | none. */
export interface EarningRules {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    version: number;
    basis: string;
    /** The share of the basis in basis points (2500 = 25%). */
    percent_bp: number;
    /** The percent is taken after the cost of the stock the doctor's sessions used (decisions/0100). */
    deduct_materials: Generated<number>;
    /** The percent is taken after the lab cost of the doctor's work (decisions/0203). */
    deduct_lab: Generated<number>;
    /** JSON: clinical action code → rials per signed action. */
    per_action: string;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** One settled period of one doctor; never changed (decisions/0081). Rials. */
export interface EarningSettlements {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    period_from: string;
    period_to: string;
    rule_id: number | null;
    billed: number;
    collected: number;
    /** Rials of stock the doctor's signed sessions used in the period (decisions/0100). */
    materials: Generated<number>;
    /** Rials of dental-lab cost of the doctor's work received in the period (decisions/0203). */
    lab_cost: Generated<number>;
    /** JSON: the counted actions as they were priced that day. */
    actions: string;
    /** JSON: the treatment fee rule items the period was computed with, each with its rule id and version (migration 0192, decisions/0241); null before it. */
    fee_rules: Generated<string | null>;
    amount: number;
    /** The doctor's contract the settlement used (decisions/0339); null without one. */
    contract_id: Generated<number | null>;
    /** The contract's fixed pay for the period's days in it. */
    fixed: Generated<number>;
    /** What the guaranteed minimum added to share + fixed pay. */
    top_up: Generated<number>;
    /** 'doctor' or 'clinic' (who pays the tax), as the contract said; null without a contract. */
    tax_mode: Generated<string | null>;
    /** Tax the clinic withheld. */
    tax: Generated<number>;
    /** Advances and charges taken off. */
    deductions: Generated<number>;
    /** What the doctor is paid: amount + fixed + top_up − tax − deductions. */
    net: Generated<number>;
    note: string | null;
    created_by: number;
    created_at: Generated<Date>;
}

/** A doctor's contract term (decisions/0339): fixed pay, the optional guaranteed minimum, who pays the tax. Rials. */
export interface DoctorContracts {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    starts_on: string;
    ends_on: string | null;
    fixed_monthly: Generated<number>;
    /** Null: the guaranteed minimum is off. */
    minimum_monthly: number | null;
    tax_mode: Generated<string>;
    /** Basis points of the gross the clinic withholds when `tax_mode` is 'clinic'. */
    tax_bp: Generated<number>;
    terms: string | null;
    file_path: string | null;
    file_mime: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** Money given to a doctor ahead, or a charge they owe the clinic, taken off settlements (decisions/0339). */
export interface DoctorAdvances {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    kind: string;
    amount: number;
    given_on: string;
    method: string | null;
    note: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
    voided_at: Date | null;
    voided_by: number | null;
}

/** How much of an advance or charge a settlement took off (decisions/0339). */
export interface DoctorAdvanceRepayments {
    id: Generated<number>;
    clinic_id: number;
    settlement_id: number;
    advance_id: number;
    amount: number;
}

/** A payment of a settlement's net, whole or a part (decisions/0339). */
export interface EarningPayments {
    id: Generated<number>;
    clinic_id: number;
    settlement_id: number;
    amount: number;
    method: string;
    paid_on: string;
    note: string | null;
    created_by: number;
    created_at: Generated<Date>;
}

/**
 * A doctor's fee rule on a treatment or a category that replaces their base earning rule for that
 * treatment's money (migration 0192, decisions/0241). `staff_id` null = every doctor; a new save is a new
 * version and retires the previous one (`retired_at`).
 */
export interface TreatmentFeeRules {
    id: Generated<number>;
    clinic_id: number;
    target: 'service' | 'category';
    target_id: number;
    staff_id: number | null;
    version: number;
    mode: 'percent' | 'per_case' | 'per_session';
    /** The share of `basis` in basis points (2500 = 25%), percent mode only. */
    percent_bp: Generated<number>;
    /** Rials per patient treatment (per_case) or per signed session (per_session). */
    amount: Generated<number>;
    basis: Generated<'collected' | 'billed'>;
    deduct_materials: Generated<number>;
    deduct_lab: Generated<number>;
    created_by: number | null;
    created_at: Generated<Date>;
    retired_at: Date | null;
}

/** A place stock is kept (decisions/0093). */
export interface InventoryLocations {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    is_active: Generated<number>;
    created_at: Generated<Date>;
}

/** Something the clinic buys and uses; quantities in `usage_unit`, a purchase pack holds `per_purchase` (decisions/0093). */
/** «نوع ماده» (decisions/0215): one material whatever the brand; its items share the usage unit. */
export interface MaterialKinds {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    usage_unit: string;
    /** A booking that would leave the kind short, all brands together, is stopped (decisions/0098, 0217). */
    is_critical: Generated<number>;
    /** The clinic's default brand (level 4 of the brand choice); null = first to expire in stock. */
    default_item_id: number | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** A default brand of a kind for a doctor and/or a treatment or category (decisions/0216). */
export interface MaterialDefaults {
    id: Generated<number>;
    clinic_id: number;
    kind_id: number;
    /** 0 = any doctor. */
    staff_id: Generated<number>;
    target: Generated<'all' | 'category' | 'service'>;
    target_id: Generated<number>;
    item_id: number;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

/** The brand a session took for a kind, frozen at its first signature or the chair's pick (decisions/0216). */
export interface SessionMaterialPicks {
    id: Generated<number>;
    clinic_id: number;
    session_id: number;
    kind_id: number;
    item_id: number;
    manual: Generated<number>;
    picked_by: number | null;
    created_at: Generated<Date>;
}

export interface InventoryItems {
    id: Generated<number>;
    clinic_id: number;
    /** The «نوع ماده» this item is a brand of (decisions/0215). */
    kind_id: number;
    name: string;
    category: string;
    usage_unit: string;
    purchase_unit: string;
    per_purchase: Generated<number>;
    /** count | estimate (decisions/0097) */
    measure: Generated<string>;
    /** Below this projected stock the item goes on the shopping list (decisions/0099). */
    reorder_level: number | null;
    /** The usual supplier, so the shopping list groups by it (decisions/0099). */
    supplier_id: number | null;
    location_id: number | null;
    note: string | null;
    is_active: Generated<number>;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** A barcode of an item, printed on one usage unit or on the purchase pack (decisions/0093). */
export interface InventoryBarcodes {
    id: Generated<number>;
    clinic_id: number;
    item_id: number;
    code: string;
    unit: string;
}

/** Someone the clinic buys from (decisions/0094). */
export interface Suppliers {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    phone: string | null;
    /** Days an order takes to arrive, so the shopping list says when to order (decisions/0099). */
    lead_days: Generated<number>;
    note: string | null;
    is_active: Generated<number>;
    created_at: Generated<Date>;
}

/** A supplier's invoice: draft | posted | voided; `total` in rials (decisions/0094). */
export interface Purchases {
    id: Generated<number>;
    clinic_id: number;
    supplier_id: number | null;
    invoice_no: string | null;
    invoice_date: string;
    location_id: number;
    status: Generated<string>;
    total: Generated<number>;
    note: string | null;
    scan_path: string | null;
    scan_mime: string | null;
    created_by: number;
    posted_by: number | null;
    posted_at: NullStamp;
    voided_by: number | null;
    voided_at: NullStamp;
    void_reason: string | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** One line of a purchase: `qty` in `unit` (purchase | usage), `usage_qty` in usage units, prices in rials. */
export interface PurchaseLines {
    id: Generated<number>;
    clinic_id: number;
    purchase_id: number;
    item_id: number;
    qty: number;
    unit: string;
    usage_qty: number;
    unit_price: number;
    line_total: number;
    lot: string | null;
    expires_on: string | null;
}

/** The append-only stock ledger, in usage units; `unit_cost` rials per usage unit (decisions/0094, 0095). */
export interface StockMoves {
    id: Generated<number>;
    clinic_id: number;
    item_id: number;
    location_id: number;
    qty: number;
    kind: string;
    unit_cost: Generated<number>;
    lot: string | null;
    expires_on: string | null;
    ref_type: string | null;
    ref_id: number | null;
    note: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** What a signed session takes from stock: an action (with field conditions) or a visit type's kit (decisions/0096). */
export interface UsageRules {
    id: Generated<number>;
    clinic_id: number;
    source: string;
    action_code: string | null;
    conditions: Json;
    appointment_type_id: number | null;
    item_id: number;
    qty: number;
    qty_mode: Generated<string>;
    is_active: Generated<number>;
    created_by: number;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** Stock a session used beyond the rules, added by hand (decisions/0096). */
export interface SessionUsageExtras {
    id: Generated<number>;
    clinic_id: number;
    session_id: number;
    item_id: number;
    qty: number;
    note: string | null;
    created_by: number;
    created_at: Generated<Date>;
    removed_at: NullStamp;
}

/** One physical count of one place: draft | posted (decisions/0097). */
export interface StockCounts {
    id: Generated<number>;
    clinic_id: number;
    location_id: number;
    status: Generated<string>;
    note: string | null;
    created_by: number;
    posted_by: number | null;
    posted_at: NullStamp;
    created_at: Generated<Date>;
}

/** One item of a count, in usage units; `expected` and `estimated_use` are filled when it is posted. */
export interface StockCountLines {
    id: Generated<number>;
    clinic_id: number;
    count_id: number;
    item_id: number;
    counted: number | null;
    expected: number | null;
    estimated_use: number | null;
}

/** One saved version of a clinic's letter template (decisions/0086); `definition` is JSON (templates.ts). */
export interface LetterTemplates {
    id: Generated<number>;
    clinic_id: number;
    code: string;
    version: number;
    definition: string;
    created_by: number;
    created_at: Generated<Date>;
}

/** A letter or referral about one patient (decisions/0086); `body` sealed, `attachments` JSON document ids. */
export interface Letters {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    treatment_id: number | null;
    template_code: string;
    template_version: number;
    purpose: string;
    recipient_kind: string;
    recipient_name: string | null;
    recipient_specialty: string | null;
    recipient_mobile: string | null;
    recipient_staff_id: number | null;
    subject: string;
    body: string;
    attachments: string;
    /** The request block (decisions/0087): JSON [{code, details}], null when the letter asks nothing structured. */
    request: string | null;
    /** The odontogram's view the letter shows (decisions/0322): 'normal' or 'perio'. */
    chart_view: Generated<string>;
    /** The chart's picture frozen at sending (decisions/0322), cleaned and sealed; null for a draft or none. */
    chart_picture: string | null;
    reply_kind: string;
    requires_ack: Generated<number>;
    status: Generated<string>;
    clinician_id: number | null;
    send_method: string | null;
    sent_by: number | null;
    sent_at: NullStamp;
    /** The link's token, sealed; its keyed hash finds the letter (decisions/0088). */
    access_token: string | null;
    access_hash: string | null;
    access_expires_at: NullStamp;
    opened_at: NullStamp;
    acknowledged_at: NullStamp;
    acknowledged_name: string | null;
    /** The recipient's answer, sealed JSON (decisions/0089). */
    reply: string | null;
    replied_at: NullStamp;
    replied_name: string | null;
    closed_at: NullStamp;
    close_reason: string | null;
    /** An external responder's consented contact for Ortho, sealed until Core takes it (decisions/0092). */
    growth_contact: string | null;
    growth_sent_at: NullStamp;
    created_by: number;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** A one-time code that opens a letter for its recipient (decisions/0088); only its keyed hash. */
export interface LetterCodes {
    id: Generated<number>;
    letter_id: number;
    code_hash: string;
    via: string;
    tries: Generated<number>;
    expires_at: Date;
    used_at: NullStamp;
    created_at: Generated<Date>;
}

/** A completion reminder sent once (decisions/0085): a doctor's end of day, or the manager's escalation (staff_id 0). */
export interface CompletionNudges {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    day: string;
    kind: string;
    task_id: number | null;
    created_at: Generated<Date>;
}

/** A clinic's own setting for one notification event (decisions/0101); no row means the catalogue's default. */
export interface NotificationRules {
    clinic_id: number;
    event: string;
    enabled: number;
    roles: Json;
    to_doctor: number;
    to_patient: Generated<number>;
    staff_message: Generated<number>;
    patient_channel: Generated<string>;
    param: number | null;
    urgent: Generated<number>;
    template: string | null;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

/** One recipient on one channel (decisions/0101–0102): «اعلان‌ها», Bale or SMS, or the patient app. */
export interface Notifications {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number | null;
    patient_id: Generated<number | null>;
    recipient: Generated<string>;
    event: string;
    channel: Generated<string>;
    status: Generated<string>;
    urgent: Generated<number>;
    /** Not sent before this time (a process's recall, decisions/0105). */
    not_before: NullStamp;
    title: string;
    body: string | null;
    url: string | null;
    dedupe_key: string | null;
    created_at: Generated<Date>;
    read_at: NullStamp;
    attempts: Generated<number>;
    sent_at: NullStamp;
    failure: string | null;
}

/** A survey after a visit (decisions/0112); `comment` is sealed. */
export interface Surveys {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    appointment_id: number | null;
    created_at: Generated<Date>;
    expires_at: Date;
    score: number | null;
    comment: string | null;
    answered_at: NullStamp;
}

/** A patient's retainers and long-term recall (decisions/0108); months = JSON number[]. */
export interface RetentionPlans {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    treatment_id: number | null;
    upper_kind: string;
    lower_kind: string;
    started_on: string;
    months: string;
    note: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
    ended_at: NullStamp;
}

/** A retention check done or skipped, by its place in the plan's schedule. */
export interface RetentionChecks {
    plan_id: number;
    seq: number;
    status: string;
    done_on: string;
    by_user: number | null;
}

/** A pre-visit form sent by link (decisions/0106); `answers` is sealed JSON, applied by staff. */
export interface IntakeForms {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    created_by: number | null;
    created_at: Generated<Date>;
    expires_at: Date;
    submitted_at: NullStamp;
    answers: string | null;
    applied_at: NullStamp;
    applied_by: number | null;
}

/** A person's answer to a gap of the completion engine (decisions/0082): not_applicable | later. */
export interface CompletionMarks {
    id: Generated<number>;
    clinic_id: number;
    gap_key: string;
    mark: string;
    until: string | null;
    reason: string | null;
    created_by: number;
    created_at: Generated<Date>;
}

export interface AuditLogs {
    id: Generated<number>;
    clinic_id: number | null;
    user_id: number | null;
    action: string;
    subject_type: string | null;
    subject_id: number | null;
    data: Json | null;
    ip: string | null;
    created_at: Stamp;
}

export interface MedicalItems {
    id: Generated<number>;
    clinic_id: number;
    code: string;
    label: string;
    hint: string | null;
    kind: Generated<string>;
    severity: Generated<string>;
    sort: Generated<number>;
    is_active: Generated<number>;
}

export interface PatientMedical {
    patient_id: number;
    clinic_id: number;
    answers: string;
    updated_by: number | null;
    updated_at: Stamp;
    reviewed_by: number | null;
    reviewed_at: NullStamp;
}

export interface Payments {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    appointment_id: number | null;
    installment_id: number | null;
    amount: number;
    method: string;
    status: string;
    authority: string | null;
    ref_id: string | null;
    card_pan: string | null;
    tracking_code: string | null;
    reference: string | null;
    terminal: string | null;
    request_key: string | null;
    receipt_document_id: number | null;
    /** The cheque this row stands for (migration 0285, decisions/0327); such a row is `held` until the cheque clears. */
    cheque_id: Generated<number | null>;
    payer_mobile: string | null;
    return_url: string | null;
    /** The payment link this gateway payment was started from (migration 0306, decisions/0351). */
    payment_link_id: Generated<number | null>;
    note: string | null;
    reviewed_by: number | null;
    reviewed_at: NullStamp;
    created_by: number | null;
    created_at: Stamp;
    paid_at: NullStamp;
}

/** An installment plan for a treatment's fee (decisions/0024); rials. */
export interface PaymentPlans {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    treatment_id: number | null;
    /** The treatment plan whose rows this plan pays for (migration 0260, decisions/0298); its charge is per row. */
    bundle_id: Generated<number | null>;
    title: string;
    total: number;
    /** «نقدی با تخفیف» (migration 0274, decisions/0306): the discount the chosen payment option gave. */
    cash_discount: Generated<number>;
    status: Generated<string>;
    cancel_reason: string | null;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
}

/** One agreed installment; what was paid on it is in `payments.installment_id`. */
export interface PlanInstallments {
    id: Generated<number>;
    clinic_id: number;
    plan_id: number;
    seq: number;
    due_on: string;
    amount: number;
}

/** One append-only row of a patient's ledger (decisions/0073); rials, `effect` signed (+ owes more). */
/** A form's request key and what it made (migration 0211, decisions/0261). */
export interface RequestKeys {
    clinic_id: number;
    scope: string;
    request_key: string;
    result_id: number;
    created_at: Stamp;
}

/** A change its owning function announced (migration 0213, decisions/0266); rows are only added. */
export interface DomainEvents {
    id: Generated<number>;
    clinic_id: number;
    type: string;
    subject_type: string;
    subject_id: number;
    patient_id: number | null;
    /** JSON: ids, amounts and codes only. */
    payload: Json;
    occurred_at: Stamp;
    created_by: number | null;
}

/** One consumer's handling of one event (migration 0213, decisions/0266). */
export interface EventDeliveries {
    event_id: number;
    consumer: string;
    clinic_id: number;
    /** pending | done | dead */
    status: Generated<string>;
    attempts: Generated<number>;
    next_at: Stamp;
    last_error: string | null;
    done_at: NullStamp;
}

/** A numbered invoice or pre-invoice (migration 0212, decisions/0262); rows are only added. */
export interface PatientInvoices {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    /** invoice | pre */
    series: string;
    number: number;
    /** charge | correction | offer | plan */
    kind: string;
    ledger_id: number | null;
    corrects_id: number | null;
    source_ref: string | null;
    treatment_id: number | null;
    amount: number;
    title: string;
    created_by: number | null;
    issued_at: Stamp;
}

export interface PatientLedger {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    treatment_id: number | null;
    kind: string;
    amount: number;
    effect: number;
    ref: string | null;
    payment_id: number | null;
    appointment_id: number | null;
    plan_id: number | null;
    reverses_id: number | null;
    note: string | null;
    created_by: number | null;
    occurred_at: Date;
    created_at: Stamp;
}

/** An extra service beyond the treatment's price, drafted at the doctor's signature (decisions/0185). */
export interface ExtraCharges {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    treatment_id: number;
    session_id: number;
    extra_key: string;
    label: string;
    qty: number;
    unit_amount: number;
    amount: number;
    share_percent_bp: Generated<number>;
    share_fixed: Generated<number>;
    status: Generated<string>;
    ledger_id: number | null;
    note: string | null;
    decided_by: number | null;
    decided_at: NullStamp;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** One version of a clause of the clinic's contract and consent library (decisions/0187). */
export interface ContractClauses {
    id: Generated<number>;
    clinic_id: number;
    code: string;
    version: number;
    kind: string;
    title: string;
    body: string;
    condition_key: Generated<string>;
    is_active: Generated<number>;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** A payment taken as a treatment's advance before it starts (decisions/0172). */
export interface TreatmentAdvances {
    payment_id: number;
    clinic_id: number;
    patient_id: number;
    service_id: number | null;
    consent: string;
    applied_plan_id: number | null;
    applied_at: NullStamp;
    created_by: number;
    created_at: Generated<Date>;
}

/** A clinic's wording of a contract's or consent's terms, one row per version (decisions/0076). */
export interface DocumentTexts {
    id: Generated<number>;
    clinic_id: number;
    code: string;
    version: number;
    body: string;
    created_by: number | null;
    created_at: Stamp;
}

/** A page waiting for the patient's SMS code (decisions/0076); `data` sealed, `code_hash` an HMAC. */
export interface SignatureRequests {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    template: string;
    /** `sms` (a code) or `tablet` (drawn on the clinic's screen, decisions/0332). */
    method: Generated<string>;
    data: string;
    page_hash: string;
    signer_name: string;
    signer_mobile: string;
    signer_relation: string | null;
    code_hash: string;
    attempts: Generated<number>;
    status: Generated<string>;
    expires_at: Date;
    document_id: number | null;
    created_by: number | null;
    created_at: Stamp;
    signed_at: Date | null;
}

export interface LabOrders {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    lab_case_id: number | null;
    lab_code: string | null;
    service: Generated<string>;
    status: Generated<string>;
    step: string | null;
    missing: Json | null;
    notes: string | null;
    created_by: number | null;
    created_at: Stamp;
    updated_at: Stamp;
    synced_at: NullStamp;
}

/** Each ORTHO Lab state an order reached and when (migration 0307, decisions/0352). */
export interface LabOrderSteps {
    id: Generated<number>;
    clinic_id: number;
    lab_order_id: number;
    status: string;
    step: string | null;
    reached_at: Stamp;
    /** `push` (the lab's event), `sync` (the worker's read) or `clinic` (a clinic user's own call to the lab). */
    source: string;
    lab_event_id: string | null;
    created_at: Stamp;
}

/** When server-wide background work last ran (migration 0025); no clinic_id, one worker serves all. */
export interface SystemHeartbeats {
    name: string;
    beat_at: Date;
}

/**
 * The settings Ortho Core set for this server, as last applied (migration 0027, decisions/0030).
 * One row (id 1); no clinic_id, they stand in for .env values. `sealed_values` is sealed JSON.
 */
export interface CoreSettings {
    id: number;
    version: number;
    sealed_values: string;
    applied_at: Date;
}

/** The newest public edition this server has seen (migration 0317, decisions/0376); one row, id 1. */
export interface PublicUpdateState {
    id: number;
    latest_version: string | null;
    notes_url: string | null;
    checked_at: Date;
    last_error: string | null;
}

/** Nonces of Ortho Smile's signed calls, each taken once (migration 0038, decisions/0038). */
export interface SmileNonces {
    nonce: string;
    seen_at: Date;
}

/** Ortho Space signatures already used (migration 0224): each is accepted once. */
export interface SpaceSignatures {
    signature: string;
    seen_at: Date;
}

/** A program on one of the clinic's computers with a key (migration 0086, decisions/0116); `abilities` is a JSON list. */
export interface ClinicDevices {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    abilities: string;
    key_hash: string;
    created_by: number | null;
    created_at: Generated<Date>;
    last_seen_at: NullStamp;
    revoked_at: NullStamp;
}

/** An amount sent to a card reader through the bridge (migration 0086, decisions/0116). */
export interface PosRequests {
    id: Generated<number>;
    clinic_id: number;
    device_id: number;
    patient_id: number;
    amount: number;
    appointment_id: number | null;
    installment_id: number | null;
    request_key: string;
    /** pending | sent | paid | failed | cancelled | expired */
    status: Generated<string>;
    requested_by: number;
    created_at: Generated<Date>;
    picked_at: NullStamp;
    finished_at: NullStamp;
    failure: string | null;
    payment_id: number | null;
}

/** An insurer the clinic works with (migration 0087, decisions/0117). */
export interface Insurers {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    /** The contract (migration 0176, decisions/0212); `required_documents` JSON document-kind codes. */
    contract_no: string | null;
    contract_from: string | null;
    contract_until: string | null;
    required_documents: Json | null;
    /** Defaults for a new level tariff (migration 0183, decisions/0223). */
    default_over_tariff: Generated<'consent' | 'without' | 'patient_choice'>;
    default_share_percent: Generated<number>;
    /** The insurer's receivable account in the accounting export (migration 0184); null until finance sets it. */
    accounting_code: Generated<string | null>;
    /** Read by nothing since migration 0176 moved them to the insurer's «all» coverage row; kept for rollback. */
    share_percent: Generated<number>;
    ceiling_rials: number | null;
    is_active: Generated<number>;
    created_at: Generated<Date>;
}

/** One finding on one tooth (decisions/0118); never updated, so it is the tooth's history. */
export interface ToothFindings {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    tooth: number;
    state: string;
    surfaces: string | null;
    note: string | null;
    recorded_by: number | null;
    recorded_at: Generated<Date>;
}

/** A browser's picture of a patient's current chart, per view (decisions/0326): shown only while `stamp` matches the chart. */
export interface ToothChartPictures {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    view: string;
    /** SHA-256 of the chart the picture shows (toothChart.ts `chartStamp`). */
    stamp: string;
    /** Cleaned SVG, sealed. */
    picture: string;
    drawn_by: number | null;
    drawn_at: Generated<Date>;
}

/** One save of a patient's odontogram (decisions/0322): payload and pictures sealed, never changed afterwards. */
export interface ToothCharts {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    payload: string;
    picture: string | null;
    perio_picture: string | null;
    recorded_by: number | null;
    recorded_at: Generated<Date>;
}

/** One call the clinic's phone system reported (decisions/0122); kept 30 days. */
export interface IncomingCalls {
    id: Generated<number>;
    clinic_id: number;
    /** The caller-ID device that heard it; null for Telefonchy's ringing event (decisions/0142). */
    device_id: number | null;
    number: string;
    created_at: Generated<Date>;
}

/** The viewer's measurements and notes on one scan (decisions/0119); `data` is sealed JSON. */
export interface DocumentAnnotations {
    document_id: number;
    clinic_id: number;
    data: string;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

/** What an insurer's contract covers for every treatment, a category or one treatment (migration 0176, decisions/0212). */
export interface InsuranceCoverage {
    id: Generated<number>;
    clinic_id: number;
    insurer_id: number;
    target: 'all' | 'category' | 'service';
    target_id: Generated<number>;
    covered: Generated<number>;
    ceiling_percent: number | null;
    ceiling_rials: number | null;
    franchise_percent: Generated<number>;
    free_remainder: Generated<number>;
    yearly_limit: number | null;
    needs_approval: Generated<number>;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

/** An insurer's tariff for one price level of one treatment (migration 0183, decisions/0223). */
export interface InsuranceLevelTariffs {
    id: Generated<number>;
    clinic_id: number;
    insurer_id: number;
    service_id: number;
    level_key: Generated<string>;
    insurer_pays: number;
    patient_share: Generated<number>;
    over_tariff: Generated<'consent' | 'without' | 'patient_choice'>;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

/** The insurer's part of one covered treatment, owed by the insurer (migration 0178, decisions/0214). */
export interface InsuranceClaims {
    id: Generated<number>;
    clinic_id: number;
    insurer_id: number;
    patient_id: number;
    treatment_id: number;
    amount: number;
    status: Generated<'awaiting_contract' | 'open' | 'submitted' | 'closed' | 'cancelled'>;
    /** When it became owed (migration 0184); null while it waits. */
    activated_at: Generated<Date | null>;
    submitted_on: string | null;
    reference: string | null;
    shortfall: Generated<number>;
    closed_at: NullStamp;
    closed_by: number | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** Money an insurer paid on a claim; rows are only added (migration 0178). */
export interface InsuranceClaimPayments {
    id: Generated<number>;
    clinic_id: number;
    claim_id: number;
    amount: number;
    received_on: string;
    note: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** A patient's policy (migration 0087); `policy_no` is sealed. */
export interface PatientInsurance {
    /** One row per patient and insurer (migration 0184, decisions/0225). */
    id: Generated<number>;
    patient_id: number;
    clinic_id: number;
    insurer_id: number;
    policy_no: string | null;
    valid_until: string | null;
    updated_by: number | null;
    updated_at: Generated<Date>;
}

/** Data keys for sealed fields, wrapped with APP_KEY's key (migration 0093, decisions/0125). */
export interface DataKeys {
    id: string;
    wrapped: string;
    created_at: Date;
    active_from: Date;
}

// ---- desktop: edition (migration 0308) ----
/** This server's mode and id (decisions/0358): one row, id 1. */
export interface Deployment {
    id: number;
    mode: string;
    server_id: string;
    changed_at: Date;
}

/** This server's side of the primary-mirror link (decisions/0358): one row, id 1. */
export interface SyncLinkRow {
    id: number;
    role: string;
    link_id: string | null;
    peer_url: string | null;
    secret_sealed: string | null;
    pairing_code_hash: string | null;
    pairing_expires_at: Date | null;
    pairing_failures: Generated<number>;
    state: string;
    paired_at: Date | null;
    last_error: string | null;
    updated_at: Date;
}

/** A clinic of the multi-clinic cloud handed over to a desktop (decisions/0358); no row = hosted here. */
export interface ClinicHostingRow {
    clinic_id: number;
    state: string;
    handover_id: string | null;
    handover_code_hash: string | null;
    handover_expires_at: Date | null;
    handover_secret_sealed: string | null;
    desktop_key_sealed: string | null;
    mirror_url: string | null;
    mirror_code_sealed: string | null;
    moved_to_url: string | null;
    changed_at: Date;
}

// ---- desktop: local-auth (migration 0309) ----
/** A Core-linked user's offline verifier on a desktop clinic server (decisions/0359); never synced. */
export interface OfflineVerifiers {
    user_id: number;
    /** bcrypt of the password Core last accepted. */
    verifier: string;
    created_at: Date;
    expires_at: Date;
}

// ---- desktop: core-offline (migration 0310) ----
/** Core's last answer per key (decisions/0360): modules and packages on sale, kept for offline use. */
export interface CoreCache {
    cache_key: string;
    clinic_id: number | null;
    body: string;
    fetched_at: Date;
}

/** Messages to patients waiting for Core to be reachable again (decisions/0360). */
export interface CoreOutbox {
    id: Generated<number>;
    clinic_id: number;
    idempotency_key: string;
    message_sealed: string;
    status: string;
    attempts: Generated<number>;
    next_attempt_at: Date;
    last_error: string | null;
    created_at: Date;
    sent_at: Date | null;
}

// ---- desktop: sync-capture (migration 0311) ----
/** One captured row change (decisions/0361): written by the capture triggers, read and pruned by the sync push. */
export interface SyncLog {
    seq: Generated<number>;
    table_name: string;
    /** JSON object of the primary key columns (NEW, or OLD on delete). */
    pk: string;
    op: 'insert' | 'update' | 'delete';
    /** JSON object of every stored column of NEW; null on delete. */
    row_data: string | null;
    created_at: Generated<Date>;
}

// ---- desktop: sync-push (migration 0312) ----
/** One row (id 1): the primary's push checkpoint and retry schedule, or the mirror's last applied seq (decisions/0362). */
export interface SyncState {
    id: number;
    pushed_through: number;
    applied_through: number;
    last_change_at: Date | null;
    last_attempt_at: Date | null;
    last_success_at: Date | null;
    next_attempt_at: Date | null;
    failures: number;
    last_error: string | null;
}

/** Nonces of signed sync calls seen in the last 660 seconds (replay guard). */
export interface SyncNonces {
    nonce: string;
    seen_at: Date;
}

// ---- desktop: sync-files (migration 0313) ----
/** A stored file waiting to be copied to the cloud mirror (migration 0313, decisions/0363). */
export interface SyncFileQueue {
    /** Relative to STORAGE_DIR, posix slashes. */
    path: string;
    /** Sealed bytes on disk. */
    size: number;
    /** 0 normal, 1 large imaging (sent after every normal file). */
    priority: Generated<number>;
    queued_at: Date;
    sent_bytes: Generated<number>;
    attempts: Generated<number>;
    next_attempt_at: Date | null;
    sent_at: Date | null;
    last_error: string | null;
}

// ---- desktop: commands (migration 0314) ----
/** A command queued on a mirror for the clinic server (decisions/0365); mirror-local, never synced. */
export interface SyncCommands {
    id: string;
    clinic_id: number;
    type: string;
    payload_sealed: string;
    idempotency_key: string;
    actor: string;
    status: string;
    file_path: string | null;
    created_at: Date;
    taken_at: Date | null;
}
/** The clinic server's outcome of one command; captured, so it reaches the mirror by the change sync. */
export interface SyncCommandResults {
    command_id: string;
    clinic_id: number;
    type: string;
    status: string;
    result: string | null;
    reason: string | null;
    applied_at: Date;
}

// ---- desktop: activate-cloud (migration 0315) ----
/** Where the first full copy to the cloud mirror is (decisions/0366): one row, id 1. */
export interface SyncSnapshot {
    id: number;
    /** idle | tables | done (decisions/0366) */
    phase: string;
    /** `sync_log` seq when the copy started; the change push resumes after it. */
    start_seq: Generated<number>;
    table_name: string | null;
    /** JSON object of the primary key of the last row sent (keyset paging). */
    after_pk: string | null;
    tables_done: Generated<number>;
    tables_total: Generated<number>;
    rows_sent: Generated<number>;
    started_at: Date | null;
    finished_at: Date | null;
    last_error: string | null;
}

// ---- desktop: windows-backup (migration 0316) ----
/** Where and when this server backs itself up (migration 0316, decisions/0369); one row, id 1. */
export interface DesktopBackupConfig {
    id: number;
    folder: string | null;
    keep_days: Generated<number>;
    hour: Generated<number>;
    updated_at: Date;
}

/** One backup run (migration 0316, decisions/0369): reason schedule|manual|update, status running|ok|failed. */
export interface DesktopBackupRuns {
    id: Generated<number>;
    reason: string;
    status: string;
    folder: string;
    dump_file: string | null;
    dump_bytes: number | null;
    files_copied: Generated<number>;
    error: string | null;
    started_at: Date;
    finished_at: Date | null;
}

/** «ادامه با درمان دیگر» (migration 0279, decisions/0313): a referral to a colleague or another clinic from a session. */
export interface TreatmentReferrals {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    from_treatment_id: number;
    session_id: number | null;
    from_staff_id: number | null;
    service_id: number | null;
    what: string;
    teeth: Json | null;
    /** colleague | external */
    to_kind: string;
    to_staff_id: number | null;
    to_name: string | null;
    row_id: number | null;
    returns: Generated<number>;
    note: string | null;
    /** open | done | cancelled */
    status: Generated<string>;
    closed_at: NullStamp;
    closed_by: number | null;
    created_by: number | null;
    created_at: Stamp;
}

/** The clinic's own bank accounts (migration 0285, decisions/0327): where received cheques are deposited. */
export interface BankAccounts {
    id: Generated<number>;
    clinic_id: number;
    title: string;
    bank: string;
    branch: string | null;
    account_no: string | null;
    iban: string | null;
    is_active: Generated<number>;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** One paper cheque, received (`in`) or issued (`out`) (migration 0285, decisions/0327); rials. */
export interface Cheques {
    id: Generated<number>;
    clinic_id: number;
    direction: 'in' | 'out';
    status: string;
    sayad_id: string | null;
    serial: string | null;
    bank: string;
    branch: string | null;
    drawer: string | null;
    amount: number;
    due_on: string;
    patient_id: number | null;
    bank_account_id: number | null;
    /** The chequebook an issued cheque's leaf is from (migration 0287, decisions/0329). */
    chequebook_id: Generated<number | null>;
    /** Who the cheque was passed on to (migration 0286, decisions/0328): 'lab' | 'supplier' | 'other', or none. */
    payee_kind: Generated<string | null>;
    payee_lab_id: Generated<number | null>;
    payee_supplier_id: Generated<number | null>;
    payee_name: Generated<string | null>;
    sayad_registered: Generated<number>;
    note: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** A form the clinic built (migration 0288, decisions/0331); `fields` is JSON of shared/forms.ts's FormField[]. */
export interface ClinicForms {
    id: Generated<number>;
    clinic_id: number;
    title: string;
    intro: string | null;
    fields: string;
    is_active: Generated<number>;
    created_by: number | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** A patient's copy of a clinic form (migration 0288): the questions as asked, the sealed answers once filled. */
/** «باشگاه بیماران» per clinic (decisions/0335): on or off, since when, points per event and levels (JSON). */
export interface ClubSettings {
    clinic_id: number;
    enabled: Generated<number>;
    enabled_at: Date | null;
    points: string;
    levels: string;
    updated_by: number | null;
    updated_at: Stamp;
}

/** What club points buy (decisions/0335): `discount` (amount in rials) or `service` (given free). */
export interface ClubRewards {
    id: Generated<number>;
    clinic_id: number;
    title: string;
    cost: number;
    kind: string;
    amount: number | null;
    is_active: Generated<number>;
    created_at: Stamp;
}

/** The club's points ledger (decisions/0335): one row per earning, spending or refund, `subject` once per clinic. */
/** «حضور و غیاب» of a clinic (migration 0292, decisions/0336); `networks` is JSON. */
export interface AttendanceSettings {
    clinic_id: number;
    enabled: Generated<number>;
    source: Generated<string>;
    networks: string;
    grace_min: Generated<number>;
    /** The day attendance was first switched on (a DATE string). */
    started_on: string | null;
    /** Finto's web-service token, sealed. */
    finto_token: string | null;
    finto_synced_at: Date | null;
    finto_error: string | null;
    updated_by: number | null;
    updated_at: Generated<Date>;
}
/** Who a device's user number, or a Finto person id, is (decisions/0336). */
export interface AttendancePeople {
    clinic_id: number;
    source: string;
    device_user: string;
    name: string | null;
    staff_id: number | null;
    updated_by: number | null;
    updated_at: Generated<Date>;
}
/** One clock-in or out (decisions/0336); voided, never deleted. */
export interface AttendancePunches {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number | null;
    device_user: string | null;
    at: Date;
    source: string;
    ref: string;
    reason: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
    voided_at: Date | null;
    voided_by: number | null;
    void_reason: string | null;
}
/** The year's legal payroll rates of a clinic (decisions/0337). */
export interface PayrollSettings {
    clinic_id: number;
    child_allowance: Generated<number>;
    /** Per mille: 70 is 7%. */
    worker_insurance_pm: Generated<number>;
    employer_insurance_pm: Generated<number>;
    /** Per cent: 140 is 1.4×. */
    overtime_factor_pc: Generated<number>;
    month_hours: Generated<number>;
    eidi_days: Generated<number>;
    eidi_cap: number | null;
    eidi_tax_free: number | null;
    sanavat_days: Generated<number>;
    tax_brackets: string;
    updated_by: number | null;
    updated_at: Generated<Date>;
}
/** A colleague's pay contract (decisions/0337); rials. */
export interface PayrollContracts {
    clinic_id: number;
    staff_id: number;
    pay_kind: Generated<string>;
    base: Generated<number>;
    housing: Generated<number>;
    groceries: Generated<number>;
    other_allowance: Generated<number>;
    children: Generated<number>;
    insured: Generated<number>;
    updated_by: number | null;
    updated_at: Generated<Date>;
}
/** An advance or a loan to a colleague (decisions/0337). */
export interface PayrollAdvances {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    kind: string;
    amount: number;
    installments: Generated<number>;
    given_on: string;
    method: Generated<string>;
    note: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
    voided_at: Date | null;
    voided_by: number | null;
}
/** A colleague's payslip for a Persian month (decisions/0337). */
export interface Payslips {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    month: string;
    status: Generated<string>;
    /** The payslip's lines as computed (JSON). */
    items: string;
    attendance: string;
    gross: Generated<number>;
    deductions: Generated<number>;
    net: Generated<number>;
    employer_insurance: Generated<number>;
    created_by: number | null;
    created_at: Generated<Date>;
    finalized_at: Date | null;
    finalized_by: number | null;
    paid_at: Date | null;
    paid_by: number | null;
    paid_method: string | null;
}
/** What a payslip took back of an advance or loan (decisions/0337). */
export interface PayslipRepayments {
    clinic_id: number;
    payslip_id: number;
    advance_id: number;
    amount: number;
}
/** A person's capture from a periapical sensor for one patient on one bridge device (decisions/0338). */
export interface CaptureSessions {
    id: Generated<number>;
    clinic_id: number;
    device_id: number;
    patient_id: number;
    kind: string;
    started_by: number;
    started_at: Generated<Date>;
    last_at: Generated<Date>;
    closed_at: Date | null;
}
/** Finto's daily timesheet of one person (decisions/0336); minutes. */
export interface AttendanceDays {
    clinic_id: number;
    staff_id: number;
    day: string;
    expected_min: number;
    worked_min: number;
    short_min: number;
    overtime_min: number;
    leave_min: number;
    absent: number;
    holiday: number;
    synced_at: Generated<Date>;
}
export interface ClubPoints {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    delta: number;
    subject: string;
    detail: string;
    reward_id: number | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** The clinic's drugs for «نسخهٔ دارو» (decisions/0334): the dose and amount it usually writes. */
export interface ClinicDrugs {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    dose: string | null;
    amount: string | null;
    is_active: Generated<number>;
    created_at: Stamp;
    updated_at: Stamp;
}

/** A prescription a doctor issued (decisions/0334); `items` and `note` sealed, the page in `documents`. */
export interface Prescriptions {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    staff_id: number;
    items: string;
    document_id: number | null;
    created_by: number | null;
    created_at: Stamp;
}

export interface PatientForms {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    form_id: number;
    title: string;
    intro: string | null;
    fields: string;
    answers: string | null;
    filled_at: Date | null;
    filled_via: string | null;
    expires_at: Date | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** One of the clinic's chequebooks (migration 0287, decisions/0329): `sheets` leaves numbered from `first_serial`. */
export interface Chequebooks {
    id: Generated<number>;
    clinic_id: number;
    bank_account_id: number;
    series: string | null;
    first_serial: number;
    sheets: number;
    is_active: Generated<number>;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** A step in a cheque's life (migration 0285, decisions/0327); `data` is JSON text. */
export interface ChequeEvents {
    id: Generated<number>;
    clinic_id: number;
    cheque_id: number;
    kind: string;
    note: string | null;
    data: string | null;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** One entry of the clinic's or a doctor's «دانشنامه» (decisions/0340); `doctor_id` null is the clinic's book. */
export interface KnowledgeItems {
    id: Generated<number>;
    clinic_id: number;
    doctor_id: number | null;
    /** 'must' | 'must_not' (a line of the «باید و نباید» card) | 'note'. */
    kind: string;
    title: string;
    why: string | null;
    body: string | null;
    link_url: string | null;
    material_kind_id: number | null;
    service_id: number | null;
    is_essential: Generated<number>;
    /** Goes up when the content changes; a read of an older version asks for a new confirmation. */
    version: Generated<number>;
    is_active: Generated<number>;
    created_by: number | null;
    updated_by: number | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** A sealed picture or PDF kept with a «دانشنامه» entry (decisions/0340). */
export interface KnowledgeFiles {
    id: Generated<number>;
    clinic_id: number;
    item_id: number;
    path: string;
    mime: string;
    size: number;
    name: string;
    created_by: number | null;
    created_at: Generated<Date>;
}

/** A report saved from «گزارش‌ساز» (migration 0300, decisions/0345); `definition` is checked on every read. */
export interface SavedReports {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    name: string;
    shared: Generated<number>;
    definition: Json;
    created_at: Stamp;
    updated_at: Stamp;
}

/** A report pinned to a person's «خانه» (migration 0301, decisions/0345): a ready key or a saved id. */
/** «ارسال لینک پرداخت» (migration 0306, decisions/0351): one link a patient pays their balance with; rials. */
export interface PaymentLinks {
    id: Generated<number>;
    clinic_id: number;
    patient_id: number;
    amount: number;
    /** open, paid or cancelled; expired and opened are read from the dates. */
    status: Generated<string>;
    /** app, auto, sms or none; null while it is being sent. */
    channel: string | null;
    notice_id: number | null;
    expires_at: Stamp;
    opened_at: NullStamp;
    paid_at: NullStamp;
    payment_id: number | null;
    created_by: number;
    cancelled_by: number | null;
    cancelled_at: NullStamp;
    created_at: Stamp;
}

export interface DashboardPins {
    id: Generated<number>;
    clinic_id: number;
    staff_id: number;
    report_key: string | null;
    saved_report_id: number | null;
    /** figure | chart */
    display: Generated<string>;
    sort: Generated<number>;
    created_at: Stamp;
}

/** Who confirmed a «دانشنامه» entry, at which version (decisions/0340). */
export interface KnowledgeReads {
    clinic_id: number;
    item_id: number;
    staff_id: number;
    version: number;
    read_at: Generated<Date>;
}

/** An assistant working with a doctor, set by the manager (decisions/0340); ended rows are kept. */
export interface AssistantAssignments {
    id: Generated<number>;
    clinic_id: number;
    doctor_id: number;
    assistant_id: number;
    assigned_by: number | null;
    started_at: Generated<Date>;
    ended_at: Date | null;
    ended_by: number | null;
    /** Generated: one open assignment per doctor and assistant. */
    open_pair: Generated<string | null>;
}

/** A clinic's backup settings (decisions/0342, migration 0298); NULL numbers mean the server's defaults. */
export interface BackupSettings {
    clinic_id: number;
    enabled: Generated<number>;
    hour: number | null;
    keep_daily: number | null;
    keep_weekly: number | null;
    keep_monthly: number | null;
    key_id: string | null;
    /** The clinic's backup key sealed with APP_KEY. */
    sealed_key: string | null;
    key_created_at: NullStamp;
    key_shown_at: NullStamp;
    recovery_copy: Generated<number>;
    alert_sent_at: NullStamp;
    /** The weekly restore test (decisions/0346, migration 0302): when, whether every place passed, its verdicts (JSON). */
    restore_test_at: NullStamp;
    restore_test_ok: number | null;
    restore_test_results: Json | null;
    restore_alert_sent_at: NullStamp;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** A saved choice for a filtered backup with its optional schedule (decisions/0346, migration 0302). */
export interface BackupFilters {
    id: Generated<number>;
    clinic_id: number;
    name: string;
    /** JSON of a FilteredChoice (domain/backup/filtered.ts). */
    choice: string;
    /** none | daily | weekly. */
    schedule: Generated<string>;
    last_run_at: NullStamp;
    created_by: number | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** A place a clinic's backups go (decisions/0342): core | s3 | sftp | folder, its fields sealed. */
export interface BackupDestinations {
    id: Generated<number>;
    clinic_id: number;
    kind: string;
    label: string;
    sealed_config: string;
    enabled: Generated<number>;
    last_check_at: NullStamp;
    last_check_ok: number | null;
    last_check_error: string | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

/** One backup run (decisions/0342). `results` is JSON, one entry per destination. */
export interface BackupRuns {
    id: Generated<number>;
    clinic_id: number;
    kind: Generated<string>;
    filters: Json | null;
    /** The saved filter a run came from (decisions/0346), else null. */
    filter_id: number | null;
    trigger: string;
    status: string;
    snapshot: string | null;
    started_by: number | null;
    started_at: Generated<Date>;
    finished_at: NullStamp;
    bytes: Generated<number>;
    objects_new: Generated<number>;
    objects_total: Generated<number>;
    results: Json | null;
    error: string | null;
}

/** A snapshot written to one destination (decisions/0342, migration 0299). */
export interface BackupSnapshots {
    id: Generated<number>;
    clinic_id: number;
    run_id: number;
    dest_ref: string;
    snapshot: string;
    kind: Generated<string>;
    manifest_sha256: string;
    bytes: Generated<number>;
    created_at: Stamp;
    verified_at: NullStamp;
    pruned_at: NullStamp;
}

/** An encrypted file object at a destination and the stretch of snapshots that name it (decisions/0342). */
export interface BackupObjects {
    clinic_id: number;
    dest_ref: string;
    object_id: string;
    size: number;
    first_ref_at: Stamp;
    last_ref_at: Stamp;
}

/** A stored file's plain SHA-256 by its storage path (decisions/0342). */
export interface BackupStoredFiles {
    clinic_id: number;
    path: string;
    sha256: string;
    size: number;
    mime: string | null;
}

export interface DB {
    bank_accounts: BankAccounts;
    chequebooks: Chequebooks;
    clinic_forms: ClinicForms;
    cheques: Cheques;
    patient_forms: PatientForms;
    clinic_drugs: ClinicDrugs;
    club_settings: ClubSettings;
    club_rewards: ClubRewards;
    club_points: ClubPoints;
    attendance_settings: AttendanceSettings;
    attendance_people: AttendancePeople;
    attendance_punches: AttendancePunches;
    attendance_days: AttendanceDays;
    payroll_settings: PayrollSettings;
    payroll_contracts: PayrollContracts;
    payroll_advances: PayrollAdvances;
    payslips: Payslips;
    payslip_repayments: PayslipRepayments;
    capture_sessions: CaptureSessions;
    prescriptions: Prescriptions;
    cheque_events: ChequeEvents;
    telephony_settings: TelephonySettings;
    phone_calls: PhoneCalls;
    data_keys: DataKeys;
    insurance_coverage: InsuranceCoverage;
    insurance_level_tariffs: InsuranceLevelTariffs;
    insurance_claims: InsuranceClaims;
    insurance_claim_payments: InsuranceClaimPayments;
    system_heartbeats: SystemHeartbeats;
    smile_nonces: SmileNonces;
    public_update_state: PublicUpdateState;
    space_signatures: SpaceSignatures;
    core_settings: CoreSettings;
    web_sessions: WebSessions;
    users: Users;
    otp_codes: OtpCodes;
    login_links: LoginLinks;
    clinics: Clinics;
    clinic_images: ClinicImages;
    clinic_appearance: ClinicAppearance;
    colleague_doctors: ColleagueDoctors;
    app_usage: AppUsage;
    app_usage_bills: AppUsageBills;
    instruction_templates: InstructionTemplates;
    leads: Leads;
    lead_reasons: LeadReasons;
    lead_sources: LeadSources;
    lead_campaigns: LeadCampaigns;
    message_templates: MessageTemplates;
    crm_messages: CrmMessages;
    lead_services: LeadServices;
    external_visits: ExternalVisits;
    lead_tags: LeadTags;
    patient_tags: PatientTags;
    lead_notes: LeadNotes;
    patient_instructions: PatientInstructions;
    stage_instructions: StageInstructions;
    treatment_advice: TreatmentAdvice;
    visit_advice: VisitAdvice;
    session_advice: SessionAdvice;
    clinic_setup_marks: ClinicSetupMarks;
    clinic_lab_links: ClinicLabLinks;
    clinic_subscriptions: ClinicSubscriptions;
    appointment_reminders: AppointmentReminders;
    patient_notices: PatientNotices;
    service_consultations: ServiceConsultations;
    import_batches: ImportBatches;
    waitlist_entries: WaitlistEntries;
    waitlist_openings: WaitlistOpenings;
    waitlist_offers: WaitlistOffers;
    staff: Staff;
    clinic_role_permissions: ClinicRolePermissions;
    staff_permissions: StaffPermissions;
    resources: Resources;
    visits: Visits;
    unit_assignments: UnitAssignments;
    queue_calls: QueueCalls;
    clinical_sessions: ClinicalSessions;
    clinical_actions: ClinicalActions;
    clinical_session_amendments: ClinicalSessionAmendments;
    action_catalogues: ActionCatalogues;
    clinical_preferences: ClinicalPreferences;
    working_hours: WorkingHours;
    clinician_types: ClinicianTypes;
    schedule_blocks: ScheduleBlocks;
    patients: Patients;
    guardians: Guardians;
    documents: Documents;
    document_kinds: DocumentKinds;
    document_requests: DocumentRequests;
    cover_sheets: CoverSheets;
    inbox_files: InboxFiles;
    policy_values: PolicyValues;
    process_definitions: ProcessDefinitions;
    process_versions: ProcessVersions;
    services: Services;
    service_categories: ServiceCategories;
    contract_layers: ContractLayers;
    service_versions: ServiceVersions;
    appointment_types: AppointmentTypes;
    capacity_rules: CapacityRules;
    patient_treatments: PatientTreatments;
    treatment_bundles: TreatmentBundles;
    treatment_plan_rows: TreatmentPlanRows;
    treatment_referrals: TreatmentReferrals;
    plan_proposals: PlanProposals;
    plan_templates: PlanTemplates;
    treatment_team: TreatmentTeam;
    dental_labs: DentalLabs;
    dental_lab_prices: DentalLabPrices;
    lab_jobs: LabJobs;
    lab_job_events: LabJobEvents;
    lab_ledger: LabLedger;
    lab_invoices: LabInvoices;
    lab_invoice_jobs: LabInvoiceJobs;
    lab_job_orders: LabJobOrders;
    treatment_offers: TreatmentOffers;
    extra_charges: ExtraCharges;
    contract_clauses: ContractClauses;
    treatment_advances: TreatmentAdvances;
    process_instances: ProcessInstances;
    stage_instances: StageInstances;
    process_events: ProcessEvents;
    process_timers: ProcessTimers;
    appointments: Appointments;
    appointment_events: AppointmentEvents;
    booking_days: BookingDays;
    tasks: Tasks;
    task_checklist_items: TaskChecklistItems;
    task_series: TaskSeries;
    task_data_checks: TaskDataChecks;
    treatment_condition_defaults: TreatmentConditionDefaults;
    task_notes: TaskNotes;
    staff_absences: StaffAbsences;
    task_files: TaskFiles;
    automation_rules: AutomationRules;
    automation_runs: AutomationRuns;
    audit_logs: AuditLogs;
    till_closures: TillClosures;
    incentive_rules: IncentiveRules;
    incentive_citations: IncentiveCitations;
    incentive_suggestions: IncentiveSuggestions;
    earning_rules: EarningRules;
    earning_settlements: EarningSettlements;
    doctor_contracts: DoctorContracts;
    doctor_advances: DoctorAdvances;
    doctor_advance_repayments: DoctorAdvanceRepayments;
    earning_payments: EarningPayments;
    treatment_fee_rules: TreatmentFeeRules;
    completion_marks: CompletionMarks;
    completion_nudges: CompletionNudges;
    notification_rules: NotificationRules;
    notifications: Notifications;
    intake_forms: IntakeForms;
    retention_plans: RetentionPlans;
    retention_checks: RetentionChecks;
    surveys: Surveys;
    clinic_devices: ClinicDevices;
    pos_requests: PosRequests;
    insurers: Insurers;
    patient_insurance: PatientInsurance;
    tooth_findings: ToothFindings;
    tooth_charts: ToothCharts;
    tooth_chart_pictures: ToothChartPictures;
    document_annotations: DocumentAnnotations;
    incoming_calls: IncomingCalls;
    letter_templates: LetterTemplates;
    inventory_locations: InventoryLocations;
    inventory_items: InventoryItems;
    material_kinds: MaterialKinds;
    material_defaults: MaterialDefaults;
    session_material_picks: SessionMaterialPicks;
    inventory_barcodes: InventoryBarcodes;
    suppliers: Suppliers;
    purchases: Purchases;
    purchase_lines: PurchaseLines;
    stock_moves: StockMoves;
    usage_rules: UsageRules;
    session_usage_extras: SessionUsageExtras;
    stock_counts: StockCounts;
    stock_count_lines: StockCountLines;
    letters: Letters;
    letter_codes: LetterCodes;
    medical_items: MedicalItems;
    patient_medical: PatientMedical;
    payments: Payments;
    lab_orders: LabOrders;
    lab_order_steps: LabOrderSteps;
    payment_plans: PaymentPlans;
    plan_installments: PlanInstallments;
    patient_ledger: PatientLedger;
    patient_invoices: PatientInvoices;
    request_keys: RequestKeys;
    domain_events: DomainEvents;
    policy_history: PolicyHistory;
    event_deliveries: EventDeliveries;
    document_texts: DocumentTexts;
    signature_requests: SignatureRequests;
    knowledge_items: KnowledgeItems;
    knowledge_files: KnowledgeFiles;
    knowledge_reads: KnowledgeReads;
    saved_reports: SavedReports;
    dashboard_pins: DashboardPins;
    payment_links: PaymentLinks;
    assistant_assignments: AssistantAssignments;
    backup_settings: BackupSettings;
    backup_destinations: BackupDestinations;
    backup_runs: BackupRuns;
    backup_snapshots: BackupSnapshots;
    backup_objects: BackupObjects;
    backup_stored_files: BackupStoredFiles;
    backup_filters: BackupFilters;
    // ---- desktop: edition (migration 0308) ----
    deployment: Deployment;
    sync_link: SyncLinkRow;
    clinic_hosting: ClinicHostingRow;
    // ---- desktop: local-auth (migration 0309) ----
    offline_verifiers: OfflineVerifiers;
    // ---- desktop: core-offline (migration 0310) ----
    core_cache: CoreCache;
    core_outbox: CoreOutbox;
    // ---- desktop: sync-capture (migration 0311) ----
    sync_log: SyncLog;
    // ---- desktop: sync-push (migration 0312) ----
    sync_state: SyncState;
    sync_nonces: SyncNonces;
    // ---- desktop: sync-files (migration 0313) ----
    sync_file_queue: SyncFileQueue;
    // ---- desktop: commands (migration 0314) ----
    sync_commands: SyncCommands;
    sync_command_results: SyncCommandResults;
    // ---- desktop: activate-cloud (migration 0315) ----
    sync_snapshot: SyncSnapshot;
    // ---- desktop: windows-backup (migration 0316) ----
    desktop_backup_config: DesktopBackupConfig;
    desktop_backup_runs: DesktopBackupRuns;
}
