/**
 * Every route of the app: path, name, guards and controller, grouped by area (docs/map.md lists them).
 * Rules it guarantees: each route has one name, used by route() on both sides.
 */
import type { Router } from 'express';
import { installedPlugins } from '../plugins/registry.js';
import * as app from './controllers/app.js';
import * as payLinks from './controllers/payLinks.js';
import * as appTodo from './controllers/appTodo.js';
import * as instructions from './controllers/instructions.js';
import * as treatmentAdvice from './controllers/treatmentAdvice.js';
import * as treatmentPath from './controllers/treatmentPath.js';
import * as letterLink from './controllers/letterLink.js';
import * as intake from './controllers/intake.js';
import * as forms from './controllers/forms.js';
import * as prescriptions from './controllers/prescriptions.js';
import * as club from './controllers/club.js';
import * as attendance from './controllers/attendance.js';
import * as followUp from './controllers/followUp.js';
import * as retention from './controllers/retention.js';
import * as offers from './controllers/offers.js';
import * as surveys from './controllers/surveys.js';
import * as kpis from './controllers/kpis.js';
import * as reports from './controllers/reports.js';
import * as staffReport from './controllers/staffReport.js';
import * as devices from './controllers/devices.js';
import * as telephony from './controllers/telephony.js';
import * as insurance from './controllers/insurance.js';
import * as cheques from './controllers/cheques.js';
import * as teeth from './controllers/teeth.js';
import * as labWork from './controllers/labWork.js';
import * as appearance from './controllers/appearance.js';
import * as colleagues from './controllers/colleagues.js';
import * as letters from './controllers/letters.js';
import * as documentKinds from './controllers/documentKinds.js';
import * as generated from './controllers/generated.js';
import * as inbox from './controllers/inbox.js';
import * as appSettings from './controllers/appSettings.js';
import * as appInbox from './controllers/appInbox.js';
import * as appIncidents from './controllers/appIncidents.js';
import * as appPhotos from './controllers/appPhotos.js';
import { appModule, clinician } from './controllers/appSupport.js';
import * as auth from './controllers/auth.js';
import * as calendar from './controllers/calendar.js';
import * as catalog from './controllers/catalog.js';
import * as dashboard from './controllers/dashboard.js';
import * as packages from './controllers/packages.js';
import { multiClinic } from '../multiClinic/index.js';
import { multiClinicOn } from '../multiClinic/on.js';
import { needsInternet } from './needsInternet.js';
import * as appPackages from './controllers/appPackages.js';
import * as exporter from './controllers/export.js';
import * as exportsCtl from './controllers/exports.js';
import * as backup from './controllers/backup.js';
import * as legal from './controllers/legal.js';
import * as offline from './controllers/offline.js';
import * as setup from './controllers/setup.js';
import * as labDesk from './controllers/labDesk.js';
import * as labOrders from './controllers/labOrders.js';
import * as orthoIr from './controllers/orthoIr.js';
import * as orthoIrApp from './controllers/orthoIrApp.js';
import * as leads from './controllers/leads.js';
import * as consultationReport from './controllers/consultationReport.js';
import * as modules from './controllers/modules.js';
import * as patients from './controllers/patients.js';
import * as plans from './controllers/plans.js';
import * as payments from './controllers/payments.js';
import * as consultations from './controllers/consultations.js';
import * as till from './controllers/till.js';
import * as incentives from './controllers/incentives.js';
import * as inventory from './controllers/inventory.js';
import * as earnings from './controllers/earnings.js';
import * as doctorContracts from './controllers/doctorContracts.js';
import * as payroll from './controllers/payroll.js';
import * as capture from './controllers/capture.js';
import * as treatmentFees from './controllers/treatmentFees.js';
import * as completion from './controllers/completion.js';
import * as portal from './controllers/portal.js';
import * as reminders from './controllers/reminders.js';
import * as waitlist from './controllers/waitlist.js';
import * as imports from './controllers/imports.js';
import * as settings from './controllers/settings.js';
import { registerWindowsRuntimeRoutes } from './routes/desktop/windowsRuntime.js';
import * as smile from './controllers/smile.js';
import * as tasks from './controllers/tasks.js';
import * as autoWork from './controllers/autoWork.js';
import * as automation from './controllers/automation.js';
import * as timings from './controllers/timings.js';
import * as sessions from './controllers/sessions.js';
import * as doctorDay from './controllers/doctorDay.js';
import * as doctors from './controllers/doctors.js';
import * as clinicalPreferences from './controllers/clinicalPreferences.js';
import * as visits from './controllers/visits.js';
import * as search from './controllers/search.js';
import * as notifications from './controllers/notifications.js';
import { registerEditionRoutes } from './routes/desktop/edition.js';
import { registerActivateCloudRoutes } from './routes/desktop/activateCloud.js';
import { registerCloudToDesktopRoutes } from './routes/desktop/cloudToDesktop.js';
import { registerWindowsBackupRoutes } from './routes/desktop/windowsBackup.js';
import * as knowledge from './controllers/knowledge.js';
import { auth as signedIn, guest, needsAnyModule, needsBranch, needsModule, permission, portalAuth, portalGuest, routes, throttle, upload, uploadArchive } from './router.js';

