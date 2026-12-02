# 0190 — Multi-service offer: several services or teeth in one offer

- Date: 2026-11-01 (the work on «ساخت قیمت‌گذاری ۳ و ۴ و درمان عمومی», phase 7.2)
- Status: accepted. The plan asked for «پیشنهاد چندخدمتی (چند دندان یا چند خدمت در یک پیشنهاد)»; the
  shape below was decided by the development team under the owner's go 2026-11-01; to review.

## Context
A general patient is often offered several things at once: three fillings, a root canal and a scaling.
An offer (decisions/0132) was one service, so the desk made several unrelated offers and the patient
saw no total.

## Decision
- The offer form keeps a list: «خدمت یا دندان دیگر» adds the current service (with its teeth, level,
  extras and discount) and starts the next. Saving sends `items` (2–10); each item is checked as a
  single offer, and nothing is saved if one fails (422 on `items.<n>.<field>`).
- Items stay separate offers (`treatment_offers`), linked by `group_id` (migration 0162), the first
  offer's id. Each keeps its own price, discount approval, plan and treatment, so a treatment per
  tooth works as before and a discount cap is still checked per service.
- An offer may name its teeth (`choice.teeth`, free text such as «۱۶ و ۲۶»). Starting a treatment from
  it fills the service's «دندان‌ها» field when the desk left it empty.
- The record shows a group as «پیشنهاد چندخدمتی» with its total once every level is chosen. The patient
  app gets `group_id` and `teeth` (docs/lab-api.md) to show the group as one.

## Consequences
- There is no single installment plan across a group: each treatment keeps its own plan.
- An offer's chosen level must now be one of the service's levels (it was silently kept before).
