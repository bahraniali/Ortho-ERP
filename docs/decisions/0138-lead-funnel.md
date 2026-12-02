# 0138 — «از سرنخ تا درمان»: conversion by source and lost revenue

- Date: 2026-11-01 (the work on «خودکارسازی CRM و کارهای مطب»)
- Status: accepted. Phase 2.5 of the new phasing, owner's go 2026-11-01 «شروع کن».

## Decision
- A card on «شاخص‌های مطب» (same window, `reports.view`) built by domain/reports/funnel.ts:
  the window's enquiries by source with how many reached the consultation, became patients and were
  lost, and the rate won/leads. A lead counts in the window it was created in.
- Conversion per doctor stays where it already was: «مشاوره ← درمان» in the doctors' table
  (decisions/0113).
- «درآمد از دست رفته» = the chosen level's quote, after discount (`offerTotal` in services/offers.ts),
  of the window's offers that ended without a treatment (expired, withdrawn, or the person's enquiry
  was lost) to people who never started a treatment but the consultation. Only quotes the clinic
  actually made are counted; no average price is assumed (owner's rule: no made-up numbers).

## Consequences
- An enquiry without an offer adds nothing to lost revenue, so the figure is a floor, and the card
  says what it counts.
