# 0242 The process builder as a column of steps

- Date: 2026-11-08
- Status: accepted. Owner's review of the process builder 2026-11-08 (audit and phase plan in the
  design note; Jotform's workflow screen as the reference): «UI ما خیلی پیچیده و گنگه»: the
  diagram's nested and crossing lines, shapes nobody explained, and words that read as machinery.
  Phase 1 approved with «بله. بسیار عالیه. بساز». Replaces the diagram of decisions/0170; the graph and
  the process language are unchanged.

## Decision
- **One column, no crossing lines** (client/src/Components/process/flow.ts, FlowView.tsx). The main path
  runs top to bottom; at a step with several ways on, it takes the answer the others come back to (the
  meeting point), else the first. Every other answer is either a side lane boxed under its step (its own
  column, ending in «پایان», «برمی‌گردد به «X»» or a dashed «دوباره از «X»» loop mark that names the
  step instead of drawing a line back up) or a one-line note «اگر «…» ← پایان». Every stage is placed
  once; stages the start cannot reach are listed apart with a warning, so nothing disappears.
- **Icons with a legend.** One icon and colour per kind, the same table for the legend, the tiles, the
  kind picker (with a one-line hint per kind) and the editor's title.
- **One vocabulary** (shared/processWords.ts): «ویزیت بیمار», «کار کادر», «تأیید پزشک», «تصمیم»,
  «صبر», «بررسی خودکار», read by the server (graph.ts), the open stage card and the treatment path table,
  which had each kept their own list.
- **Editing**: «+» on every link puts a step on that answer (blocks.ts, decisions/0167); the arrows beside
  a selected main-path step move it up or down (`moveStage` swaps two steps by rewiring only the answers
  that carry the path); undo and redo (Ctrl+Z, Ctrl+Shift+Z outside text fields, typing joined into one
  step); a question before leaving with unsaved changes; the checks' errors listed above the map, each
  opening its stage; answers fold to one line «label ← where it leads».
- **Tablet and phone**: below `xl` the stage editor is a sheet over the map (`SidePanel` in ui.tsx).
- **No code in «فرآیند جدید»**: the code is optional on the server and `process_<n>` is made up when
  missing; a clinic never sees it.

## Consequences
- The diagram (Diagram.tsx) and its row-by-distance layout are gone; `pos` in a stage stays unused.
- flow.ts imports only types, so the server's suite tests it (test/processFlow.test.ts) against the
  starter processes and checkGraph.
- Later phases (templates by picture, plain-language conditions, the trial run on the map) are in the
  owner's plan and not built here.
