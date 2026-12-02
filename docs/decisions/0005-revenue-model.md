# 0005 Revenue model

- Date: 2026-10-24 · Status: accepted (owner)

**Decision.** The clinic app is free. Clinics pay only for usage: storage, SMS, online payment
management, the Smile widget, and the patient app per active patient (monthly or
three-monthly, longer terms at a discount). The patient app is free for patients whose work
is done by ORTHO Lab; the Lab is the main revenue. Clinics may plug in their own S3-compatible
storage (files stay encrypted) and their own messaging provider at no charge; sign-in codes
always go through our line. Patient payments go straight to the clinic's own gateway.

**Consequences.** Core must count usage per clinic and hold a wallet. Measure the share of
free clinics that order from the Lab within 90 days.
