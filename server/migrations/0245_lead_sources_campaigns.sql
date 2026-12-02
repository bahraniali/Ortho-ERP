-- CRM growth (decisions/0302, owner's go 2026-11-09): the clinic's own lead sources and its campaigns.
-- Everything here keeps existing leads readable: their `source` codes stay as they are (the base list in
-- domain/crm/sources.ts still names every old code) and a lead without a campaign is as before.

-- A clinic's own source, or a base source it hid (the lead_reasons pattern, decisions/0232). Base sources live
-- in the code and get a row only when a clinic hides one; a clinic's own codes start with `c_`.
CREATE TABLE IF NOT EXISTS lead_sources (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    code VARCHAR(20) NOT NULL,
    label VARCHAR(60) NULL,
    hidden TINYINT(1) NOT NULL DEFAULT 0,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY lead_sources_code (clinic_id, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- An advertising campaign: where it ran (one source), when, and what it cost in rials. Leads point at it.
CREATE TABLE IF NOT EXISTS lead_campaigns (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    source VARCHAR(20) NOT NULL,
    starts_on DATE NOT NULL,
    ends_on DATE NULL,
    spend_rials BIGINT UNSIGNED NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY lead_campaigns_clinic (clinic_id, starts_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE leads ADD COLUMN IF NOT EXISTS campaign_id INT UNSIGNED NULL AFTER source;
ALTER TABLE leads ADD INDEX IF NOT EXISTS leads_campaign (clinic_id, campaign_id);
