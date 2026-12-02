-- Indexes for reads that scanned whole tables (the database review of 2026-11-15, owner's debt pass before 0.26.1).
-- Only adds indexes: no row or column changes. Timings measured on a seeded clinic (80k tasks, 30k ledger rows).

-- The patient's leads: the patient file's tasks of the leads the patient came from (tasks/patientTasks.ts), the
-- timeline's lead events, the CRM's lead of a patient and the consultation fee credit.
CREATE INDEX IF NOT EXISTS leads_patient ON leads (clinic_id, patient_id);

-- «مالی» on «خانه»: payments received in a period.
CREATE INDEX IF NOT EXISTS payments_paid_day ON payments (clinic_id, status, paid_at);

-- «مالی» on «خانه»: ledger entries of one kind in a period.
CREATE INDEX IF NOT EXISTS patient_ledger_kind_day ON patient_ledger (clinic_id, kind, occurred_at);

-- What a patient owes («بدهکار»: the patient list's filter and the morning huddle): the balance read from the index.
CREATE INDEX IF NOT EXISTS patient_ledger_balance ON patient_ledger (clinic_id, patient_id, effect);

-- Data health's «طرح درمان بدون بدهی»: the charge entries of a treatment plan.
CREATE INDEX IF NOT EXISTS patient_ledger_plan ON patient_ledger (plan_id, kind);
