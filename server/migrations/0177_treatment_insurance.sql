-- «سهم بیمه» frozen on a treatment when it starts (decisions/0213): the patient's insurer, the coverage
-- terms that applied and how the treatment's price split. The contract's insurance clause and, later, the
-- insurer's receivable (phase 4.3) read this, never the coverage as it is today, so changing a contract
-- never changes a treatment already agreed. NULL when no insurer covered it.
ALTER TABLE patient_treatments ADD COLUMN insurance JSON NULL AFTER price;
