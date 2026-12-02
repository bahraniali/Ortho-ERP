-- «مشاوره شد، در انتظار تصمیم» (decisions/0137): when an enquiry's consultation happened, so rules
-- can follow up from that day (trigger `lead_consulted`) until the person starts treatment or says no.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consulted_at TIMESTAMP NULL;
ALTER TABLE leads ADD INDEX IF NOT EXISTS leads_consulted (clinic_id, consulted_at);
