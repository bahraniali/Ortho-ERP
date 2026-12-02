-- The day a deferred consultation came back to follow-up on its return day (decisions/0236): the event
-- «روز برگشت درمان در آینده رسید» of «کارهای خودکار». Kept on the lead, because the log's lines are sealed
-- and cannot be searched; a lead deferred and returned again gets the newer day.
ALTER TABLE leads ADD COLUMN returned_on DATE NULL AFTER next_follow_up_on;
