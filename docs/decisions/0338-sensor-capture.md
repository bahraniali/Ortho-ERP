# 0338 Periapical images from the sensor straight into the record

- Date: 2026-11-14 (phase 6 of the plan of 2026-11-13; owner 2026-11-14: clinics in Iran are licensed for periapical
  units, «کیراستریم رو دارم», «برای دستگاه های دیگه هم بساز، همینطور برای دستگاههای پرتابل», «بساز»)
- Status: accepted.

## Why
An intraoral sensor's software (Carestream CS Imaging, Vatech, Dexis, Sopix and others) saves each image on the unit's
computer. Before this, «پل مطب» sent that folder's files to «مدارک بی‌پرونده» and someone filed each one by hand
(decisions/0120). The owner wants the image in the patient's record, for every brand and for portable units, from the
web app.

## Decision
1. No brand driver: every sensor's software can save its images to a folder, and the bridge already watches one. One
   path covers every brand and model; a TWAIN driver per brand would need native code on the computer and would still
   miss brands. Carestream is the first to try on the owner's unit.
2. «عکس از سنسور» on the record's documents tab (`patients.manage` or `stages.work`): the person picks the unit's
   computer (a bridge with «همگام‌سازی پوشه») and the radiograph kind (periapical first), presses «آماده برای عکس» and
   takes the pictures with the sensor's software. Each image the bridge sends while the capture is open is filed in this
   patient's record for that person (`capture_sessions`, migration 0294; domain/devices/capture.ts). The card shows
   them arrive.
3. One open capture per computer; a new one closes the earlier; it closes itself 15 minutes after its last image, so a
   picture of the next patient never lands in this record. Without an open capture the folder works as before.
4. An image the record refuses (the same picture already filed, say) stays in «مدارک بی‌پرونده» with the reason; the
   bridge never fails over it.
5. TIFF, which many sensors save, arrives as a PNG of the same pixels; JPEG, PNG and DICOM pass as they are.
6. Portable units: the laptop or tablet the sensor plugs into runs its own bridge; images taken away from the clinic's
   network wait in the folder and arrive later, into «مدارک بی‌پرونده» (no capture is open then), to be filed by hand.
7. Audit: `capture.started`, `capture.closed`, and each image's `document.filed`.
8. Tests: server/test/sensorCapture.test.ts (the bridge's real folder loop against the server).

## To review
Decided by the development team under the owner's go 2026-11-14; to review:
- To try on the owner's Carestream unit: where CS Imaging saves (or exports) each image, and in which format.
- BMP is not converted; the guide asks for JPEG, PNG, TIFF or DICOM.
