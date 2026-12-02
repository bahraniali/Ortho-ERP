-- «بیماران اخیر» in the patient search (decisions/0204) reads the person's latest `patient.viewed` rows.
ALTER TABLE audit_logs ADD KEY audit_logs_user (user_id, action, id);
