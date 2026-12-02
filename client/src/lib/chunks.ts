/**
 * Which build file each module goes to (read by vite.config.ts and app.tsx).
 *
 * Three files instead of a hundred (owner's report 2026-10-27: every page was slow the first time,
 * because each tiny lazy file cost one chained mobile round trip):
 * - `vendor`: the libraries;
 * - `app`: the daily screens and every shared component, loaded with the first page;
 * - `setup`: screens opened rarely (settings, services, treatment processes, Ortho.ir's panel, the
 *   portal, «انبار» and its purchases: the manager's few times a week, decisions/0094; «اعلان‌ها», opened from its badge after the first page, decisions/0101; «پیگیری بیماران», a weekly list, decisions/0107; «کارهای درمانی», the catalogue editor, decisions/0118; «کارکرد پزشکان» and «تشویق و جریمه», read weekly, and the one-off «ویزیت‌های ثبت‌نشده» wizard, moved when the barcode and dictation of decisions/0121 joined the session page; the app's package shop and «ترجیحات بالینی», set a few times a year, moved when the consultee badges of decisions/0135 reached the limit; «کارها», its task pages and forms, opened from the menu or «امروز» once the first page has fetched this file, decisions/0150 and 0153; «نامه‌ها» and the letter a colleague opens, and the lab's account and finance pages, opened a few times a day or a week, moved when the doctor row of decisions/0194 reached the limit; «طلب از بیمه», worked through a few times a week, decisions/0214; «پروفایل پزشک», opened from a doctor's name, decisions/0218; the insurers' coverage, tariff and account editors and the form-field editor, used only by those screens, moved when the treatment templates of decisions/0227 found the first page over the limit; «راه‌اندازی مطب» and «حساب من», opened during setup or to change a password, and the dashboard's widgets whose data comes after the first paint, moved when the role dashboards of decisions/0239 reached the limit; Ortho.ir's panel frame and the report period picker, used only by screens already in this file, moved when the Persian time and date pickers of decisions/0240 reached it; the portal's slot picker, the wallet card, the portal's document list and the app capacity banner, also used only by screens in this file, moved when the settings search of decisions/0241 reached it; the treatment's advice editor, used only by the treatment page, moved when the one treatment page of decisions/0288–0293 reached the limit; the documents inbox and review pages, ORTHO Lab's case pages (reached from the lab board, already here), «فهرست انتظار» and «تکمیل پرونده» (now a counter on «کارهای من»), moved when the conditions of decisions/0297 needed room, about 8.6 KB; «طرح درمان», opened from the file a few times a day, decisions/0298; `Components/plans/`, the file page's proposal and payment options and the instalment policy's editor, decisions/0306; «فرم‌های مطب»: a filled copy's page and `Components/forms/`, used only by it, the portal and `Components/rare/`, decisions/0331; «ساخت سند», now `Components/rare/GeneratedDocument.tsx` loaded on its button, when the tablet signature of decisions/0332–0333 reached the limit; «حضور و غیاب», the manager's month and each person's own with `Components/attendance/`, opened a few times a day at most, decisions/0336; «حقوق و دستمزد», monthly, decisions/0337; a doctor's settlement statement and `Components/earnings/`, the contract and advances forms of «کارکرد پزشکان», decisions/0339; «دانشنامه»'s pages, opened from the menu a few times a day while «آماده‌سازی» shows the cards from `Components/knowledge/`, moved when its merge with the payroll release found the first page 4 KB over the limit, decisions/0340; «چک‌های دریافتی» and «چک‌های مطب», worked through a few times a week, moved when the clean release build of 0.24.0 was still 2 KB over, decisions/0327–0329; the shared parts only those screens import (LabDesk, ServiceForm, GapMarkModal, BranchPicker, SettingsTabs, KindSelect, StartCover, the insurers' tariff, the knowledge progress bar, PortalLayout, pointerDrag, priceUnits, readQr, inbox), checked against the import graph by the frontend review of 2026-11-15 to make room for today's small parts below); the desktop edition's parts used only by setup screens (`Components/desktop/`, the move from the cloud on «راه‌اندازی», and `CoreCacheNote` of «امکانات» and «بسته‌ها», decisions/0367); the offline «امروز» (`lib/offline/` and its page), started after the first paint and drawn only without internet, decisions/0349, about a third of the code. The plugins' pages (`plugins/<key>/Pages/`, decisions/0354) go here too: a plugin is an extra, and a new one must not grow the first page. The first open does not wait for it; app.tsx fetches it in the
 *   background once the page shows, so it is already there when someone opens a setting.
 * - `qr`: the QR reader of «مدارک بی‌پرونده» (jsqr), fetched only when that page reads a scan
 *   (decisions/0069), so no other page pays for it.
 * - `viewer`: three.js and dicom-parser, fetched only when a DICOM or STL scan is opened
 *   (decisions/0119); about 190 KB compressed that no daily screen should wait for.
 * - `chart`: the odontogram (vendor/odontogram, its DOMPurify, and Components/odontogram; decisions/0322),
 *   about 210 KB compressed; app.tsx fetches it in the background like `setup`.
 *   The sixth JS file the bundle check allows (client/package.json).
 * Never move a shared component into `setup`: a daily screen would then wait for the whole file.
 * The one exception is `Components/rare/`: parts of a daily screen shown on few records, which that
 * screen loads with `lazy()` and draws when ready, so it never waits (decisions/0106). Four small ones are
 * in `app` and imported statically: the toast, «بیشتر» on a patient's header, the lab step line and the
 * dashboard's huddle (about 3 KB); on a cold phone load they waited behind the whole setup file, so «بیشتر»
 * was missing until it came (frontend review, 2026-11-15).
 * `Components/process/` and `Components/services/` are not shared: only the process and service
 * editors use them (the price items of decisions/0131).
 */