/** Every route: path, name (for route() on both sides), middleware and handler. */
export function registerRoutes(router: Router): void {
    const r = routes(router);

    r.get('/install', 'install', auth.installShow);
    r.post('/install', 'install.store', throttle(10, 10), auth.installStore);
    registerCloudToDesktopRoutes(r);

    r.group({ middleware: [guest] }, (g) => {
        g.get('/login', 'login', auth.show);
        g.post('/login/code', 'login.code', throttle(6, 10), auth.sendCode);
        g.post('/login', 'login.verify', throttle(20, 10), auth.verifyCode);
        g.post('/login/password', 'login.password', throttle(20, 10), auth.passwordLogin);
        // Break-glass: a one-time link made on the server by `ortho-clinic-cli login-link` (decisions/0031).
        g.get('/login/link/:token', 'login.link', throttle(10, 10), auth.loginLink);
        // «ساخت مطب» only on a server that hosts many clinics (multi-clinic package, decisions/0372).
        if (multiClinicOn()) multiClinic.registerGuestRoutes(g, auth.signIn);
    });
    r.post('/logout', 'logout', auth.logout);
    r.get('/terms', 'terms', legal.terms);
    r.get('/privacy', 'privacy', legal.privacy);
    // «امروز» without internet (decisions/0349): the service worker and the data-free shell it keeps.
    r.get('/sw.js', 'offline.worker', offline.worker);
    r.get('/offline', 'offline', offline.shell);
    // How fast pages open on real phones, for Core's dashboard (domain/system/pageTimings.ts).
    r.post('/timings', 'timings.store', throttle(60, 10), timings.store);

    // Reminder links: the signed link is the permission for that one visit (decisions/0008).
    r.get('/r/:token', 'reminder', throttle(60, 10), reminders.show);
    r.post('/r/:token/confirm', 'reminder.confirm', throttle(20, 10), reminders.confirm);
    r.post('/r/:token/cancel', 'reminder.cancel', throttle(20, 10), reminders.cancel);
    // A letter's link: the link plus a one-time code is the permission for that one letter (decisions/0088).
    r.get('/l/:token', 'letter.public', throttle(60, 10), letterLink.show);
    r.post('/l/:token/code', 'letter.public.code', throttle(6, 10), letterLink.code);
    r.post('/l/:token/verify', 'letter.public.verify', throttle(20, 10), letterLink.verify);
    r.post('/l/:token/acknowledge', 'letter.public.acknowledge', throttle(20, 10), letterLink.ack);
    r.post('/l/:token/reply', 'letter.public.reply', throttle(10, 10), letterLink.reply);
    r.get('/l/:token/documents/:document', 'letter.public.document', throttle(60, 10), letterLink.document);
    // A signed lab order's link: the lab opens the fixed page without an account (decisions/0291).
    r.get('/o/:token', 'lab_order.public', throttle(60, 10), labWork.orderPublic);
    // The pre-visit form: the signed link is the permission for that one form (decisions/0106).
    r.get('/f/:token', 'intake', throttle(60, 10), intake.show);
    r.post('/f/:token', 'intake.submit', throttle(10, 10), intake.submit);
    r.post('/f/:token/documents', 'intake.documents', throttle(20, 10), upload, intake.documentStore);
    // A clinic's own form (decisions/0331): the signed link is the permission for that one copy.
    r.get('/pf/:token', 'patient_form.public', throttle(60, 10), forms.publicShow);
    r.post('/pf/:token', 'patient_form.public.fill', throttle(10, 10), forms.publicFill);
    // A survey after a visit and a friend's referral form: the signed link is the permission (decisions/0112).
    r.get('/s/:token', 'survey', throttle(60, 10), surveys.show);
    r.post('/s/:token', 'survey.answer', throttle(10, 10), surveys.answer);
    r.get('/i/:token', 'referral', throttle(60, 10), surveys.referral);
    r.post('/i/:token', 'referral.store', throttle(6, 10), surveys.refer);
    r.get('/w/:token', 'offer', throttle(60, 10), waitlist.offer);
    // A consultation's deposit link (decisions/0308): the signed link is the permission for that one visit.
    r.get('/d/:token', 'deposit', throttle(60, 10), consultations.depositShow);
    r.post('/d/:token/pay', 'deposit.pay', throttle(10, 10), consultations.depositPay);
    // A payment link for the patient's balance (decisions/0351): the signed link is the permission for that one link.
    r.get('/pay/:token', 'pay_link', throttle(60, 10), payLinks.show);
    r.post('/pay/:token/go', 'pay_link.pay', throttle(10, 10), payLinks.pay);
    // A treatment file's priced proposal (decisions/0306): the signed link is the permission for that one page.
    r.get('/tp/:token', 'plans.proposal', throttle(60, 10), plans.proposalShow);
    r.post('/w/:token/accept', 'offer.accept', throttle(20, 10), waitlist.accept);
    r.post('/w/:token/decline', 'offer.decline', throttle(20, 10), waitlist.decline);

    // Patient portal: patients and guardians sign in with the mobile the clinic has on file.
    r.get('/portal', 'portal', portal.movedToApp, portalAuth, portal.home);
    r.group({ prefix: '/portal', name: 'portal.' }, (p) => {
        p.group({ middleware: [portalGuest] }, (g) => {
            g.get('/login', 'login', portal.movedToApp, portal.loginShow);
            g.post('/login/code', 'login.code', throttle(6, 10), portal.sendCode);
            g.post('/login', 'login.verify', throttle(20, 10), portal.verify);
        });
        p.post('/logout', 'logout', portal.logout);
        p.get('/clinics', 'clinics', portal.movedToApp, portal.clinics);
        p.post('/clinics', 'clinics.choose', portal.chooseClinic);
        // The gateway brings the patient back here; it needs no session.
        p.get('/pay/callback', 'pay.callback', portal.payCallback);
        p.group({ middleware: [portalAuth] }, (a) => {
            a.get('/slots', 'slots', portal.slots);
            a.post('/appointments', 'book', needsModule('clinic'), throttle(20, 10), portal.book);
            a.post('/appointments/:appointment/cancel', 'cancel', portal.cancel);
            a.get('/appointments/:appointment/slots', 'move.slots', portal.moveSlots);
            a.post('/appointments/:appointment/move', 'move', needsModule('clinic'), portal.move);
            a.get('/appointments/:appointment/pay', 'pay', portal.pay);
            a.post('/appointments/:appointment/pay/online', 'pay.online', throttle(10, 10), portal.payOnline);
            a.post('/appointments/:appointment/pay/card', 'pay.card', throttle(10, 10), portal.payCard);
            a.post('/payments/:payment/receipt', 'pay.receipt', upload, portal.receipt);
            a.post('/patients/:patient/documents', 'documents.store', throttle(30, 10), upload, portal.documentStore);
            a.get('/documents/:document', 'documents.show', portal.documentShow);
            a.post('/waitlist', 'waitlist.join', needsModule('clinic'), throttle(20, 10), portal.waitlistJoin);
            a.delete('/waitlist/:entry', 'waitlist.leave', needsModule('clinic'), portal.waitlistLeave);
        });
    });

    r.group({ middleware: [signedIn] }, (a) => {
        a.get('/', 'dashboard', dashboard.show);
        a.get('/dashboard/widgets/:widget', 'dashboard.widget', dashboard.widget);
        // Reports pinned to «خانه» (decisions/0345): each report's own permissions are checked in domain/reports/pins.ts.
        a.post('/dashboard/pins', 'dashboard.pins.store', reports.pin);
        a.delete('/dashboard/pins/:pin', 'dashboard.pins.destroy', reports.unpin);
        a.get('/dashboard/pins/:pin', 'dashboard.pin', reports.pinFigure);
        a.get('/setup', 'setup', permission('settings.manage'), setup.show);
        a.post('/setup/steps/:step', 'setup.mark', permission('settings.manage'), setup.mark);
        a.post('/setup/hidden', 'setup.hidden', permission('settings.manage'), setup.hidden);
        a.post('/clinic/switch', 'clinic.switch', auth.switchClinic);
        a.get('/account', 'account', auth.account);
        a.put('/account/password', 'account.password', throttle(10, 10), auth.accountPassword);
        a.delete('/account/space', 'account.space.unlink', auth.accountSpaceUnlink);

        // The patient app (data lives in ORTHO Lab): chat, emergencies, photo review and the live event feed.
        // `app.messages` (decisions/0046): patients' chat and photos are for those the clinic chose.
        a.group({ prefix: '/app', name: 'app.', middleware: [needsInternet, appModule, permission('app.messages')] }, (p) => {
            p.get('/todo', 'todo', appTodo.index);
            p.get('/inbox', 'inbox', appInbox.index);
            p.get('/inbox/badges.json', 'badges', appInbox.badges);
            p.get('/inbox/:account.json', 'inbox.thread', appInbox.thread);
            p.post('/inbox/:account', 'inbox.send', appInbox.send);
            p.put('/inbox/:account/read', 'inbox.read', appInbox.read);
            p.get('/events', 'events', appInbox.events);
            p.get('/incidents', 'incidents', appIncidents.index);
            p.put('/incidents/:id', 'incidents.update', appIncidents.update);
            p.get('/incidents/:id/photo', 'incidents.photo', appIncidents.photo);
            p.get('/photos', 'photos', appPhotos.index);
            p.put('/photos/sets/:set', 'photos.review', clinician, appPhotos.review);
            p.post('/photos/sets/:set/save', 'photos.save', clinician, appPhotos.saveToRecord);
            p.get('/photos/sets/:set/zip', 'photos.zip', appPhotos.zip);
            p.get('/photos/:photo', 'photos.file', appPhotos.file);
        });

        // No permission of its own: each group checks the one its pages need, on the server (decisions/0274).
        a.get('/search', 'search', search.index);
        a.get('/patients', 'patients.index', permission('patients.view'), patients.index);
        // «خروجی اکسل» of a list (decisions/0341): the dataset's own permission and module are checked in the controller.
        a.get('/exports/:dataset', 'exports.download', permission('data.export'), throttle(30, 10), exportsCtl.download);
        a.get('/patients/search', 'patients.search', permission('patients.view'), patients.search);
        a.get('/patients/recent', 'patients.recent', permission('patients.view'), patients.recent);
        a.get('/patients/:patient/glance', 'patients.glance', permission('patients.view'), patients.glance);
        a.get('/patients/create', 'patients.create', permission('patients.manage'), patients.create);
        a.post('/patients', 'patients.store', permission('patients.manage'), patients.store);
        a.get('/patients/duplicates', 'patients.duplicates', permission('patients.manage'), patients.duplicates);
        a.put('/patients/:patient/tags', 'patients.tags', permission('patients.manage'), patients.tags);
        a.get('/patients/:patient', 'patients.show', permission('patients.view'), patients.show);
        a.get('/patients/:patient/edit', 'patients.edit', permission('patients.manage'), patients.edit);
        a.put('/patients/:patient', 'patients.update', permission('patients.manage'), patients.update);
        a.put('/patients/:patient/medical', 'patients.medical.update', permission('patients.manage'), patients.medicalUpdate);
        a.post('/patients/:patient/medical/review', 'patients.medical.review', permission('patients.view'), patients.medicalReview);
        a.put('/patients/:patient/instructions', 'patients.instructions.update', permission('patients.manage', 'stages.work'), instructions.patientUpdate);
        a.post('/patients/:patient/guardians', 'patients.guardians.store', permission('patients.manage'), patients.guardianStore);
        a.get('/surveys', 'surveys', needsModule('clinic'), permission('patients.view'), surveys.index);
        a.get('/kpis', 'kpis', needsModule('clinic'), permission('reports.view'), kpis.index);
        a.get('/reports/consultations', 'reports.consultations', needsModule('clinic'), permission('reports.view'), consultationReport.index);
        // «کار همکاران» (decisions/0302): calls, bookings and late follow-ups per person, for the manager.
        a.get('/reports/staff', 'reports.staff', needsModule('clinic'), permission('tasks.oversee'), staffReport.index);
        // «گزارش‌ها» (decisions/0345): the catalogue and a report have no permission of their own; each report's dataset
        // permission, module and needs are checked in domain/reports/access.ts. «گزارش‌ساز» is `reports.view`'s.
        a.get('/reports', 'reports.index', reports.index);
        a.get('/reports/builder', 'reports.builder', permission('reports.view'), reports.builder);
        a.post('/reports/saved', 'reports.store', permission('reports.view'), reports.store);
        a.put('/reports/saved/:saved_report', 'reports.update', permission('reports.view'), reports.update);
        a.delete('/reports/saved/:saved_report', 'reports.destroy', permission('reports.view'), reports.destroy);
        a.get('/reports/:report/excel', 'reports.excel', permission('data.export'), throttle(30, 10), reports.excel);
        a.get('/reports/:report', 'reports.show', reports.show);
        // «پیگیری بیماران» (decisions/0107).
        a.get('/follow-up', 'follow_up', needsModule('clinic'), permission('appointments.manage'), followUp.index);
        a.post('/follow-up/:patient/remind', 'follow_up.remind', needsModule('clinic'), permission('appointments.manage'), throttle(60, 10), followUp.remind);
        // «نگهدارنده» (decisions/0108).
        a.post('/patients/:patient/retention', 'retention.start', needsModule('clinic'), needsBranch('ortho'), permission('patients.manage'), retention.start);
        a.post('/retention/:retention_plan/checks', 'retention.check', needsModule('clinic'), needsBranch('ortho'), permission('patients.manage'), retention.check);
        a.post('/retention/:retention_plan/end', 'retention.end', needsModule('clinic'), needsBranch('ortho'), permission('patients.manage'), retention.end);
        a.post('/patients/:patient/intake', 'patients.intake.send', permission('patients.manage'), throttle(20, 10), intake.send);
        a.post('/patients/:patient/intake/:intake_form/apply', 'patients.intake.apply', permission('patients.manage'), intake.apply);
        // «فرم‌های مطب» (decisions/0331): by link, or filled at the desk on the clinic's tablet.
        a.post('/patients/:patient/forms/send', 'patients.forms.send', permission('patients.manage'), throttle(20, 10), forms.send);
        a.post('/patients/:patient/forms/start', 'patients.forms.start', permission('patients.manage'), forms.start);
        a.get('/patients/:patient/forms/:patient_form', 'patients.forms.show', permission('patients.manage'), forms.show);
        a.post('/patients/:patient/forms/:patient_form', 'patients.forms.fill', permission('patients.manage'), forms.fill);
        // «نسخهٔ دارو» (decisions/0334): only a doctor of the clinic issues, in their own name (checked in the domain).
        a.get('/patients/:patient/prescriptions/new', 'patients.prescriptions.options', permission('clinical.draft'), prescriptions.options);
        a.post('/patients/:patient/prescriptions', 'patients.prescriptions.store', permission('clinical.draft'), throttle(30, 10), prescriptions.store);
        a.post('/patients/:patient/club/redeem', 'patients.club.redeem', permission('payments.record'), throttle(20, 10), club.redeem);
        a.put('/patients/:patient/guardians/:guardian', 'patients.guardians.update', permission('patients.manage'), patients.guardianUpdate);
        a.delete('/patients/:patient/guardians/:guardian', 'patients.guardians.destroy', permission('patients.manage'), patients.guardianDestroy);
        a.post('/patients/:patient/documents', 'patients.documents.store', permission('patients.manage', 'stages.work'), patients.documentStore);
        a.get('/patients/:patient/generated', 'patients.generated.options', permission('patients.manage', 'stages.work'), generated.options);
        a.post('/patients/:patient/generated/preview', 'patients.generated.preview', permission('patients.manage', 'stages.work'), generated.preview);
        a.post('/patients/:patient/generated', 'patients.generated.store', permission('patients.manage', 'stages.work'), generated.store);
        a.post('/patients/:patient/signatures', 'patients.signatures.store', permission('patients.manage', 'stages.work'), throttle(10, 10), generated.signatureRequest);
        a.post('/patients/:patient/signatures/tablet', 'patients.signatures.tablet', permission('patients.manage', 'stages.work'), throttle(20, 10), generated.signatureTablet);
        a.post('/signatures/:signature/confirm', 'signatures.confirm', permission('patients.manage', 'stages.work'), throttle(20, 10), generated.signatureConfirm);
        a.post('/patients/:patient/documents/request', 'patients.documents.request', permission('patients.manage', 'clinical.draft'), patients.documentRequest);
        a.post('/patients/:patient/documents/upload', 'patients.documents.upload', permission('patients.manage', 'stages.work'), upload, patients.documentUpload);
        // «عکس از سنسور» (decisions/0338): the next images of a sensor's folder straight into this record.
        a.get('/patients/:patient/capture', 'patients.capture', permission('patients.manage', 'stages.work'), capture.options);
        a.post('/patients/:patient/capture', 'patients.capture.start', permission('patients.manage', 'stages.work'), capture.start);
        a.get('/captures/:capture_session', 'captures.show', permission('patients.manage', 'stages.work'), capture.show);
        a.post('/captures/:capture_session/close', 'captures.close', permission('patients.manage', 'stages.work'), capture.close);
        // «مدارک بی‌پرونده» and the QR cover sheet (decisions/0069); before `/documents/:document`,
        // which would take «inbox» for an id.
        // The clinic's logo and stamps (decisions/0282): any staff member of the clinic sees them in the app.
        a.get('/clinic-images/:image', 'clinic_images.show', appearance.image);
        a.get('/documents/inbox', 'documents.inbox', permission('patients.manage'), inbox.index);
        a.post('/documents/inbox/upload', 'documents.inbox.upload', permission('patients.manage'), throttle(120, 10), uploadArchive, inbox.upload);
        a.get('/documents/review', 'documents.review', permission('patients.manage'), inbox.review);
        a.post('/documents/review/corrections', 'documents.review.corrections', permission('patients.manage'), inbox.acceptAllCorrections);
        a.post('/documents/inbox/file-suggested', 'documents.inbox.file_all', permission('patients.manage'), inbox.fileAll);
        a.get('/documents/inbox/:file', 'documents.inbox.show', permission('patients.manage'), inbox.show);
        a.post('/documents/inbox/:file/code', 'documents.inbox.code', permission('patients.manage'), inbox.code);
        a.post('/documents/inbox/:file/file', 'documents.inbox.file', permission('patients.manage'), inbox.file);
        a.post('/documents/inbox/:file/set-aside', 'documents.inbox.set_aside', permission('patients.manage'), inbox.aside);
        a.post('/documents/inbox/:file/restore', 'documents.inbox.restore', permission('patients.manage'), inbox.restore);
        a.post('/patients/:patient/cover-sheets', 'cover_sheets.store', permission('patients.manage'), inbox.makeSheet);
        a.get('/cover-sheets/:code', 'cover_sheets.show', permission('patients.manage'), inbox.showSheet);
        a.get('/documents/:document', 'documents.show', permission('patients.view'), patients.documentFileShow);
        a.post('/documents/:document/accept', 'documents.accept', permission('patients.manage', 'stages.work'), patients.documentAccept);
        a.put('/documents/:document/annotations', 'documents.annotations', permission('patients.manage', 'clinical.draft'), patients.documentAnnotations);
        a.post('/documents/:document/correction/accept', 'documents.correction.accept', permission('patients.manage', 'stages.work'), patients.correctionAccept);
        a.post('/documents/:document/correction/reject', 'documents.correction.reject', permission('patients.manage', 'stages.work'), patients.correctionReject);
        // «نامه و ارجاع» (decisions/0086): drafts by whoever writes clinical work; sending is the signer's (domain/letters).
        a.get('/letters', 'letters.index', needsModule('clinic'), permission('clinical.draft'), letters.index);
        a.post('/patients/:patient/letters', 'letters.store', needsModule('clinic'), permission('clinical.draft'), letters.store);
        a.get('/letters/:letter', 'letters.show', needsModule('clinic'), permission('clinical.draft'), letters.show);
        a.put('/letters/:letter', 'letters.update', needsModule('clinic'), permission('clinical.draft'), letters.update);
        a.put('/letters/:letter/request', 'letters.request', needsModule('clinic'), permission('clinical.draft'), letters.request);
        a.post('/letters/:letter/send', 'letters.send', needsModule('clinic'), permission('clinical.sign'), letters.send);
        a.post('/letters/:letter/access-code', 'letters.access_code', needsModule('clinic'), permission('clinical.draft'), letters.accessCode);
        a.post('/letters/:letter/read-back', 'letters.read_back', needsModule('clinic'), permission('clinical.draft'), letters.readBack);
        a.post('/letters/:letter/reply', 'letters.reply', needsModule('clinic'), permission('clinical.draft'), letters.reply);
        a.post('/letters/:letter/close', 'letters.close', needsModule('clinic'), permission('clinical.draft'), letters.close);
        a.post('/letters/:letter/cancel', 'letters.cancel', needsModule('clinic'), permission('clinical.draft'), letters.cancel);
        a.get('/letters/:letter/print', 'letters.print', needsModule('clinic'), permission('clinical.draft'), letters.print);
        // «پزشکان همکار» (decisions/0283): whoever writes letters keeps the list of the doctors they go to.
        a.get('/colleagues', 'colleagues.index', needsModule('clinic'), permission('clinical.draft'), colleagues.index);
        a.get('/colleagues/find', 'colleagues.find', needsModule('clinic'), permission('clinical.draft'), throttle(120, 1), colleagues.find);
        a.post('/colleagues', 'colleagues.store', needsModule('clinic'), permission('clinical.draft'), colleagues.store);
        a.put('/colleagues/:colleague', 'colleagues.update', needsModule('clinic'), permission('clinical.draft'), colleagues.update);
        a.delete('/colleagues/:colleague', 'colleagues.destroy', needsModule('clinic'), permission('clinical.draft'), colleagues.destroy);
        // «انبار» (decisions/0093): stock is seen by whoever uses it; the catalogue is the manager's.
        a.get('/inventory', 'inventory.index', needsModule('clinic'), permission('inventory.use'), inventory.index);
        a.get('/inventory/items/:stock_item', 'inventory.items.show', needsModule('clinic'), permission('inventory.use'), inventory.showItem);
        a.post('/inventory/items', 'inventory.items.store', needsModule('clinic'), permission('inventory.manage'), inventory.storeItem);
        a.put('/inventory/items/:stock_item', 'inventory.items.update', needsModule('clinic'), permission('inventory.manage'), inventory.updateItem);
        // «نوع ماده» (decisions/0215): rename, default brand, merge brands into one kind.
        a.put('/inventory/kinds/:material_kind', 'inventory.kinds.update', needsModule('clinic'), permission('inventory.manage'), inventory.updateKind);
        a.post('/inventory/kinds/:material_kind/merge', 'inventory.kinds.merge', needsModule('clinic'), permission('inventory.manage'), inventory.mergeKindsRoute);
        a.post('/inventory/locations', 'inventory.locations.store', needsModule('clinic'), permission('inventory.manage'), inventory.storeLocation);
        a.put('/inventory/locations/:location', 'inventory.locations.update', needsModule('clinic'), permission('inventory.manage'), inventory.updateLocation);
        a.get('/inventory/rules', 'inventory.rules', needsModule('clinic'), permission('inventory.manage'), inventory.rules);
        a.post('/inventory/rules', 'inventory.rules.store', needsModule('clinic'), permission('inventory.manage'), inventory.storeRule);
        a.put('/inventory/rules/:usage_rule', 'inventory.rules.update', needsModule('clinic'), permission('inventory.manage'), inventory.updateRule);
        a.delete('/inventory/rules/:usage_rule', 'inventory.rules.destroy', needsModule('clinic'), permission('inventory.manage'), inventory.destroyRule);
        a.post('/inventory/use', 'inventory.use', needsModule('clinic'), permission('inventory.use'), inventory.useRoute);
        a.post('/sessions/:session/brands', 'sessions.brands.pick', needsModule('clinic'), permission('inventory.use'), inventory.pickBrandRoute);
        // Default brands of a «نوع ماده» (decisions/0216): from «انبار», a treatment's or a category's «مواد».
        a.put('/material-defaults', 'material_defaults.save', needsModule('clinic'), permission('inventory.manage', 'settings.manage'), catalog.materialDefault);
        a.post('/sessions/:session/usage', 'sessions.usage.store', needsModule('clinic'), permission('inventory.use'), inventory.storeExtra);
        a.delete('/usage-extras/:usage_extra', 'sessions.usage.destroy', needsModule('clinic'), permission('inventory.use'), inventory.destroyExtra);
        a.get('/inventory/counts', 'inventory.counts', needsModule('clinic'), permission('inventory.manage'), inventory.counts);
        a.post('/inventory/counts', 'inventory.counts.store', needsModule('clinic'), permission('inventory.manage'), inventory.storeCount);
        a.get('/inventory/counts/:stock_count', 'inventory.counts.show', needsModule('clinic'), permission('inventory.manage'), inventory.showCount);
        a.put('/inventory/counts/:stock_count', 'inventory.counts.update', needsModule('clinic'), permission('inventory.manage'), inventory.updateCount);
        a.delete('/inventory/counts/:stock_count', 'inventory.counts.discard', needsModule('clinic'), permission('inventory.manage'), inventory.discardCountRoute);
        a.post('/inventory/counts/:stock_count/post', 'inventory.counts.post', needsModule('clinic'), permission('inventory.manage'), inventory.postCountRoute);
        a.post('/inventory/counts/:stock_count/factor', 'inventory.counts.factor', needsModule('clinic'), permission('inventory.manage'), inventory.factor);
        a.get('/inventory/shopping', 'inventory.shopping', needsModule('clinic'), permission('inventory.manage'), inventory.shopping);
        a.post('/inventory/shopping/draft', 'inventory.shopping.draft', needsModule('clinic'), permission('inventory.manage'), inventory.shoppingDraft);
        a.get('/inventory/barcode', 'inventory.barcode', needsModule('clinic'), permission('inventory.use'), inventory.barcode);
        a.post('/inventory/suppliers', 'inventory.suppliers.store', needsModule('clinic'), permission('inventory.manage'), inventory.storeSupplier);
        a.put('/inventory/suppliers/:supplier', 'inventory.suppliers.update', needsModule('clinic'), permission('inventory.manage'), inventory.updateSupplier);
        a.get('/inventory/purchases', 'inventory.purchases', needsModule('clinic'), permission('inventory.manage'), inventory.purchases);
        a.post('/inventory/purchases', 'inventory.purchases.store', needsModule('clinic'), permission('inventory.manage'), inventory.storePurchase);
        a.get('/inventory/purchases/:purchase', 'inventory.purchases.show', needsModule('clinic'), permission('inventory.manage'), inventory.showPurchase);
        a.put('/inventory/purchases/:purchase', 'inventory.purchases.update', needsModule('clinic'), permission('inventory.manage'), inventory.updatePurchase);
        a.delete('/inventory/purchases/:purchase', 'inventory.purchases.discard', needsModule('clinic'), permission('inventory.manage'), inventory.discard);
        a.post('/inventory/purchases/:purchase/post', 'inventory.purchases.post', needsModule('clinic'), permission('inventory.manage'), inventory.post);
        a.post('/inventory/purchases/:purchase/void', 'inventory.purchases.void', needsModule('clinic'), permission('inventory.manage'), inventory.voidRoute);
        a.post('/inventory/purchases/:purchase/scan', 'inventory.purchases.scan', needsModule('clinic'), permission('inventory.manage'), upload, inventory.uploadScan);
        a.get('/inventory/purchases/:purchase/scan', 'inventory.purchases.scan.show', needsModule('clinic'), permission('inventory.manage'), inventory.showScan);
        a.post('/patients/:patient/treatments', 'treatments.store', needsModule('clinic'), permission('treatments.manage'), patients.treatmentStore);
        a.get('/patients/:patient/cover-preview', 'treatments.cover_preview', needsModule('clinic'), permission('treatments.manage'), patients.coverPreviewJson);
        // «پیشنهاد درمان» (decisions/0132): level, extras and a discount within the role's cap.
        a.post('/patients/:patient/offers/preview', 'offers.preview', needsModule('clinic'), permission('offers.manage'), offers.preview);
        a.post('/patients/:patient/offers', 'offers.store', needsModule('clinic'), permission('offers.manage'), offers.store);
        a.post('/offers/:offer/approve', 'offers.approve', needsModule('clinic'), permission('offers.manage'), offers.approve);
        a.post('/offers/:offer/withdraw', 'offers.withdraw', needsModule('clinic'), permission('offers.manage'), offers.withdraw);
        a.post('/treatments/:treatment/stop', 'treatments.stop', needsModule('clinic'), permission('treatments.manage'), patients.treatmentStop);
        // «تغییر مسیر این بیمار» (decisions/0312): whoever works the stages sees it and suggests; the domain lets only a
        // doctor or the manager change it.
        a.get('/treatments/:treatment/path', 'treatments.path', needsModule('clinic'), permission('stages.work'), treatmentPath.show);
        a.post('/treatments/:treatment/path', 'treatments.path.change', needsModule('clinic'), permission('stages.work'), treatmentPath.change);
        a.post('/treatments/:treatment/path/suggest', 'treatments.path.suggest', needsModule('clinic'), permission('stages.work'), treatmentPath.suggest);
        a.post('/treatments/:treatment/finish', 'treatments.finish', needsModule('clinic'), permission('stages.work'), treatmentPath.finish);
        // «کار لابراتوار» (decisions/0203): dental labs' work, from «آماده ارسال» to «تحویل». /lab-work is the one lab
        // board «لابراتوار» (decisions/0293): finance opens it too, for what is owed.
        a.get('/lab-work', 'labwork.index', needsModule('clinic'), permission('labwork.manage', 'labwork.pay'), labWork.index);
        a.get('/lab-work/accounts', 'labwork.accounts', needsModule('clinic'), permission('labwork.pay'), labWork.accounts);
        a.post('/lab-work/accounts/:dental_lab/payments', 'labwork.pay', needsModule('clinic'), permission('labwork.pay'), labWork.pay);
        a.post('/lab-work/accounts/:dental_lab/invoices', 'labwork.invoices.store', needsModule('clinic'), permission('labwork.pay'), labWork.invoiceStore);
        a.post('/lab-work/invoices/:lab_invoice/file', 'labwork.invoices.file', needsModule('clinic'), permission('labwork.pay'), upload, labWork.invoiceUpload);
        a.get('/lab-work/invoices/:lab_invoice/file', 'labwork.invoices.file.show', needsModule('clinic'), permission('labwork.pay'), labWork.invoiceShow);
        a.get('/lab-work/:lab_job', 'labwork.show', needsModule('clinic'), permission('labwork.manage'), labWork.show);
        a.get('/lab-work/:lab_job/slip', 'labwork.slip', needsModule('clinic'), permission('labwork.manage'), labWork.slip);
        a.post('/lab-work/:lab_job/move', 'labwork.move', needsModule('clinic'), permission('labwork.manage'), labWork.move);
        a.put('/lab-work/:lab_job/plan', 'labwork.plan', needsModule('clinic'), permission('labwork.manage'), labWork.plan);
        // The doctor's order (decisions/0291): anyone on the job fills it; only a doctor signs it.
        a.put('/lab-work/:lab_job/order', 'labwork.order.update', needsModule('clinic'), permission('labwork.manage'), labWork.orderUpdate);
        a.post('/lab-work/:lab_job/order/sign', 'labwork.order.sign', needsModule('clinic'), permission('clinical.sign'), labWork.orderSign);
        a.post('/lab-work/:lab_job/order/sms', 'labwork.order.sms', needsModule('clinic'), permission('labwork.manage'), labWork.orderSms);
        a.post('/patients/:patient/lab-jobs', 'labwork.store', needsModule('clinic'), permission('labwork.manage'), labWork.store);
        // «تیم درمان» (decisions/0202): who does each role of a treatment.
        a.put('/treatments/:treatment/team', 'treatments.team', needsModule('clinic'), permission('treatments.manage'), patients.treatmentTeam);
        // «دور درمان» (decisions/0199): reception closes a general bundle; a manager reopens one (checked in the domain).
        a.post('/bundles/:bundle/close', 'bundles.close', needsModule('clinic'), permission('treatments.manage', 'patients.manage'), patients.bundleClose);
        a.post('/bundles/:bundle/reopen', 'bundles.reopen', needsModule('clinic'), permission('settings.manage'), patients.bundleReopen);
        a.put('/bundles/:bundle', 'bundles.rename', needsModule('clinic'), permission('treatments.manage', 'patients.manage'), patients.bundleRename);
        // «طرح درمان» (decisions/0298): whoever talks price (offers.manage) or starts treatments edits the plan; starting it
        // is starting treatments (owner 2026-10-30), so treatments.manage.
        a.get('/patients/:patient/plan', 'plans.show', needsModule('clinic'), permission('patients.view'), plans.show);
        a.put('/patients/:patient/plan', 'plans.update', needsModule('clinic'), permission('offers.manage', 'treatments.manage'), plans.update);
        // «پیش‌نمایش زنده» (decisions/0304): the plan priced as it would be saved, with no write.
        a.post('/patients/:patient/plan/preview', 'plans.preview', needsModule('clinic'), permission('offers.manage', 'treatments.manage'), throttle(120, 10), plans.preview);
        a.post('/plans/:bundle/start', 'plans.start', needsModule('clinic'), permission('treatments.manage'), plans.start);
        a.post('/plans/:bundle/propose', 'plans.propose', needsModule('clinic'), permission('offers.manage', 'treatments.manage'), throttle(30, 10), plans.propose);
        // «پروندهٔ درمان» (decisions/0305): whoever edits the file records the patient's answer on each row.
        a.post('/plans/:bundle/rows/:row/state', 'plans.row_state', needsModule('clinic'), permission('offers.manage', 'treatments.manage'), plans.rowState);
        // A package discount above its editor's cap waits for someone whose cap covers it, as offers' did (decisions/0307).
        a.post('/plans/:bundle/discount/approve', 'plans.approve_discount', needsModule('clinic'), permission('offers.manage'), plans.approveDiscount);
        a.post('/stages/:stage/complete', 'stages.complete', needsModule('clinic'), permission('stages.work'), patients.stageComplete);
        a.post('/stages/:stage/checklist', 'stages.checklist', needsModule('clinic'), permission('stages.work'), patients.stageChecklist);

        // ── «اپلیکیشن بیمار» (ORTHO Lab patient app, docs/lab-api.md): patients list, attach/detach, plan, finish, card JSON.
        // Hidden with 404 when the clinic's `app` module is off. Any staff may view; attaching and changing need patients.manage.
        a.get('/app/patients', 'app.patients', needsInternet, app.appModule, permission('patients.view'), app.patients);
        a.put('/app/default-access', 'app.default_access', needsInternet, app.appModule, permission('settings.manage'), app.defaultAccess);
        a.post('/patients/:patient/app', 'app.patients.attach', needsInternet, app.appModule, permission('patients.manage'), app.attach);
        a.delete('/patients/:patient/app', 'app.patients.detach', needsInternet, app.appModule, permission('patients.manage'), app.detach);
        a.put('/patients/:patient/app/finish', 'app.patients.finish', needsInternet, app.appModule, permission('patients.manage'), app.finish);
        a.put('/patients/:patient/app/plan', 'app.patients.plan', needsInternet, app.appModule, permission('patients.manage'), app.plan);
        a.get('/patients/:patient/app.json', 'app.patients.card', needsInternet, app.appModule, permission('patients.view'), app.card);
        // «اتصال اپلیکیشن» (decisions/0036): signing a phone in to the patient's data is a change to the record's access.
        a.post('/patients/:patient/app/pair-code', 'app.patients.pair_code', needsInternet, app.appModule, permission('patients.manage'), app.pairCode);
        // ORTHO Lab orders (lab module; clinician or owner, checked in the controller).
        a.get('/lab/orders', 'lab.orders', needsInternet, permission('patients.view'), labOrders.index);
        a.post('/patients/:patient/lab-orders', 'lab.orders.store', needsInternet, permission('patients.view'), labOrders.store);
        a.post('/lab/orders/:order/documents', 'lab.orders.documents', needsInternet, permission('patients.view'), labOrders.documents);
        a.post('/lab/orders/:order/submit', 'lab.orders.submit', needsInternet, permission('patients.view'), labOrders.submitOrder);
        a.post('/lab/orders/:order/refresh', 'lab.orders.refresh', needsInternet, permission('patients.view'), labOrders.refreshOrder);
        // The doctor's lab work (decisions/0021): plans to decide on, invoices and payments.
        a.get('/lab/orders/:order/plans.json', 'lab.orders.plans', needsInternet, permission('patients.view'), labOrders.plans);
        a.post('/lab/orders/:order/plans/:plan/decision', 'lab.orders.decide', needsInternet, permission('patients.view'), throttle(20, 10), labOrders.decide);
        a.get('/lab/finance', 'lab.finance', needsInternet, permission('patients.view'), labOrders.finance);
        a.get('/lab/finance/return', 'lab.finance.return', needsInternet, labOrders.financeReturn);
        a.post('/lab/invoices/:invoice/pay', 'lab.invoices.pay', needsInternet, permission('patients.view'), throttle(10, 10), labOrders.pay);
        a.get('/patients/:patient/lab-invoices.json', 'lab.patient_invoices', needsInternet, permission('patients.view'), labOrders.patientInvoices);
        // «لابراتوار» desk (decisions/0034): the lab's doctor panel moved here; any staff with patients.view,
        // deciding and paying for clinicians and the owner (domain/lab/desk.ts, account.ts).
        a.get('/lab', 'lab.index', needsInternet, permission('patients.view'), labDesk.home);
        a.get('/lab/cases', 'lab.cases', needsInternet, permission('patients.view'), labDesk.cases);
        a.post('/lab/doctor', 'lab.doctor', needsInternet, permission('patients.view'), labDesk.pickDoctor);
        a.get('/lab/cases/:case', 'lab.cases.show', needsInternet, permission('patients.view'), labDesk.show);
        a.put('/lab/cases/:case/order', 'lab.cases.order', needsInternet, permission('patients.view'), labDesk.saveOrder);
        a.post('/lab/cases/:case/submit', 'lab.cases.submit', needsInternet, permission('patients.view'), throttle(10, 1), labDesk.submit);
        a.delete('/lab/cases/:case', 'lab.cases.destroy', needsInternet, permission('patients.view'), labDesk.destroy);
        a.post('/lab/cases/:case/messages', 'lab.cases.messages', needsInternet, permission('patients.view'), throttle(30, 1), labDesk.message);
        a.post('/lab/cases/:case/documents', 'lab.cases.documents.upload', needsInternet, permission('patients.view'), throttle(30, 1), upload, labDesk.upload);
        a.get('/lab/cases/:case/documents/:document', 'lab.cases.documents.show', needsInternet, permission('patients.view'), labDesk.document);
        a.delete('/lab/cases/:case/documents/:document', 'lab.cases.documents.destroy', needsInternet, permission('patients.view'), labDesk.destroyDocument);
        a.post('/lab/cases/:case/records-supplied', 'lab.cases.records', needsInternet, permission('patients.view'), labDesk.recordsSupplied);
        a.post('/lab/cases/:case/revise', 'lab.cases.revise', needsInternet, permission('patients.view'), throttle(10, 1), labDesk.revise);
        a.post('/lab/cases/:case/reorder', 'lab.cases.reorder', needsInternet, permission('patients.view'), throttle(10, 1), labDesk.reorder);
        a.post('/lab/cases/:case/unapprove', 'lab.cases.unapprove', needsInternet, permission('patients.view'), throttle(10, 1), labDesk.unapprove);
        a.post('/lab/cases/:case/plans/:plan/decision', 'lab.cases.plans.decide', needsInternet, permission('patients.view'), throttle(20, 10), labDesk.decidePlan);
        a.get('/lab/cases/:case/plans/:plan/video', 'lab.cases.plans.video', needsInternet, permission('patients.view'), labDesk.video);
        a.post('/lab/cases/:case/action-sets/:set/decision', 'lab.cases.actions.decide', needsInternet, permission('patients.view'), throttle(20, 10), labDesk.decideActions);
        a.post('/lab/cases/:case/batches/:batch/approve', 'lab.cases.batches.approve', needsInternet, permission('patients.view'), labDesk.approveBatch);
        a.post('/lab/cases/:case/batches/:batch/request-date', 'lab.cases.batches.date', needsInternet, permission('patients.view'), throttle(10, 1), labDesk.requestDate);
        a.post('/lab/cases/:case/shipments/:shipment/delivered', 'lab.cases.shipments.delivered', needsInternet, permission('patients.view'), labDesk.delivered);
        a.get('/lab/account', 'lab.account', needsInternet, permission('patients.view'), labDesk.account);
        a.post('/lab/packages', 'lab.packages.buy', needsInternet, permission('patients.view'), throttle(10, 10), labDesk.buy);
        a.post('/lab/invoices/:invoice/card', 'lab.invoices.card', needsInternet, permission('patients.view'), throttle(10, 10), upload, labDesk.card);
        a.post('/lab/installments/:installment/credit', 'lab.installments.credit', needsInternet, permission('patients.view'), throttle(10, 10), labDesk.credit);
        a.post('/lab/addresses', 'lab.addresses.store', needsInternet, permission('patients.view'), labDesk.storeAddress);
        a.put('/lab/addresses/:address', 'lab.addresses.update', needsInternet, permission('patients.view'), labDesk.updateAddress);
        a.delete('/lab/addresses/:address', 'lab.addresses.destroy', needsInternet, permission('patients.view'), labDesk.destroyAddress);
        a.put('/lab/preferences', 'lab.preferences', needsInternet, permission('patients.view'), labDesk.preferences);
        a.post('/lab/support', 'lab.support', needsInternet, permission('patients.view'), throttle(10, 10), labDesk.support);

        // The booking form on a patient's record also works for a lab doctor's clinic (needsAnyModule); the calendar does not.
        const visitsFromRecord = needsAnyModule('clinic', 'lab');
        a.get('/calendar', 'calendar', needsModule('clinic'), permission('appointments.view'), calendar.show);
        a.get('/calendar/slots', 'calendar.slots', visitsFromRecord, permission('appointments.view'), calendar.slots);
        a.get('/calendar/doctors', 'calendar.doctors', visitsFromRecord, permission('appointments.view'), calendar.doctors);
        // «پروفایل پزشک» (decisions/0218): whoever sees the calendar sees who the doctors are and what waits on them.
        a.get('/doctors/:staff', 'doctors.show', needsModule('clinic'), permission('appointments.view'), doctors.show);
        a.post('/appointments', 'appointments.store', visitsFromRecord, permission('appointments.manage'), calendar.store);
        a.get('/appointments/consultation.json', 'appointments.consultation', visitsFromRecord, permission('appointments.manage'), consultations.quote);
        a.post('/appointments/undo', 'appointments.undo', visitsFromRecord, permission('appointments.manage'), calendar.undo);
        a.post('/appointments/:appointment/status', 'appointments.status', visitsFromRecord, permission('appointments.manage'), calendar.status);
        a.get('/appointments/:appointment/outcomes', 'appointments.outcomes', needsModule('clinic'), permission('appointments.view'), calendar.outcomes);
        a.post('/appointments/:appointment/complete', 'appointments.complete', needsModule('clinic'), permission('stages.work'), calendar.complete);
        a.post('/appointments/:appointment/move', 'appointments.move', visitsFromRecord, permission('appointments.manage'), calendar.move);
        a.get('/today', 'today', needsModule('clinic'), permission('appointments.view'), visits.today);
        a.get('/today/stamp.json', 'today.stamp', needsModule('clinic'), permission('appointments.view'), visits.stamp);
        a.get('/prep', 'prep', needsModule('clinic'), permission('appointments.view'), visits.prep);
        a.post('/visits', 'visits.store', needsModule('clinic'), permission('appointments.manage'), visits.store);
        a.post('/visits/:visit/end', 'visits.end', needsModule('clinic'), permission('appointments.manage'), visits.end);
        a.post('/visits/:visit/seat', 'visits.seat', needsModule('clinic'), permission('visits.seat'), visits.seat);
        a.post('/visits/:visit/unseat', 'visits.unseat', needsModule('clinic'), permission('visits.seat'), visits.unseat);
        // Leaving is the desk's (visits.seat); closing the stage with an outcome is checked again inside against the stage (decisions/0057).
        a.post('/visits/:visit/checkout', 'visits.checkout', needsModule('clinic'), permission('visits.seat'), visits.checkout);
        // Clinical sessions (decisions/0057): written by the doctor and the assistant at the chair.
        a.post('/visits/:visit/session', 'sessions.open', needsModule('clinic'), permission('clinical.draft'), sessions.open);
        a.get('/sessions/:session', 'sessions.show', needsModule('clinic'), permission('clinical.draft'), sessions.show);
        a.post('/sessions/:session/actions', 'sessions.actions.store', needsModule('clinic'), permission('clinical.draft'), sessions.storeAction);
        a.post('/sessions/:session/actions/batch', 'sessions.actions.batch', needsModule('clinic'), permission('clinical.draft'), sessions.storeActions);
        // «روز من»: a doctor's own day; the controller also requires a clinician (decisions/0062).
        // «اعلان‌ها» (decisions/0101): each person's own notifications only (checked in the domain).
        a.get('/notifications', 'notifications.index', notifications.index);
        a.post('/notifications/read-all', 'notifications.read_all', notifications.readAll);
        a.post('/notifications/:notification/open', 'notifications.open', notifications.open);
        // «تکمیل پرونده» (decisions/0082): each person sees and answers only the gaps they own (checked in the domain).
        a.get('/completion', 'completion.index', needsModule('clinic'), completion.index);
        a.post('/completion/marks', 'completion.mark', needsModule('clinic'), completion.mark);
        // «صندوق استثناها» (decisions/0084): each source is shown only to whoever holds its permission (checked in the domain).
        a.get('/exceptions', 'exceptions', needsModule('clinic'), completion.exceptions);
        // «ثبت گروهی» (decisions/0083): late actions for unrecorded visits, drafts for the doctor's signature.
        a.get('/completion/visits', 'completion.visits', needsModule('clinic'), permission('clinical.draft'), completion.visits);
        a.post('/completion/visits/batch', 'completion.visits.batch', needsModule('clinic'), permission('clinical.draft'), completion.recordMany);
        a.post('/completion/visits/:visit/record', 'completion.visits.record', needsModule('clinic'), permission('clinical.draft'), completion.recordOne);
        a.get('/my-day', 'doctor_day', needsModule('clinic'), permission('clinical.draft'), doctorDay.show);
        // The signature moves the treatment on, so it is the doctor's permission, not the chair's (decisions/0061).
        a.put('/sessions/:session/advice', 'sessions.advice.update', needsModule('clinic'), permission('clinical.draft'), treatmentAdvice.sessionSave);
        a.post('/sessions/:session/continue', 'sessions.continue', needsModule('clinic'), permission('clinical.draft'), sessions.continueWith);
        a.post('/sessions/:session/sign', 'sessions.sign', needsModule('clinic'), permission('clinical.sign'), sessions.sign);
        a.post('/sessions/:session/amend', 'sessions.amend', needsModule('clinic'), permission('clinical.sign'), sessions.amend);
        a.get('/clinical-preferences/mine', 'clinical_preferences.mine', needsModule('clinic'), permission('clinical.draft'), clinicalPreferences.mine);
        a.put('/clinical-preferences/mine', 'clinical_preferences.mine.update', needsModule('clinic'), permission('clinical.draft'), clinicalPreferences.saveMine);
        a.delete('/actions/:action', 'sessions.actions.destroy', needsModule('clinic'), permission('clinical.draft'), sessions.destroyAction);
        a.get('/visits/:visit/next.json', 'visits.next', needsModule('clinic'), permission('appointments.view'), visits.next);
        a.post('/visits/:visit/call', 'visits.call', needsModule('clinic'), permission('visits.seat'), visits.call);
        a.post('/calls/:call/withdraw', 'calls.withdraw', needsModule('clinic'), permission('visits.seat'), visits.withdraw);
        // Taking a call is a doctor's act: stages.work here, and domain/visits/queue.ts also requires a clinician.
        a.post('/calls/:call/start', 'calls.start', needsModule('clinic'), permission('stages.work'), visits.startDoctor);
        a.post('/calls/:call/finish', 'calls.finish', needsModule('clinic'), permission('stages.work'), visits.finishDoctor);
        a.get('/waitlist', 'waitlist', needsModule('clinic'), permission('appointments.view'), waitlist.index);
        a.post('/waitlist', 'waitlist.store', needsModule('clinic'), permission('appointments.manage'), waitlist.store);
        a.delete('/waitlist/:entry', 'waitlist.destroy', needsModule('clinic'), permission('appointments.manage'), waitlist.destroy);
        a.post('/waitlist/:entry/booked', 'waitlist.booked', needsModule('clinic'), permission('appointments.manage'), waitlist.booked);

        a.get('/settings/ortho-ir', 'settings.ortho_ir', needsInternet, needsModule('ortho_ir'), permission('settings.manage'), orthoIr.show);
        a.put('/settings/ortho-ir', 'settings.ortho_ir.update', needsInternet, needsModule('ortho_ir'), permission('settings.manage'), orthoIr.update);
        a.delete('/settings/ortho-ir', 'settings.ortho_ir.destroy', needsInternet, needsModule('ortho_ir'), permission('settings.manage'), orthoIr.destroy);

        // «ارتو»: the user's Ortho.ir work (decisions/0032). Ortho.ir decides each user's rights by their
        // Core account; the clinic only asks for the module, and patients.manage to add to «متقاضیان».
        a.group({ prefix: '/ortho-ir', name: 'ortho_ir.', middleware: [needsInternet, needsModule('ortho_ir'), throttle(120, 1)] }, (o) => {
            o.get('/', 'home', orthoIrApp.overview);
            o.get('/profile', 'profile', orthoIrApp.profile);
            o.put('/profile', 'profile.update', orthoIrApp.profileUpdate);
            o.get('/schedule', 'schedule', orthoIrApp.schedule);
            o.put('/schedule', 'schedule.update', orthoIrApp.scheduleUpdate);
            o.get('/booking', 'booking', orthoIrApp.booking);
            o.put('/booking', 'booking.update', orthoIrApp.bookingUpdate);
            o.get('/bookings', 'bookings', orthoIrApp.bookings);
            o.post('/bookings/:id/status', 'bookings.status', orthoIrApp.bookingStatus);
            o.get('/leads', 'leads', orthoIrApp.leads);
            o.post('/leads/bring', 'leads.bring_all', needsModule('clinic'), permission('patients.manage'), orthoIrApp.leadBringAll);
            o.post('/leads/:id/status', 'leads.status', orthoIrApp.leadStatus);
            o.post('/leads/:id/bring', 'leads.bring', needsModule('clinic'), permission('patients.manage'), orthoIrApp.leadBring);
            o.get('/affiliations', 'affiliations', orthoIrApp.affiliations);
            o.post('/affiliations', 'affiliations.store', orthoIrApp.affiliationStore);
            o.post('/affiliations/:id/respond', 'affiliations.respond', orthoIrApp.affiliationRespond);
            o.delete('/affiliations/:id', 'affiliations.destroy', orthoIrApp.affiliationDestroy);
            o.get('/secretaries', 'secretaries', orthoIrApp.secretaries);
            o.post('/secretaries', 'secretaries.store', orthoIrApp.secretaryStore);
            o.delete('/secretaries/:id', 'secretaries.destroy', orthoIrApp.secretaryDestroy);
            // «اتصال نرم‌افزار» (decisions/0039): the practice's PMS keys; Ortho.ir allows the doctor and the clinic manager only.
            o.get('/keys', 'keys', orthoIrApp.keys);
            o.post('/keys', 'keys.store', throttle(20, 60), orthoIrApp.keyStore);
            o.post('/keys/:id/revoke', 'keys.revoke', orthoIrApp.keyRevoke);
        });

        a.get('/leads', 'leads.index', needsModule('clinic'), permission('patients.view'), leads.index);
        a.post('/leads', 'leads.store', needsModule('clinic'), permission('patients.manage'), leads.store);
        a.get('/leads/:lead', 'leads.show', needsModule('clinic'), permission('patients.view'), leads.show);
        a.put('/leads/:lead', 'leads.update', needsModule('clinic'), permission('patients.manage'), leads.update);
        a.post('/leads/:lead/notes', 'leads.notes', needsModule('clinic'), permission('patients.manage'), leads.note);
        a.post('/leads/:lead/status', 'leads.status', needsModule('clinic'), permission('patients.manage'), leads.status);
        a.post('/leads/undo', 'leads.undo', needsModule('clinic'), permission('patients.manage'), leads.undo);
        a.post('/leads/:lead/messages', 'leads.message', needsModule('clinic'), permission('patients.manage'), throttle(30, 1), leads.message);
        a.post('/leads/:lead/convert', 'leads.convert', needsModule('clinic'), permission('patients.manage'), leads.convert);
        a.post('/patients/:patient/consultation', 'patients.consultation', needsModule('clinic'), permission('patients.manage'), leads.startForPatient);

        // «طلب از بیمه» (decisions/0214): the insurers' parts of covered treatments; closing moves the shortfall to the patient.
        a.get('/insurance-claims', 'claims.index', needsModule('clinic'), permission('payments.record'), insurance.claims);
        a.post('/insurance-claims/:insurance_claim/submit', 'claims.submit', needsModule('clinic'), permission('payments.record'), insurance.claimSubmit);
        a.post('/insurance-claims/:insurance_claim/receive', 'claims.receive', needsModule('clinic'), permission('payments.record'), insurance.claimReceive);
        a.post('/insurance-claims/:insurance_claim/close', 'claims.close', needsModule('clinic'), permission('payments.adjust'), insurance.claimClose);
        a.get('/payments', 'payments.index', needsModule('clinic'), permission('payments.record', 'payments.review'), payments.index);
        // «چک‌ها» (decisions/0327): the desk sees them; finance takes their steps and keeps the clinic's accounts.
        a.get('/cheques', 'cheques.index', needsModule('clinic'), permission('payments.record'), cheques.index);
        a.post('/cheques/:cheque/deposit', 'cheques.deposit', needsModule('clinic'), permission('payments.review'), cheques.deposit);
        a.post('/cheques/:cheque/clear', 'cheques.clear', needsModule('clinic'), permission('payments.review'), cheques.clear);
        a.post('/cheques/:cheque/bounce', 'cheques.bounce', needsModule('clinic'), permission('payments.review'), cheques.bounce);
        a.post('/cheques/:cheque/return', 'cheques.return', needsModule('clinic'), permission('payments.review'), cheques.giveBack);
        a.post('/cheques/:cheque/transfer', 'cheques.transfer', needsModule('clinic'), permission('payments.review'), cheques.transfer);
        a.post('/cheques/:cheque/extend', 'cheques.extend', needsModule('clinic'), permission('payments.review'), cheques.extend);
        a.get('/cheques/issued', 'cheques.issued', needsModule('clinic'), permission('payments.review'), cheques.issuedIndex);
        a.post('/cheques/issued', 'cheques.issue', needsModule('clinic'), permission('payments.review'), cheques.issue);
        a.post('/cheques/issued/:cheque/pass', 'cheques.issued.pass', needsModule('clinic'), permission('payments.review'), cheques.issuedPass);
        a.post('/cheques/issued/:cheque/bounce', 'cheques.issued.bounce', needsModule('clinic'), permission('payments.review'), cheques.issuedBounce);
        a.post('/cheques/issued/:cheque/void', 'cheques.issued.void', needsModule('clinic'), permission('payments.review'), cheques.issuedVoid);
        a.post('/chequebooks', 'chequebooks.store', needsModule('clinic'), permission('payments.adjust'), cheques.chequebookStore);
        a.put('/chequebooks/:chequebook', 'chequebooks.update', needsModule('clinic'), permission('payments.adjust'), cheques.chequebookUpdate);
        a.post('/chequebooks/:chequebook/void-leaf', 'chequebooks.void_leaf', needsModule('clinic'), permission('payments.review'), cheques.leafVoid);
        a.post('/bank-accounts', 'bank_accounts.store', needsModule('clinic'), permission('payments.adjust'), cheques.accountStore);
        a.put('/bank-accounts/:bank_account', 'bank_accounts.update', needsModule('clinic'), permission('payments.adjust'), cheques.accountUpdate);
        a.get('/payments/till', 'till.show', needsModule('clinic'), permission('payments.record'), till.show);
        a.post('/payments/till', 'till.close', needsModule('clinic'), permission('payments.record'), till.close);
        a.put('/payments/accounting-codes', 'payments.accounting_codes', needsModule('clinic'), permission('payments.adjust'), till.saveCodes);
        // «حضور و غیاب» (decisions/0336): the month and corrections for whoever manages colleagues; each person's own month.
        a.get('/attendance', 'attendance.index', permission('staff.manage'), attendance.index);
        a.post('/attendance/punches', 'attendance.punches.store', permission('staff.manage'), attendance.punchStore);
        a.post('/attendance/punches/:attendance_punch/void', 'attendance.punches.void', permission('staff.manage'), attendance.punchVoid);
        a.post('/attendance/file', 'attendance.file', permission('staff.manage'), throttle(10, 10), upload, attendance.file);
        // «حقوق و دستمزد» (decisions/0337): finance's; each colleague reads their own final payslips.
        a.get('/payroll', 'payroll.index', needsModule('clinic'), permission('payments.adjust'), payroll.index);
        a.post('/payroll/compute', 'payroll.compute', needsModule('clinic'), permission('payments.adjust'), payroll.compute);
        a.put('/payroll/contracts', 'payroll.contracts', needsModule('clinic'), permission('payments.adjust'), payroll.contract);
        a.post('/payroll/advances', 'payroll.advances.store', needsModule('clinic'), permission('payments.adjust'), payroll.advance);
        a.post('/payroll/advances/:payroll_advance/void', 'payroll.advances.void', needsModule('clinic'), permission('payments.adjust'), payroll.advanceVoid);
        a.get('/payroll/payslips/:payslip', 'payroll.payslips.show', needsModule('clinic'), permission('payments.adjust'), payroll.show);
        a.post('/payroll/payslips/:payslip/move', 'payroll.payslips.move', needsModule('clinic'), permission('payments.adjust'), payroll.move);
        a.get('/payroll/mine', 'payroll.mine', needsModule('clinic'), payroll.mine);
        a.get('/payroll/mine/:payslip', 'payroll.mine.show', needsModule('clinic'), payroll.mineShow);
        a.get('/attendance/mine', 'attendance.mine', attendance.mine);
        a.post('/attendance/clock', 'attendance.clock', throttle(10, 1), attendance.clock);
        a.get('/incentives', 'incentives.index', needsModule('clinic'), permission('payments.adjust'), incentives.index);
        a.put('/incentives/rules', 'incentives.rules', needsModule('clinic'), permission('payments.adjust'), incentives.saveRules);
        a.post('/incentives/:incentive/decide', 'incentives.decide', needsModule('clinic'), permission('payments.adjust'), incentives.decide);
        // «کارکرد پزشک» (decisions/0081): finance sees and settles everyone; a doctor reads their own (checked in the controller).
        a.get('/earnings', 'earnings.index', needsModule('clinic'), permission('payments.adjust'), earnings.index);
        a.put('/earnings/rules', 'earnings.rules', needsModule('clinic'), permission('payments.adjust'), earnings.saveRule);
        a.post('/earnings/settlements', 'earnings.settle', needsModule('clinic'), permission('payments.adjust'), earnings.settle);
        a.get('/earnings/treatments', 'earnings.treatments', needsModule('clinic'), permission('payments.adjust'), earnings.treatments);
        // «قرارداد پزشک» (decisions/0339): contracts, advances and charges, the statement and its payments.
        a.post('/earnings/contracts', 'earnings.contracts.store', needsModule('clinic'), permission('payments.adjust'), doctorContracts.store);
        a.put('/earnings/contracts/:doctor_contract', 'earnings.contracts.update', needsModule('clinic'), permission('payments.adjust'), doctorContracts.update);
        a.post('/earnings/contracts/:doctor_contract/file', 'earnings.contracts.file', needsModule('clinic'), permission('payments.adjust'), upload, doctorContracts.upload);
        a.get('/earnings/contracts/:doctor_contract/file', 'earnings.contracts.file.show', needsModule('clinic'), permission('payments.adjust'), doctorContracts.file);
        a.post('/earnings/advances', 'earnings.advances.store', needsModule('clinic'), permission('payments.adjust'), doctorContracts.giveAdvance);
        a.post('/earnings/advances/:doctor_advance/void', 'earnings.advances.void', needsModule('clinic'), permission('payments.adjust'), doctorContracts.voidAdvance);
        a.get('/earnings/settlements/:earning_settlement', 'earnings.settlements.show', needsModule('clinic'), permission('payments.adjust'), doctorContracts.show);
        a.post('/earnings/settlements/:earning_settlement/payments', 'earnings.settlements.pay', needsModule('clinic'), permission('payments.adjust'), doctorContracts.pay);
        // Fee rules per treatment or category (decisions/0241): finance sets them; the treatment page reads its matrix with either right.
        a.put('/earnings/treatment-rules', 'earnings.treatment_rule', needsModule('clinic'), permission('payments.adjust'), treatmentFees.saveRule);
        a.delete('/earnings/treatment-rules', 'earnings.treatment_rule.clear', needsModule('clinic'), permission('payments.adjust'), treatmentFees.clearRule);
        a.get('/services/:service/fees.json', 'services.fees', needsModule('clinic'), permission('services.manage', 'payments.adjust'), treatmentFees.serviceFees);
        a.get('/services/categories/:category/fees.json', 'services.categories.fees', needsModule('clinic'), permission('services.manage', 'payments.adjust'), treatmentFees.categoryFees);
        // A doctor reads their own; the controller lets only them or `payments.adjust` through.
        a.get('/doctors/:staff/fees.json', 'doctors.fees', needsModule('clinic'), permission('appointments.view'), treatmentFees.doctorFees);
        a.get('/earnings/mine', 'earnings.mine', needsModule('clinic'), earnings.mine);
        a.get('/earnings/mine/settlements/:earning_settlement', 'earnings.mine.settlement', needsModule('clinic'), doctorContracts.mineShow);
        a.get('/payments/export', 'payments.export', needsModule('clinic'), permission('payments.adjust'), throttle(10, 1), till.exportFile);
        a.post('/payments/:payment/review', 'payments.review', needsModule('clinic'), permission('payments.review'), payments.review);
        a.post('/appointments/:appointment/payments', 'appointments.payments.store', needsModule('clinic'), permission('payments.record'), payments.record);
        a.post('/patients/:patient/plans', 'plans.store', needsModule('clinic'), permission('payments.record'), payments.planStore);
        a.post('/plans/:plan/cancel', 'plans.cancel', needsModule('clinic'), permission('payments.record'), payments.planCancel);
        a.post('/plans/:plan/payments', 'plans.pay', needsModule('clinic'), permission('payments.record'), payments.planPay);
        a.post('/installments/:installment/payments', 'installments.pay', needsModule('clinic'), permission('payments.record'), payments.installmentPay);
        a.post('/documents/:document/receipt', 'documents.receipt.record', needsModule('clinic'), permission('payments.record'), payments.receiptRecord);
        a.post('/documents/:document/receipt/dismiss', 'documents.receipt.dismiss', needsModule('clinic'), permission('payments.record'), payments.receiptDismiss);
        a.post('/patients/:patient/receive', 'patients.receive', needsModule('clinic'), permission('payments.record'), throttle(30, 1), payments.receive);
        a.post('/patients/:patient/pay-links', 'pay_links.store', needsModule('clinic'), permission('payments.record'), throttle(20, 1), payLinks.store);
        a.post('/pay-links/:link/cancel', 'pay_links.cancel', needsModule('clinic'), permission('payments.record'), payLinks.cancel);
        a.post('/patients/:patient/advances', 'patients.advances.store', needsModule('clinic'), permission('payments.record'), throttle(30, 1), payments.advanceStore);
        a.get('/payments/:payment/advance-receipt', 'advances.receipt', needsModule('clinic'), permission('payments.record'), payments.advanceReceiptShow);
        // «چارت دندان» (decisions/0118, 0322): whoever writes clinical sessions saves the chart; whoever sees the
        // patient sees it, also as the picture the tooth pickers draw on.
        a.post('/patients/:patient/teeth', 'patients.teeth', needsModule('clinic'), permission('clinical.draft'), teeth.store);
        a.get('/patients/:patient/teeth', 'patients.teeth.show', needsModule('clinic'), permission('patients.view'), teeth.show);
        // A browser's drawing of the current chart, kept for letters and lab slips (decisions/0326): only clinical
        // staff, since what they send is printed under the clinic's name.
        a.post('/patients/:patient/teeth/picture', 'patients.teeth.picture', needsModule('clinic'), permission('clinical.draft'), throttle(60, 1), teeth.picture);
        a.put('/patients/:patient/insurance', 'patients.insurance', needsModule('clinic'), permission('patients.manage'), insurance.patient);
        a.post('/patients/:patient/pos', 'patients.pos', needsModule('clinic'), permission('payments.record'), throttle(30, 1), devices.send);
        a.get('/pos-requests/:pos_request', 'pos.show', needsModule('clinic'), permission('payments.record'), devices.show);
        a.post('/pos-requests/:pos_request/cancel', 'pos.cancel', needsModule('clinic'), permission('payments.record'), devices.cancel);
        a.get('/calls/recent', 'calls.recent', needsModule('clinic'), permission('patients.view'), devices.calls);
        // A call from a lead or a record through Telefonchy (decisions/0139).
        a.post('/phone-calls', 'phone_calls.store', needsModule('clinic'), permission('patients.view'), throttle(20, 1), telephony.store);
        a.get('/phone-calls/:call', 'phone_calls.show', needsModule('clinic'), permission('patients.view'), telephony.show);
        a.post('/phone-calls/:call/result', 'phone_calls.result', needsModule('clinic'), permission('patients.view'), telephony.result);
        // «نتیجه چه شد؟» after a call from the phone in hand (decisions/0300).
        a.post('/phone-calls/manual', 'phone_calls.manual', needsModule('clinic'), permission('patients.view'), throttle(30, 1), telephony.manual);
        a.post('/patients/:patient/ledger', 'ledger.store', needsModule('clinic'), permission('payments.adjust'), payments.ledgerStore);
        a.post('/ledger/:ledger/reverse', 'ledger.reverse', needsModule('clinic'), permission('payments.adjust'), payments.ledgerReverse);
        // The desk decides an extra the doctor's signature drafted (decisions/0185): whoever takes money.
        a.post('/extra-charges/:extra_charge/confirm', 'extra_charges.confirm', needsModule('clinic'), permission('payments.record'), payments.extraConfirm);
        a.post('/extra-charges/:extra_charge/dismiss', 'extra_charges.dismiss', needsModule('clinic'), permission('payments.record'), payments.extraDismiss);

        // «دانشنامه» (decisions/0340): every member reads the clinic's book; who reads or writes a doctor's book, and who
        // assigns assistants, is checked in domain/knowledge (books.ts), so these routes are open to the clinic's staff.
        a.get('/knowledge', 'knowledge.index', needsModule('clinic'), knowledge.index);
        a.get('/knowledge/clinic', 'knowledge.clinic', needsModule('clinic'), knowledge.clinicBook);
        a.get('/knowledge/doctors/:staff', 'knowledge.doctor', needsModule('clinic'), knowledge.doctorBook);
        a.post('/knowledge/items', 'knowledge.items.store', needsModule('clinic'), knowledge.itemStore);
        a.put('/knowledge/items/:knowledge_item', 'knowledge.items.update', needsModule('clinic'), knowledge.itemUpdate);
        a.delete('/knowledge/items/:knowledge_item', 'knowledge.items.destroy', needsModule('clinic'), knowledge.itemDestroy);
        a.post('/knowledge/items/:knowledge_item/files', 'knowledge.files.store', needsModule('clinic'), upload, knowledge.fileStore);
        a.get('/knowledge/items/:knowledge_item/files/:knowledge_file', 'knowledge.files.show', needsModule('clinic'), knowledge.fileShow);
        a.delete('/knowledge/items/:knowledge_item/files/:knowledge_file', 'knowledge.files.destroy', needsModule('clinic'), knowledge.fileDestroy);
        a.post('/knowledge/read', 'knowledge.read', needsModule('clinic'), knowledge.read);
        a.post('/knowledge/doctors/:staff/assistants', 'knowledge.assign', needsModule('clinic'), permission('staff.manage'), knowledge.assign);
        a.post('/knowledge/assignments/:assistant_assignment/end', 'knowledge.unassign', needsModule('clinic'), permission('staff.manage'), knowledge.unassign);
        a.get('/tasks', 'tasks.index', needsModule('clinic'), permission('tasks.view'), tasks.index);
        a.post('/tasks', 'tasks.store', needsModule('clinic'), permission('tasks.manage'), tasks.store);
        a.get('/tasks/recurring', 'tasks.recurring', needsModule('clinic'), permission('tasks.manage'), tasks.recurring);
        a.post('/tasks/recurring', 'tasks.recurring.store', needsModule('clinic'), permission('tasks.manage'), tasks.recurringStore);
        a.post('/tasks/recurring/recipes', 'tasks.recurring.recipes', needsModule('clinic'), permission('tasks.manage'), tasks.recipesStore);
        a.put('/tasks/recurring/:series', 'tasks.recurring.update', needsModule('clinic'), permission('tasks.manage'), tasks.recurringUpdate);
        a.post('/tasks/recurring/:series/active', 'tasks.recurring.active', needsModule('clinic'), permission('tasks.manage'), tasks.recurringActive);
        a.delete('/tasks/recurring/:series', 'tasks.recurring.destroy', needsModule('clinic'), permission('tasks.manage'), tasks.recurringDestroy);
        a.put('/tasks/checks/:check', 'tasks.checks.update', needsModule('clinic'), permission('tasks.manage'), tasks.checkUpdate);
        a.get('/tasks/team', 'tasks.team', needsModule('clinic'), permission('tasks.oversee'), tasks.team);
        // «پیگیری‌ها», the second tab of «فضای کار» (decisions/0320).
        a.get('/tasks/follow-ups', 'tasks.follow_ups', needsModule('clinic'), permission('tasks.view'), tasks.followUps);
        a.post('/tasks/:task/assign', 'tasks.assign', needsModule('clinic'), permission('tasks.oversee'), tasks.assign);
        a.post('/tasks/team/:staff/move', 'tasks.move_all', needsModule('clinic'), permission('tasks.oversee'), tasks.moveAll);
        a.post('/tasks/team/:staff/absences', 'tasks.absences.store', needsModule('clinic'), permission('tasks.oversee'), tasks.absenceStore);
        a.post('/tasks/absences/:absence/end', 'tasks.absences.end', needsModule('clinic'), permission('tasks.oversee'), tasks.absenceEnd);
        a.get('/tasks/subjects', 'tasks.subjects', needsModule('clinic'), permission('tasks.manage'), tasks.subjects);
        a.get('/tasks/:task', 'tasks.show', needsModule('clinic'), permission('tasks.view'), tasks.show);
        a.post('/tasks/:task/done', 'tasks.done', needsModule('clinic'), permission('tasks.view'), tasks.done);
        // The row's «من برمی‌دارم», «جواب نداد» and «لازم نیست» (decisions/0300); each checks the person works the task.
        a.post('/tasks/:task/claim', 'tasks.claim', needsModule('clinic'), permission('tasks.view'), tasks.claim);
        a.post('/tasks/:task/no-answer', 'tasks.no_answer', needsModule('clinic'), permission('tasks.view'), tasks.noAnswer);
        a.post('/tasks/:task/drop', 'tasks.drop', needsModule('clinic'), permission('tasks.view'), tasks.drop);
        // «ارجاع داخلی»: whoever works a task hands it on with a note (decisions/0320; the domain checks who works it).
        a.post('/tasks/:task/refer', 'tasks.refer', needsModule('clinic'), permission('tasks.view'), tasks.refer);
        a.post('/tasks/:task/undo', 'tasks.undo', needsModule('clinic'), permission('tasks.view'), tasks.undo);
        // «سلامت داده»: the records that disagree, for whoever oversees the clinic's work (decisions/0300).
        a.get('/data-health', 'data_health', needsModule('clinic'), permission('tasks.oversee'), autoWork.health);
        a.post('/tasks/:task/checklist', 'tasks.checklist.store', needsModule('clinic'), permission('tasks.view'), tasks.checklistStore);
        a.post('/tasks/:task/checklist/:line', 'tasks.checklist.toggle', needsModule('clinic'), permission('tasks.view'), tasks.checklistToggle);
        a.delete('/tasks/:task/checklist/:line', 'tasks.checklist.destroy', needsModule('clinic'), permission('tasks.view'), tasks.checklistDestroy);
        a.post('/tasks/:task/subtasks', 'tasks.subtasks.store', needsModule('clinic'), permission('tasks.manage'), tasks.subtaskStore);
        a.post('/tasks/:task/files', 'tasks.files.store', needsModule('clinic'), permission('tasks.view'), upload, tasks.fileStore);
        a.get('/tasks/:task/files/:task_file', 'tasks.files.show', needsModule('clinic'), permission('tasks.view'), tasks.fileShow);

        a.group({ middleware: [needsModule('clinic'), permission('services.manage')] }, (s) => {
            s.get('/services', 'services.index', catalog.servicesIndex);
            // Before `/services/:service`, which would otherwise take «readiness.json» and «doctors» as ids.
            s.get('/services/readiness.json', 'services.readiness', catalog.servicesReadiness);
            s.put('/services/doctors/bulk', 'services.doctors.bulk', catalog.treatmentDoctorsBulk);
            s.post('/services', 'services.store', catalog.serviceStore);
            s.post('/services/plan', 'services.plan', catalog.servicePlan);
            s.post('/services/general-set', 'services.general_set', catalog.serviceGeneralSet);
            s.post('/services/categories', 'services.categories.store', catalog.categoryStore);
            s.put('/services/categories/:category', 'services.categories.update', catalog.categoryUpdate);
            s.delete('/services/categories/:category', 'services.categories.destroy', catalog.categoryDestroy);
            s.put('/services/categories/:category/doctors/:staff', 'services.categories.doctors', catalog.categoryDoctorUpdate);
            s.put('/services/:service/doctors/:staff', 'services.doctors', catalog.treatmentDoctorUpdate);
            // Layered contracts (decisions/0230): a category's or a treatment's own contract or consent.
            s.put('/services/categories/:category/process', 'services.categories.process', catalog.categoryProcessUpdate);
            s.put('/services/categories/:category/contract/:kind', 'services.categories.contract', catalog.categoryContractSave);
            s.put('/services/:service/contract/:kind', 'services.contract', catalog.serviceContractSave);
            // «توصیه‌ها» (decisions/0289): saved at once, like doctors and insurance.
            s.put('/services/:service/app-link', 'services.app_link', treatmentAdvice.appLink);
            s.post('/services/:service/advice', 'services.advice.store', treatmentAdvice.store);
            s.put('/services/:service/advice/:advice', 'services.advice.update', treatmentAdvice.update);
            s.delete('/services/:service/advice/:advice', 'services.advice.destroy', treatmentAdvice.destroy);
            s.put('/services/:service/visit-advice', 'services.visit_advice', treatmentAdvice.visitAdvice);
            // «مشاوره» of a treatment (decisions/0308): saved at once, like doctors and insurance.
            s.put('/services/:service/consultation', 'services.consultation', consultations.save);
            s.get('/services/:service', 'services.edit', catalog.serviceEdit);
            s.put('/services/:service', 'services.update', catalog.serviceUpdate);
            s.put('/services/:service/draft', 'services.draft', catalog.serviceDraft);
            // «بیمه در صف قیمت» (decisions/0223): an insurer's tariff for one price level, saved at once like coverage.
            s.put('/services/:service/insurance-tariffs', 'services.tariffs.save', catalog.tariffSave);
            s.delete('/services/:service/insurance-tariffs/:tariff', 'services.tariffs.destroy', catalog.tariffDestroy);
            s.post('/services/:service/publish', 'services.publish', catalog.servicePublish);
            s.get('/clinical-preferences/clinic', 'clinical_preferences.clinic', clinicalPreferences.clinic);
            s.put('/clinical-preferences/clinic', 'clinical_preferences.clinic.update', clinicalPreferences.saveClinic);
        });

        a.group({ middleware: [needsModule('clinic'), permission('processes.manage')] }, (p) => {
            p.get('/processes', 'processes.index', catalog.processesIndex);
            p.post('/processes', 'processes.store', catalog.processStore);
            p.post('/processes/simulate', 'processes.simulate', catalog.processSimulate);
            p.post('/processes/trial', 'processes.trial', catalog.processTrial);
            p.get('/processes/:process', 'processes.edit', catalog.processEdit);
            p.put('/processes/:process', 'processes.update', catalog.processUpdate);
            p.put('/processes/:process/draft', 'processes.draft', catalog.processDraft);
            p.delete('/processes/:process/draft', 'processes.discard', catalog.processDiscard);
            p.post('/processes/:process/publish', 'processes.publish', catalog.processPublish);
            p.post('/processes/:process/migrate', 'processes.migrate', catalog.processMigrate);
            // «کپی از مسیر درمان دیگر» on a treatment's «مسیر درمان» (decisions/0287).
            p.post('/services/:service/path/copy', 'services.path.copy', catalog.servicePathCopy);
            p.post('/processes/:process/impact', 'processes.impact', catalog.processImpact);
            p.get('/automation', 'automation.index', automation.index);
            p.post('/automation', 'automation.store', automation.store);
            p.post('/automation/draft', 'automation.draft', needsInternet, throttle(20, 10), automation.draft);
            p.put('/automation/:rule', 'automation.update', automation.update);
            p.post('/automation/:rule/toggle', 'automation.toggle', automation.toggle);
            p.delete('/automation/:rule', 'automation.destroy', automation.destroy);
        });

        a.group({ prefix: '/settings', name: 'settings.' }, (s) => {
            // «تنظیمات» (decisions/0047): only links, each shown to whom its own page lets in.
            s.get('', 'index', settings.index);
            // «نسخهٔ ابری» (decisions/0358): the clinic mode and the sync status.
            registerEditionRoutes(s);
            registerActivateCloudRoutes(s);
            registerWindowsRuntimeRoutes(s); // desktop: windows-runtime («سرور مطب», decisions/0368)
            // «پشتیبان‌گیری» (decisions/0369): the desktop's nightly backup.
            registerWindowsBackupRoutes(s);
            s.get('/clinic', 'clinic', permission('settings.manage'), settings.clinic);
            s.put('/clinic', 'clinic.update', permission('settings.manage'), settings.clinicUpdate);
            s.put('/clinic/branches', 'clinic.branches', permission('settings.manage'), settings.branchesUpdate);
            // «ظاهر و سربرگ» (decisions/0282): logo, doctors' stamps and the layout of printed pages.
            s.get('/appearance', 'appearance', permission('settings.manage'), appearance.show);
            s.put('/appearance/print', 'appearance.print', permission('settings.manage'), appearance.savePrint);
            s.put('/appearance/theme', 'appearance.theme', permission('settings.manage'), appearance.saveColours);
            s.post('/appearance/preview', 'appearance.preview', permission('settings.manage'), throttle(120, 10), appearance.preview);
            s.post('/appearance/images/:purpose', 'appearance.images.store', permission('settings.manage'), throttle(30, 10), upload, appearance.upload);
            s.delete('/appearance/images/:purpose', 'appearance.images.destroy', permission('settings.manage'), appearance.remove);
            s.get('/import', 'import', permission('settings.manage'), imports.index);
            s.post('/import/preview', 'import.preview', permission('settings.manage'), throttle(30, 10), upload, imports.preview);
            s.post('/import/:batch/run', 'import.run', permission('settings.manage'), imports.run);
            s.get('/messaging', 'messaging', permission('settings.manage'), settings.messaging);
            s.get('/packages', 'packages', permission('settings.manage'), packages.index);
            s.get('/export', 'export', permission('settings.manage'), exporter.show);
            s.get('/export/download', 'export.download', permission('settings.manage'), throttle(5, 60), exporter.download);
            // «پشتیبان‌گیری» (decisions/0342): encrypted backups to Core's storage and the clinic's own places.
            s.get('/backup', 'backup', permission('settings.manage'), backup.show);
            s.put('/backup', 'backup.update', permission('settings.manage'), backup.update);
            s.post('/backup/run', 'backup.run', permission('settings.manage'), throttle(5, 60), backup.run);
            s.post('/backup/key', 'backup.key', permission('settings.manage'), throttle(5, 60), backup.key);
            s.post('/backup/destinations', 'backup.destinations.store', permission('settings.manage'), throttle(30, 10), backup.destinationStore);
            s.put('/backup/destinations/:destination', 'backup.destinations.update', permission('settings.manage'), throttle(30, 10), backup.destinationUpdate);
            s.post('/backup/destinations/:destination/check', 'backup.destinations.check', permission('settings.manage'), throttle(20, 10), backup.destinationCheck);
            // «بکاپ موردی» and «آزمایش بازگردانی» (decisions/0346).
            s.post('/backup/filtered', 'backup.filtered', permission('settings.manage'), throttle(5, 60), backup.filteredRun);
            s.post('/backup/filters', 'backup.filters.store', permission('settings.manage'), throttle(30, 10), backup.filterStore);
            s.put('/backup/filters/:filter', 'backup.filters.update', permission('settings.manage'), throttle(30, 10), backup.filterUpdate);
            s.delete('/backup/filters/:filter', 'backup.filters.destroy', permission('settings.manage'), backup.filterDestroy);
            s.post('/backup/test', 'backup.test', permission('settings.manage'), throttle(5, 60), backup.restoreTest);
            // «لبخند ارتو» (decisions/0037): any clinic may list itself; the widget needs Core's `smile_widget` module.
            s.get('/smile', 'smile', permission('settings.manage'), smile.show);
            s.put('/smile', 'smile.update', permission('settings.manage'), smile.update);
            s.post('/smile/widget-key', 'smile.widget_key', permission('settings.manage'), throttle(10, 10), smile.widgetKey);
            s.get('/modules', 'modules', permission('settings.manage'), modules.index);
            s.post('/modules/buy', 'modules.buy', needsInternet, permission('settings.manage'), throttle(10, 10), modules.buy);
            s.post('/modules/:module/activate', 'modules.activate', needsInternet, permission('settings.manage'), throttle(10, 10), modules.activate);
            s.post('/packages', 'packages.buy', needsInternet, permission('settings.manage'), throttle(10, 10), packages.buy);
            s.post('/messaging/connect', 'messaging.connect', needsInternet, permission('settings.manage'), settings.messagingConnect);
            s.post('/wallet/topup', 'wallet.topup', needsInternet, permission('settings.manage'), throttle(10, 10), settings.walletTopUp);
            s.get('/wallet/return', 'wallet.return', settings.walletReturn);
            s.get('/staff', 'staff', permission('staff.manage'), settings.staff);
            // «دستگاه‌های مطب» (decisions/0116): the clinic's bridge programs and their keys.
            // «بیمه‌ها» (decisions/0117, 0212): the clinic's contracted insurers.
            s.get('/insurers', 'insurers', needsModule('clinic'), permission('settings.manage'), insurance.index);
            s.post('/insurers', 'insurers.store', needsModule('clinic'), permission('settings.manage'), insurance.store);
            s.put('/insurers/:insurer', 'insurers.update', needsModule('clinic'), permission('settings.manage'), insurance.update);
            // «پوشش بیمه» (decisions/0212): what a contract covers for every treatment, a category or one treatment.
            s.put('/insurers/:insurer/coverage', 'insurers.coverage', needsModule('clinic'), permission('settings.manage'), insurance.coverageSave);
            s.delete('/insurers/:insurer/coverage/:coverage', 'insurers.coverage.destroy', needsModule('clinic'), permission('settings.manage'), insurance.coverageDestroy);
            // «تلفن مطب» (decisions/0139): the clinic's Telefonchy connection and extensions.
            s.get('/telephony', 'telephony', needsModule('clinic'), permission('settings.manage'), telephony.index);
            s.put('/telephony', 'telephony.update', needsModule('clinic'), permission('settings.manage'), throttle(10, 10), telephony.update);
            s.delete('/telephony', 'telephony.destroy', needsModule('clinic'), permission('settings.manage'), telephony.destroy);
            s.put('/telephony/staff/:staff', 'telephony.exten', needsModule('clinic'), permission('settings.manage'), telephony.extension);
            s.get('/devices', 'devices', permission('settings.manage'), devices.index);
            s.post('/devices', 'devices.store', permission('settings.manage'), throttle(10, 10), devices.store);
            s.delete('/devices/:device', 'devices.destroy', permission('settings.manage'), devices.destroy);
            // «اعلان‌ها» (decisions/0101): every rule is the clinic's own.
            // «یادآورها و کارهای خودکار»: every reminder and automatic task in one place (decisions/0300).
            s.get('/reminders', 'reminders', needsModule('clinic'), permission('settings.manage'), autoWork.index);
            s.put('/reminders', 'reminders.update', needsModule('clinic'), permission('settings.manage'), autoWork.update);
            // «شرط‌های پیش‌فرض درمان» (decisions/0297): the conditions every treatment inherits, set once.
            s.get('/treatment-conditions', 'treatment_conditions', needsModule('clinic'), permission('services.manage'), autoWork.conditions);
            s.put('/treatment-conditions', 'treatment_conditions.update', needsModule('clinic'), permission('services.manage'), autoWork.conditionsUpdate);
            // «بسته‌های آماده» (decisions/0298): ready-made treatment plans that only prefill a plan's rows.
            s.get('/plan-templates', 'plan_templates', needsModule('clinic'), permission('services.manage'), plans.templates);
            s.post('/plan-templates', 'plan_templates.store', needsModule('clinic'), permission('services.manage'), plans.templateSave);
            s.put('/plan-templates/:template', 'plan_templates.update', needsModule('clinic'), permission('services.manage'), plans.templateSave);
            s.get('/notifications', 'notifications', permission('settings.manage'), notifications.rules);
            s.put('/notifications', 'notifications.update', permission('settings.manage'), notifications.saveRule);
            s.put('/notifications/limits', 'notifications.limits', permission('settings.manage'), notifications.saveLimits);
            s.post('/notifications/test', 'notifications.test', permission('settings.manage'), throttle(10, 1), notifications.test);
            s.post('/staff', 'staff.store', permission('staff.manage'), settings.staffStore);
            s.post('/staff/support', 'staff.support', permission('staff.manage'), throttle(10, 10), settings.supportGrant);
            s.post('/staff/:staff/support/revoke', 'staff.support.revoke', permission('staff.manage'), settings.supportRevoke);
            s.put('/staff/:staff', 'staff.update', permission('staff.manage'), settings.staffUpdate);
            // Customizable permissions (decisions/0045): a role for this clinic, and one person's exceptions.
            s.put('/roles/:role/permissions', 'roles.permissions', permission('staff.manage'), settings.rolePermissionsUpdate);
            s.put('/staff/:staff/permissions', 'staff.permissions', permission('staff.manage'), settings.staffPermissionsUpdate);
            // «پزشکان» (decisions/0195): specialty, visit types, hours and leave per doctor.
            s.get('/doctors', 'doctors', needsModule('clinic'), permission('settings.manage'), settings.doctors);
            s.put('/doctors/:staff', 'doctors.update', needsModule('clinic'), permission('settings.manage'), settings.doctorUpdate);
            s.get('/schedule', 'schedule', needsModule('clinic'), permission('settings.manage'), settings.schedule);
            s.post('/resources', 'resources.store', needsModule('clinic'), permission('settings.manage'), settings.resourceStore);
            s.put('/resources/:resource', 'resources.update', needsModule('clinic'), permission('settings.manage'), settings.resourceUpdate);
            s.put('/hours', 'hours.update', needsModule('clinic'), permission('settings.manage'), settings.hoursUpdate);
            s.post('/blocks', 'blocks.store', needsModule('clinic'), permission('settings.manage', 'appointments.manage'), settings.blockStore);
            s.delete('/blocks/:block', 'blocks.destroy', needsModule('clinic'), permission('settings.manage', 'appointments.manage'), settings.blockDestroy);
            s.get('/appointment-types', 'types', needsModule('clinic'), permission('settings.manage'), settings.types);
            s.post('/appointment-types', 'types.store', needsModule('clinic'), permission('settings.manage'), settings.typeStore);
            s.put('/appointment-types/:type', 'types.update', needsModule('clinic'), permission('settings.manage'), settings.typeUpdate);
            s.post('/capacity-rules', 'rules.store', needsModule('clinic'), permission('settings.manage'), settings.ruleStore);
            s.delete('/capacity-rules/:rule', 'rules.destroy', needsModule('clinic'), permission('settings.manage'), settings.ruleDestroy);
            s.get('/document-texts', 'document_texts', permission('settings.manage'), documentKinds.texts);
            s.put('/document-texts', 'document_texts.update', permission('settings.manage'), documentKinds.saveTexts);
            s.put('/contract-clauses', 'contract_clauses.update', permission('settings.manage'), documentKinds.saveClauseRoute);
            s.get('/dental-labs', 'dental_labs', needsModule('clinic'), permission('settings.manage'), labWork.labs);
            s.post('/dental-labs', 'dental_labs.store', needsModule('clinic'), permission('settings.manage'), labWork.labStore);
            s.put('/dental-labs/:dental_lab', 'dental_labs.update', needsModule('clinic'), permission('settings.manage'), labWork.labUpdate);
            s.post('/dental-labs/:dental_lab/prices', 'dental_labs.prices.store', needsModule('clinic'), permission('settings.manage'), labWork.priceStore);
            s.put('/dental-labs/:dental_lab/prices/:dental_lab_price', 'dental_labs.prices.update', needsModule('clinic'), permission('settings.manage'), labWork.priceUpdate);
            s.get('/letter-templates', 'letter_templates', needsModule('clinic'), permission('settings.manage'), letters.templates);
            s.put('/letter-templates', 'letter_templates.update', needsModule('clinic'), permission('settings.manage'), letters.saveTemplateRoute);
            // «منبع، کمپین و پیام متقاضی» (decisions/0302).
            s.get('/lead-setup', 'lead_setup', needsModule('clinic'), permission('settings.manage'), leads.setup);
            s.post('/lead-sources', 'lead_sources.store', needsModule('clinic'), permission('settings.manage'), leads.sourceStore);
            s.put('/lead-sources/:code', 'lead_sources.update', needsModule('clinic'), permission('settings.manage'), leads.sourceUpdate);
            s.post('/campaigns', 'campaigns.store', needsModule('clinic'), permission('settings.manage'), leads.campaignStore);
            s.put('/campaigns/:campaign', 'campaigns.update', needsModule('clinic'), permission('settings.manage'), leads.campaignUpdate);
            s.post('/message-templates', 'message_templates.store', needsModule('clinic'), permission('settings.manage'), leads.templateStore);
            s.put('/message-templates/:template', 'message_templates.update', needsModule('clinic'), permission('settings.manage'), leads.templateUpdate);
            s.get('/lead-reasons', 'lead_reasons', needsModule('clinic'), permission('settings.manage'), leads.reasons);
            s.post('/lead-reasons', 'lead_reasons.store', needsModule('clinic'), permission('settings.manage'), leads.reasonStore);
            s.put('/lead-reasons/:outcome/:code', 'lead_reasons.update', needsModule('clinic'), permission('settings.manage'), leads.reasonUpdate);
            s.get('/document-kinds', 'document_kinds', permission('settings.manage'), documentKinds.index);
            // «فرم‌های مطب» (decisions/0331).
            s.get('/forms', 'forms', permission('settings.manage'), forms.index);
            s.post('/forms', 'forms.store', permission('settings.manage'), forms.store);
            s.put('/forms/:clinic_form', 'forms.update', permission('settings.manage'), forms.update);
            // «داروهای نسخه» (decisions/0334).
            s.get('/drugs', 'drugs', permission('settings.manage'), prescriptions.drugs);
            s.post('/drugs', 'drugs.store', permission('settings.manage'), prescriptions.drugStore);
            s.post('/drugs/starter', 'drugs.starter', permission('settings.manage'), prescriptions.drugStarter);
            s.put('/drugs/:clinic_drug', 'drugs.update', permission('settings.manage'), prescriptions.drugUpdate);
            s.get('/payroll', 'payroll', permission('payments.adjust'), payroll.settings);
            s.put('/payroll', 'payroll.update', permission('payments.adjust'), payroll.saveSettings);
            s.get('/attendance', 'attendance', permission('staff.manage'), attendance.settings);
            s.put('/attendance', 'attendance.update', permission('staff.manage'), attendance.saveSettings);
            s.put('/attendance/people', 'attendance.people', permission('staff.manage'), attendance.match);
            s.post('/attendance/finto-sync', 'attendance.finto_sync', permission('staff.manage'), throttle(6, 10), attendance.fintoSync);
            s.get('/club', 'club', needsModule('clinic'), permission('settings.manage'), club.settings);
            s.put('/club', 'club.update', needsModule('clinic'), permission('settings.manage'), club.saveSettings);
            s.post('/club-rewards', 'club_rewards.store', needsModule('clinic'), permission('settings.manage'), club.rewardStore);
            s.put('/club-rewards/:club_reward', 'club_rewards.update', needsModule('clinic'), permission('settings.manage'), club.rewardUpdate);
            s.post('/document-kinds', 'document_kinds.store', permission('settings.manage'), documentKinds.store);
            s.put('/document-kinds/:kind', 'document_kinds.update', permission('settings.manage'), documentKinds.update);
            s.get('/medical', 'medical', permission('settings.manage'), settings.medical);
            s.post('/medical-items', 'medical.store', permission('settings.manage'), settings.medicalStore);
            s.put('/medical-items/:item', 'medical.update', permission('settings.manage'), settings.medicalUpdate);
            s.get('/policies', 'policies', needsModule('clinic'), permission('settings.manage'), settings.policies);
            s.put('/policies', 'policies.update', needsModule('clinic'), permission('settings.manage'), settings.policyUpdate);
            // ORTHO Lab modules (owner) and the patient app's settings (owner or clinician, module on).
            s.put('/modules', 'modules.update', permission('settings.manage'), appSettings.modulesUpdate);
            s.get('/app', 'app', appSettings.appModule, appSettings.show);
            s.put('/app', 'app.update', appSettings.appModule, appSettings.update);
            // The plugins' settings screens (decisions/0354), after the app's own.
            for (const plugin of installedPlugins()) plugin.settingsRoutes?.(s);
        });

        // Patient-app packages: capacity bought from the lab; its gateway returns to app.packages.return.
        a.group({ prefix: '/app', name: 'app.', middleware: [needsInternet, appSettings.appModule] }, (p) => {
            p.get('/packages', 'packages', appPackages.index);
            p.post('/packages/buy', 'packages.buy', throttle(10, 10), appPackages.buy);
            p.get('/packages/return', 'packages.return', appPackages.paymentReturn);
        });

        // The plugins' own screens (decisions/0354): signed in like every page here, each route with its own guards.
        for (const plugin of installedPlugins()) plugin.routes?.(a);
    });
}
