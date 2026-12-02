-- The recipient's reply to a letter (phase 6.4, decisions/0089).
-- reply: what they answered, as sealed JSON (a written reply, or the health clearance form's
--   outcome, points and note), because it is medical information about the patient;
-- replied_at / replied_name: when and under which name it came; closed_at / close_reason: when the
--   clinic closed the letter, and why when it closed one still waiting for its reply.
ALTER TABLE letters
    ADD COLUMN reply TEXT NULL AFTER acknowledged_name,
    ADD COLUMN replied_at DATETIME NULL AFTER reply,
    ADD COLUMN replied_name VARCHAR(150) NULL AFTER replied_at,
    ADD COLUMN closed_at DATETIME NULL AFTER replied_name,
    ADD COLUMN close_reason VARCHAR(255) NULL AFTER closed_at;
