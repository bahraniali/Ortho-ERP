# 0319 A companion «اگر پزشک گفت» («احتمالی»), and companions two levels deep

- Date: 2026-11-12 (owner's go on the panel's table: «ردیف همراه اگر پزشک گفت: بله، با برچسب احتمالی و قیمت در طرح و
  قرارداد؛ بدهی فقط با شروع»; «تودرتو: دو سطح، بدون حلقه»)
- Status: accepted. Builds on 0312 (companions), 0298/0306 (plan and contract), 0317 (row kinds).

## Why
Some companions are not certain: a scaling before bonding only when the hygiene is poor, a photography only when the
doctor wants records. Written as a plain companion they were charged for every patient; left out, the patient signed
a contract that never named them.

## Decision
1. A companion row may be marked «اگر پزشک گفت» (`link.maybe`, on the row and on the stage's `linked`). Its stage is
   the doctor's (role clinician): the path stops there with the doctor's task «… لازم است؟» and two answers, «شروع شود»
   (starts the companion exactly as a plain one starts, with its price and annex) and «لازم نیست» (passes it by). Both
   go on to the next step (`MAYBE_OUTCOMES`, bpms/graph.ts; `isHumanStage`).
2. Until answered, the plan («طرح درمان» v3) and the contract (v7) list it «احتمالی: <درمان>» with today's price of its
   treatment (one unit, its default level, or «رایگان، جزو همین درمان»), outside every total, with one sentence: it is
   charged only when the doctor deems it needed and it starts, at the price of that day. Nothing is owed before.
3. Companions nest two levels: a companion's own companion steps start theirs, whose own start nothing, and never a
   treatment already in the chain (treatments/linked.ts `ancestry`). A deeper or circular one is skipped at run time.

## To review
Decided by the development team under the owner's go 2026-11-12; to review: the path waits at the question (the panel
said «با تیک پزشک در جلسهٔ قبل»; the question opens as soon as the visit before it is done, so the doctor answers it
then); a cycle is caught when it would start, not when the list is saved.
