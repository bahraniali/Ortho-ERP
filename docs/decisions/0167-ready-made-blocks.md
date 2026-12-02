# 0167 — Ready-made blocks in the process builder

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 4.3 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The owner's intake flow repeats a few patterns: chase a missing document every few days and then
let the manager decide, have a document signed, refer for a prerequisite treatment and check each
month, take a down payment. Building each by hand takes several stages, a wait and a counting
condition, which a manager should not have to design.

## Decision
- «بلوک آماده روی این مسیر» under each outcome of a stage opens four blocks
  (client/src/Components/process/blocks.ts, BlockPicker.tsx), each asking only for its blanks:
  - «پیگیری تا رسیدن مدرک»: an automatic check (arrived → leave; fewer than N calls → call task →
    wait N days → check again; else → the manager's decision «ادامهٔ مسیر» or «پایان پیگیری»);
  - «امضای سند»: a task that requests the document and moves on when the signed document arrives;
  - «ارجاع برای درمان پیش‌نیاز»: a referral task, then every N days (30 by default, the owner's
    monthly follow-up) a check until it is done;
  - «پیش‌دریافت»: a down-payment task (phase 5.1 ties it to the recorded payment).
- A block goes on one arrow: that outcome leads into the block and the block leaves to where the
  arrow went. Nothing else in the graph changes; the stages are ordinary stages the clinic can
  edit afterwards.
- Blocks use only the existing process language; each is tested with the server's graph checks and
  dry run (server/test/processBlocks.test.ts). New phrase «… کمتر از N بار انجام شده» for the
  call count.

## Consequences
- The call count is the stage count over the whole treatment: a follow-up block inside a repeating
  loop shares its count across rounds. Intake flows do not loop, so this is acceptable for now.
- «چک روز قبل از نوبت» is timed by the visit date, which a stage cannot see; it is a ready-made
  rule in «کارهای خودکار» (phase 4.4) instead of a block.
