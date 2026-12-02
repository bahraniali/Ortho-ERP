-- Visits that wait for the lab (phase 9.6, decisions/0111): a type marked needs_lab (aligner or
-- retainer delivery) is booked online only once the patient's lab order has reached the clinic.
-- Existing types stay unmarked; each clinic ticks its own in «انواع نوبت».
ALTER TABLE appointment_types ADD COLUMN needs_lab TINYINT(1) NOT NULL DEFAULT 0 AFTER needs;
