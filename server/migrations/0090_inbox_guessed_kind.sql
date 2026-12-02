-- «مدارک بی‌پرونده» (phase 11.5, decisions/0120): the kind guessed from a file's name and picture when
-- it arrived (shared/kindGuess.ts), pre-filled on filing. Apart from suggested_kind, which a cover
-- sheet or OCR writes with a patient, so a guess never passes for a suggestion.
ALTER TABLE inbox_files ADD COLUMN guessed_kind VARCHAR(40) NULL AFTER confidence;
