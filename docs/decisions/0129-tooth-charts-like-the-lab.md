# 0129 — Tooth charts drawn like the lab's, surfaces per tooth

- Date: 2026-11-01 (UX fixes)
- Status: accepted. Owner's ask 2026-11-01 («تمام چارت‌های دندانی باید مثل چارت دندانی لابراتوار
  باشد، با این تفاوت که در ترمیم‌ها امکان انتخاب نماهای مختلف دندان مثل اکلوزال باشد») and choice
  «برای هر دندان جدا».

## Context
The clinic drew teeth two ways: round buttons on two half-ellipses (the session's teeth fields and
letters, 0058/0060) and a grid of tiles («چارت دندان», 0118). ORTHO Lab draws a real arch with
react-odontogram. Filling surfaces were five text buttons shared by all the action's teeth, so
16 MO and 26 DO in one session could not be written.

## Decision
- **One arch, the lab's.** Components/clinical/ArchChart.tsx draws react-odontogram 0.6.0 with the
  lab's colours and tap targets laid over each tooth, ported from ORTHO Lab's
  treatment/ArchChart.tsx (ideas, not history). ToothPicker (sessions, letters) and «چارت دندان»
  both use it; chart states are its colour groups.
- **Primary teeth.** The library draws permanent teeth only, so 51–85 are the first five teeth of
  each quadrant, each jaw cropped to its teeth.
- **Surfaces per tooth.** A new field type `surfaces` («سطح‌های هر دندان») stores `"16:MO"` per
  tooth, letters in the order dentists write them (MOD, DO, then B and L; `orderSurfaces`). Surfaces
  of a tooth the action does not name are dropped. The filling of the general-dentistry set uses
  it; «چارت دندان» records findings the same way. Entered on a five-part tooth (SurfacePicker):
  mesial toward the midline, buccal toward the lips, occlusal (incisal on front teeth) in the middle.
- **Old records still read.** Bare letters (before 0129) apply to every tooth of their action or
  finding. Findings stay history-only (0118).
- **Its own build file.** `chart` (lib/chunks.ts, ~15 KB compressed), fetched in the background
  after the first page; the bundle check allows six JS files for it.

## Consequences
- A clinic that added the general-dentistry set before 0129 keeps its «سطح‌ها» as text buttons
  until it changes that field's type to «سطح‌های هر دندان» in «اقدام‌های بالینی».
- The drawing shows no numbers (as in the lab); the chosen teeth are listed under it.
