-- Each treatment owns its path (decisions/0287, owner's ask 2026-11-09 «دلیلی نداره که در فرآیند ایمپلنت
-- نوبت‌های ارتودنسی ببینیم»): a process with a service_id is that treatment's «مسیر درمان», edited from its
-- page, and offers only the visits of its own branch. NULL is a path no treatment owns yet: the app gives
-- each treatment its own at start (domain/services/ownPath.ts), copying a path that several shared.
ALTER TABLE process_definitions ADD COLUMN service_id INT UNSIGNED NULL AFTER clinic_id,
    ADD CONSTRAINT process_definitions_service_fk FOREIGN KEY (service_id) REFERENCES services (id);
