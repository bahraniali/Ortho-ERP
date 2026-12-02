-- Foundation: accounts, clinics (every clinic table carries clinic_id), patients, services,
-- BPMS, policies, scheduling, tasks and audit. All instants are UTC; DATE columns are clinic-local days.

CREATE TABLE IF NOT EXISTS web_sessions (
    session_id VARCHAR(128) NOT NULL PRIMARY KEY,
    expires INT UNSIGNED NOT NULL,
    data MEDIUMTEXT NULL,
    KEY web_sessions_expires (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    mobile VARCHAR(11) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    is_platform_admin TINYINT(1) NOT NULL DEFAULT 0,
    -- Ortho Platform account (OIDC subject), for single sign-on after the MVP.
    platform_sub VARCHAR(190) NULL,
    last_login_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY users_mobile (mobile),
    UNIQUE KEY users_platform_sub (platform_sub)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS otp_codes (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    mobile VARCHAR(11) NOT NULL,
    code_hash VARCHAR(100) NOT NULL,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    expires_at TIMESTAMP NOT NULL,
    consumed_at TIMESTAMP NULL,
    ip VARCHAR(45) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY otp_codes_mobile (mobile, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS clinics (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    phone VARCHAR(30) NULL,
    city VARCHAR(80) NULL,
    address VARCHAR(500) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A person's job in one clinic. One account can work in several clinics.
CREATE TABLE IF NOT EXISTS staff (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    role VARCHAR(24) NOT NULL,
    title VARCHAR(120) NULL,
    is_clinician TINYINT(1) NOT NULL DEFAULT 0,
    color VARCHAR(9) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY staff_clinic_user (clinic_id, user_id),
    KEY staff_user (user_id),
    CONSTRAINT staff_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT staff_user_fk FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS resources (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    kind VARCHAR(16) NOT NULL,
    name VARCHAR(80) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    sort SMALLINT NOT NULL DEFAULT 0,
    KEY resources_clinic (clinic_id),
    CONSTRAINT resources_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Weekly hours of a clinician or a resource. weekday: 0 = Sunday … 6 = Saturday.
CREATE TABLE IF NOT EXISTS working_hours (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    owner_type VARCHAR(10) NOT NULL,
    owner_id INT UNSIGNED NOT NULL,
    weekday TINYINT UNSIGNED NOT NULL,
    start_min SMALLINT UNSIGNED NOT NULL,
    end_min SMALLINT UNSIGNED NOT NULL,
    KEY working_hours_owner (clinic_id, owner_type, owner_id, weekday)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Leave, holidays and blackouts. owner_type 'clinic' closes the whole clinic.
CREATE TABLE IF NOT EXISTS schedule_blocks (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    owner_type VARCHAR(10) NOT NULL,
    owner_id INT UNSIGNED NULL,
    starts_at DATETIME NOT NULL,
    ends_at DATETIME NOT NULL,
    reason VARCHAR(200) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY schedule_blocks_range (clinic_id, starts_at, ends_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS patients (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    first_name VARCHAR(80) NOT NULL,
    last_name VARCHAR(80) NOT NULL,
    mobile VARCHAR(11) NULL,
    national_code VARCHAR(10) NULL,
    birth_date DATE NULL,
    gender VARCHAR(8) NULL,
    medical_alerts TEXT NULL,
    notes TEXT NULL,
    lab_patient_ref VARCHAR(64) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY patients_name (clinic_id, last_name, first_name),
    KEY patients_mobile (clinic_id, mobile),
    UNIQUE KEY patients_national_code (clinic_id, national_code),
    CONSTRAINT patients_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS guardians (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    mobile VARCHAR(11) NOT NULL,
    relation VARCHAR(30) NULL,
    can_book TINYINT(1) NOT NULL DEFAULT 1,
    can_pay TINYINT(1) NOT NULL DEFAULT 1,
    KEY guardians_patient (patient_id),
    CONSTRAINT guardians_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Document records (OPG, photos, consent…). File upload arrives with the documents step;
-- the record already counts for prerequisites (a clinician can mark a document as received).
CREATE TABLE IF NOT EXISTS documents (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    kind VARCHAR(24) NOT NULL,
    title VARCHAR(150) NULL,
    file_path VARCHAR(255) NULL,
    taken_on DATE NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY documents_patient (patient_id, kind),
    CONSTRAINT documents_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per-clinic choices. scope 'clinic' uses scope_id 0; 'service' and 'appointment_type' override it.
CREATE TABLE IF NOT EXISTS policy_values (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    scope VARCHAR(20) NOT NULL,
    scope_id INT UNSIGNED NOT NULL DEFAULT 0,
    `key` VARCHAR(64) NOT NULL,
    value JSON NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY policy_values_scope_key (clinic_id, scope, scope_id, `key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS process_definitions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    code VARCHAR(40) NOT NULL,
    name VARCHAR(120) NOT NULL,
    summary VARCHAR(300) NULL,
    current_version_id INT UNSIGNED NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY process_definitions_code (clinic_id, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Only drafts change. Published versions are frozen; instances stay on the version they started with.
CREATE TABLE IF NOT EXISTS process_versions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    process_id INT UNSIGNED NOT NULL,
    version_no SMALLINT UNSIGNED NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'draft',
    graph JSON NOT NULL,
    created_by INT UNSIGNED NULL,
    published_by INT UNSIGNED NULL,
    published_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY process_versions_no (process_id, version_no),
    CONSTRAINT process_versions_process_fk FOREIGN KEY (process_id) REFERENCES process_definitions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS services (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    code VARCHAR(40) NOT NULL,
    name VARCHAR(120) NOT NULL,
    category VARCHAR(24) NOT NULL DEFAULT 'ortho',
    summary VARCHAR(300) NULL,
    current_version_id INT UNSIGNED NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    sort SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY services_code (clinic_id, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS service_versions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    service_id INT UNSIGNED NOT NULL,
    version_no SMALLINT UNSIGNED NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'draft',
    definition JSON NOT NULL,
    created_by INT UNSIGNED NULL,
    published_by INT UNSIGNED NULL,
    published_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY service_versions_no (service_id, version_no),
    CONSTRAINT service_versions_service_fk FOREIGN KEY (service_id) REFERENCES services (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS appointment_types (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    code VARCHAR(40) NOT NULL,
    name VARCHAR(80) NOT NULL,
    duration_min SMALLINT UNSIGNED NOT NULL,
    buffer_min SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    needs_clinician TINYINT(1) NOT NULL DEFAULT 1,
    resource_kind VARCHAR(16) NULL,
    self_bookable TINYINT(1) NOT NULL DEFAULT 0,
    is_heavy TINYINT(1) NOT NULL DEFAULT 0,
    color VARCHAR(9) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    sort SMALLINT NOT NULL DEFAULT 0,
    UNIQUE KEY appointment_types_code (clinic_id, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- kind: max_per_day | max_per_session (morning / afternoon) | max_consecutive_heavy.
CREATE TABLE IF NOT EXISTS capacity_rules (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    kind VARCHAR(24) NOT NULL,
    appointment_type_id INT UNSIGNED NULL,
    clinician_id INT UNSIGNED NULL,
    max_count SMALLINT UNSIGNED NOT NULL,
    KEY capacity_rules_clinic (clinic_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS patient_treatments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    service_id INT UNSIGNED NOT NULL,
    service_version_id INT UNSIGNED NOT NULL,
    clinician_id INT UNSIGNED NULL,
    form_data JSON NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'active',
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at TIMESTAMP NULL,
    created_by INT UNSIGNED NULL,
    KEY patient_treatments_patient (patient_id),
    CONSTRAINT patient_treatments_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id),
    CONSTRAINT patient_treatments_version_fk FOREIGN KEY (service_version_id) REFERENCES service_versions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS process_instances (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    process_version_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NULL,
    treatment_id INT UNSIGNED NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'active',
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at TIMESTAMP NULL,
    migrated_from_version_id INT UNSIGNED NULL,
    KEY process_instances_patient (patient_id),
    KEY process_instances_version (process_version_id, status),
    CONSTRAINT process_instances_version_fk FOREIGN KEY (process_version_id) REFERENCES process_versions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per visit of a stage; a repeating stage gets a new row (iteration) each time.
CREATE TABLE IF NOT EXISTS stage_instances (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    instance_id INT UNSIGNED NOT NULL,
    stage_key VARCHAR(40) NOT NULL,
    iteration SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    status VARCHAR(12) NOT NULL DEFAULT 'active',
    assignee_role VARCHAR(24) NULL,
    due_at TIMESTAMP NULL,
    window_from DATE NULL,
    window_to DATE NULL,
    activated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP NULL,
    completed_by INT UNSIGNED NULL,
    outcome_key VARCHAR(40) NULL,
    data JSON NULL,
    override_reason VARCHAR(300) NULL,
    override_by INT UNSIGNED NULL,
    KEY stage_instances_instance (instance_id, stage_key),
    KEY stage_instances_open (clinic_id, status, assignee_role),
    CONSTRAINT stage_instances_instance_fk FOREIGN KEY (instance_id) REFERENCES process_instances (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS process_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    instance_id INT UNSIGNED NOT NULL,
    stage_instance_id INT UNSIGNED NULL,
    type VARCHAR(32) NOT NULL,
    data JSON NULL,
    actor_user_id INT UNSIGNED NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY process_events_instance (instance_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS process_timers (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    instance_id INT UNSIGNED NOT NULL,
    stage_instance_id INT UNSIGNED NOT NULL,
    fire_at TIMESTAMP NOT NULL,
    timer_key VARCHAR(40) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'pending',
    fired_at TIMESTAMP NULL,
    KEY process_timers_due (status, fire_at),
    KEY process_timers_stage (stage_instance_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS appointments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    stage_instance_id INT UNSIGNED NULL,
    appointment_type_id INT UNSIGNED NOT NULL,
    clinician_id INT UNSIGNED NULL,
    resource_id INT UNSIGNED NULL,
    day DATE NOT NULL,
    starts_at DATETIME NOT NULL,
    ends_at DATETIME NOT NULL,
    status VARCHAR(24) NOT NULL,
    source VARCHAR(12) NOT NULL DEFAULT 'staff',
    hold_expires_at DATETIME NULL,
    payment_due_at DATETIME NULL,
    rescheduled_from_id INT UNSIGNED NULL,
    note VARCHAR(500) NULL,
    override_reason VARCHAR(300) NULL,
    idempotency_key VARCHAR(64) NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY appointments_day (clinic_id, day, status),
    KEY appointments_patient (patient_id, starts_at),
    KEY appointments_stage (stage_instance_id),
    UNIQUE KEY appointments_idempotency (clinic_id, idempotency_key),
    CONSTRAINT appointments_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id),
    CONSTRAINT appointments_type_fk FOREIGN KEY (appointment_type_id) REFERENCES appointment_types (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS appointment_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    appointment_id INT UNSIGNED NOT NULL,
    from_status VARCHAR(24) NULL,
    to_status VARCHAR(24) NOT NULL,
    reason VARCHAR(300) NULL,
    actor_user_id INT UNSIGNED NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY appointment_events_appointment (appointment_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Lock rows: every booking change takes the (clinic, day) row FOR UPDATE first, so capacity is
-- checked and written by one transaction at a time per clinic day.
CREATE TABLE IF NOT EXISTS booking_days (
    clinic_id INT UNSIGNED NOT NULL,
    day DATE NOT NULL,
    PRIMARY KEY (clinic_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tasks (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    title VARCHAR(200) NOT NULL,
    body TEXT NULL,
    patient_id INT UNSIGNED NULL,
    stage_instance_id INT UNSIGNED NULL,
    assignee_role VARCHAR(24) NULL,
    assignee_staff_id INT UNSIGNED NULL,
    due_at TIMESTAMP NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'open',
    source VARCHAR(12) NOT NULL DEFAULT 'manual',
    created_by INT UNSIGNED NULL,
    done_by INT UNSIGNED NULL,
    done_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY tasks_open (clinic_id, status, due_at),
    KEY tasks_patient (patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NULL,
    user_id INT UNSIGNED NULL,
    action VARCHAR(64) NOT NULL,
    subject_type VARCHAR(40) NULL,
    subject_id INT UNSIGNED NULL,
    data JSON NULL,
    ip VARCHAR(45) NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY audit_logs_clinic (clinic_id, id),
    KEY audit_logs_subject (subject_type, subject_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