/** Source files that belong in the background `setup` file, as module ids or glob keys. */
const SETUP = /\/(plugins\/[a-z0-9_]+\/Pages\/|Pages\/Documents\/|Pages\/Plans\/|Pages\/Lab\/(Case|Cases|Orders)\.tsx$|Pages\/(Waitlist|Completion)\.tsx$|Pages\/(Settings|Services|Processes|Tasks|OrthoIr|Portal|Inventory|Notifications|FollowUp|Surveys|Reports|Attendance|Payroll|Earnings|Knowledge)\/|Pages\/(Install|Legal|TreatmentProfit|Earnings|Incentives|LetterPublic|Setup|Account)\.tsx$|Pages\/Payments\/(Claims|Cheques|IssuedCheques)\.tsx$|Pages\/Letters\/|Pages\/Lab\/(Account|Finance)\.tsx$|Pages\/App\/Packages\.tsx$|Pages\/ClinicalPreferences\/|Pages\/Completion\/|Pages\/Auth\/NewClinic\.tsx$|Components\/process\/|Components\/services\/|Components\/rare\/(?!(Huddle|Toast|MoreMenu|LabStepLine)\.tsx$|labSteps\.ts$)|Components\/letters\/|Components\/labwork\/|Pages\/LabWork\/|Pages\/Doctors\/|Components\/insurance\/(CoverageEditor|LevelInsurance|InsurerReport)\.tsx$|Components\/clinical\/FieldListEditor\.tsx$|Components\/(OrthoIrShell|PeriodPicker|SlotPicker|WalletCard|Documents)\.tsx$|Components\/app\/CapacityBanner\.tsx$|Components\/advice\/TreatmentAdvice\.tsx$|Components\/plans\/|Components\/forms\/|Components\/attendance\/|Components\/earnings\/|Pages\/Patients\/ClinicForm\.tsx$|Components\/(LabDesk|ServiceForm|GapMarkModal|BranchPicker|SettingsTabs|KindSelect)\.tsx$|Components\/insurance\/(StartCover\.tsx|tariff\.ts)$|Components\/knowledge\/Progress\.tsx$|Layouts\/PortalLayout\.tsx$|lib\/(pointerDrag|priceUnits|readQr|inbox)\.ts$|lib\/offline\/|Pages\/OfflineToday\.tsx$|Components\/desktop\/|Components\/CoreCacheNote\.tsx$)/;

/** True when the page or component at this path is one of the rarely opened screens. */
export const isSetupScreen = (id: string): boolean => SETUP.test(id);

/** True for the odontogram and the clinic's parts around it (the `chart` file). */
export const isChartModule = (id: string): boolean => id.includes('/vendor/odontogram/') || id.includes('/node_modules/dompurify/') || id.includes('/Components/odontogram/');

/** The build file for a module id, or undefined to let Vite decide (its own helpers). */
export function chunkFor(id: string): string | undefined {
    if (id.includes('/node_modules/jsqr/')) return 'qr';
    if (/\/node_modules\/(three|dicom-parser)\//.test(id)) return 'viewer';
    if (isChartModule(id)) return 'chart';
    if (id.includes('/node_modules/')) return 'vendor';
    if (!id.includes('/src/')) return undefined;
    return isSetupScreen(id) ? 'setup' : 'app';
}
