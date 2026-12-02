# 0211 Letters, process and lab on the treatment page

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 3)
- Status: accepted. On 2026-11-02 the owner asked for one page per treatment, with the old settings pages kept as libraries, and gave the go for all six phases.

## Decision
- The treatment page now has seven tabs: «معرفی و فرم», «قیمت و اقساط», «نوبت‌ها», «پزشکان و تیم», «فرآیند و مدارک», «نامه و قرارداد» and «لابراتوار».
  - The process moved out of «نوبت‌ها». It now has a «باز کردن در فرآیندساز» link, because the process map is too big to edit inside the page.
- The service's versioned definition gains two fields:
  - `letters`: the codes of the letter templates the treatment usually needs.
  - `lab`: its usual dental lab and a line from that lab's price list.
  - Both are checked on save and on publish (domain/services/links.ts `linkRefErrors`).
- Effect on the patient page:
  - In «نامهٔ تازه», the chosen treatment's letters come first, marked «نامهٔ این درمان».
  - A new lab job starts from the treatment's lab and work. Both can still be changed each time.
- A started treatment reads the links from the version it started with, the same way it reads its price and process.
- Work letters (extraction, surgery, restoration) cannot be picked here. They are made from the requested work (decisions/0201).
- `libraryUse` lists, for each letter template, lab, process, contract clause and general appointment type, the treatments that use it. It reads each treatment's working definition (its draft, else its published version). The libraries' «استفاده در» uses it.

## Decided by the development team under the owner's go 2026-11-02; to review
- Letters and lab are set per treatment, not inherited from a category. Category inheritance is planned only where it is needed: allowed doctors (0210) and insurance (phase 4).
- The plan's «بعد از کدام مرحله ارسال می‌شود» for lab work is left out. Nothing would read it yet: lab jobs are recorded by hand.
