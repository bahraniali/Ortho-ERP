-- «حقوق و دستمزد» (decisions/0337, phase 5 of the plan of 2026-11-13): each colleague's contract, the month's payslip
-- computed from «حضور و غیاب», advances and loans deducted, the payment recorded, and the salary voucher in the
-- Sepidar / Hesabfa export. Amounts are rials.
-- payroll_settings: one row per clinic; the year's legal rates the clinic's accountant keeps (the government changes
--   them each year): child allowance per child, insurance shares in tenths of a percent, the overtime factor in
--   hundredths, the monthly hours an hourly rate divides by, and the tax brackets (JSON [{ up_to, pct }]); the year-end
--   items paid with Esfand's payslip: days of pay for «عیدی و پاداش» (60 by the law) and its cap and tax-free part
--   (NULL: none set), days of pay for «سنوات» per year (30 by the law).
-- payroll_contracts: one row per colleague; `pay_kind` 'monthly' (base is the month's pay) or 'hourly' (base is an
--   hour's pay); allowances are monthly; `insured` says whether insurance is deducted.
-- payroll_advances: money given ahead; kind 'advance' (taken back whole from the next payslip) or 'loan' (in
--   `installments` equal parts); voided, never deleted.
-- payslips: one per colleague and Persian month (`1405-08`); draft while it can be recomputed, then final, then paid;
--   `items` keeps every earning and deduction as computed, `attendance` the month's figures it used.
-- payslip_repayments: how much of an advance or loan each payslip took back.
CREATE TABLE IF NOT EXISTS payroll_settings (
    clinic_id INT UNSIGNED NOT NULL PRIMARY KEY,
    child_allowance BIGINT UNSIGNED NOT NULL DEFAULT 0,
    worker_insurance_pm SMALLINT UNSIGNED NOT NULL DEFAULT 70,
    employer_insurance_pm SMALLINT UNSIGNED NOT NULL DEFAULT 230,
    overtime_factor_pc SMALLINT UNSIGNED NOT NULL DEFAULT 140,
    month_hours SMALLINT UNSIGNED NOT NULL DEFAULT 220,
    eidi_days SMALLINT UNSIGNED NOT NULL DEFAULT 60,
    eidi_cap BIGINT UNSIGNED NULL,
    eidi_tax_free BIGINT UNSIGNED NULL,
    sanavat_days SMALLINT UNSIGNED NOT NULL DEFAULT 30,
    tax_brackets TEXT NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payroll_contracts (
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    pay_kind VARCHAR(10) NOT NULL DEFAULT 'monthly',
    base BIGINT UNSIGNED NOT NULL DEFAULT 0,
    housing BIGINT UNSIGNED NOT NULL DEFAULT 0,
    groceries BIGINT UNSIGNED NOT NULL DEFAULT 0,
    other_allowance BIGINT UNSIGNED NOT NULL DEFAULT 0,
    children TINYINT UNSIGNED NOT NULL DEFAULT 0,
    insured TINYINT(1) NOT NULL DEFAULT 1,
    updated_by INT UNSIGNED NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (clinic_id, staff_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payroll_advances (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    kind VARCHAR(10) NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    installments TINYINT UNSIGNED NOT NULL DEFAULT 1,
    given_on DATE NOT NULL,
    method VARCHAR(10) NOT NULL DEFAULT 'cash',
    note VARCHAR(200) NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    voided_at DATETIME NULL,
    voided_by INT UNSIGNED NULL,
    KEY payroll_advances_staff (clinic_id, staff_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payslips (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    month CHAR(7) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'draft',
    items TEXT NOT NULL,
    attendance TEXT NOT NULL,
    gross BIGINT NOT NULL DEFAULT 0,
    deductions BIGINT NOT NULL DEFAULT 0,
    net BIGINT NOT NULL DEFAULT 0,
    employer_insurance BIGINT NOT NULL DEFAULT 0,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finalized_at DATETIME NULL,
    finalized_by INT UNSIGNED NULL,
    paid_at DATETIME NULL,
    paid_by INT UNSIGNED NULL,
    paid_method VARCHAR(10) NULL,
    UNIQUE KEY payslips_month (clinic_id, staff_id, month),
    KEY payslips_clinic_month (clinic_id, month)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payslip_repayments (
    clinic_id INT UNSIGNED NOT NULL,
    payslip_id INT UNSIGNED NOT NULL,
    advance_id INT UNSIGNED NOT NULL,
    amount BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (payslip_id, advance_id),
    KEY payslip_repayments_advance (clinic_id, advance_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
