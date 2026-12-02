# 0326 Printed letters and lab slips always show the patient's chart

- Date: 2026-11-13 (owner's report: «در چاپ نامه هنوز چارت اولیه هست», after 0.23.0)
- Status: accepted. Completes 0322.

## Why
The server cannot draw the odontogram; only a browser can. 0322 printed the chart only when the last save's picture
was still current. For a patient whose chart was never saved in the odontogram, or who had sessions signed since, the
printed letter fell back to the old arch. That covers almost every patient after the update. The lab slip always
printed the arch.

## Decision
1. A browser that draws a patient's current chart hands the picture to the server (`patients.teeth.picture`,
   `clinical.draft`). The server keeps it in `tooth_chart_pictures` (migration 0284), one row per view, sealed and
   cleaned by lib/svg.ts. It is keyed by the SHA-256 of the chart it shows (`chartStamp`), so it is shown only while
   the chart is unchanged.
2. Three places draw and hand over the picture: the patient's chart editor, every tooth picker, and the pages that
   print. A draft letter's page reloads once it has the picture, so its print shows the chart. The lab job's page
   does the same for the slip.
3. The lab slip frames the job's teeth on the chart (chartMarks.ts) the way letters do. The arch stays only as the
   fallback when no browser has drawn the chart yet.

## To review
Decided by the development team under the owner's report 2026-11-13; to review:
- A printed page opened without its page in the app (a bookmarked print link) may still show the arch the first
  time.
- Only staff with `clinical.draft` hand pictures over, since what they send prints under the clinic's name.
