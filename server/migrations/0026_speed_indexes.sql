-- Indexes for the queries the 2026-10-25 measurement found reading whole tables (decisions/0029).
-- Each one names the query it serves; none changes data.

-- The finance screen's "waiting for payment" list (payments.ts financeOverview) and the reminder
-- worker's due visits (messaging/reminders.ts dueAppointments: confirmed, starts_at in a window).
ALTER TABLE appointments ADD INDEX IF NOT EXISTS appointments_clinic_status (clinic_id, status, starts_at);

-- expireBookings (scheduling/booking.ts) looks across every clinic for held visits past their hold
-- and unpaid visits past their deadline; both statuses are short-lived, so this range is tiny.
ALTER TABLE appointments ADD INDEX IF NOT EXISTS appointments_expiring (status, hold_expires_at, payment_due_at);

-- The dashboard's count of active treatments (controllers/dashboard.ts).
ALTER TABLE patient_treatments ADD INDEX IF NOT EXISTS patient_treatments_clinic (clinic_id, status);

-- The monthly sweep of patients with app access (app/usage.ts noteAllActive): most patients have
-- no app account, so this reads only those who do.
ALTER TABLE patients ADD INDEX IF NOT EXISTS patients_app_access (app_account_id, app_finished_at);
