# The Appointment Auditor — free tool (Build It With AI, Episode 46)

Your booking app and your register don't talk. This kit reads both exports and counts what
the book promised against what the drawer banked: finished visits never rung up, rings that
came in light, no-show fees your own policy says you were owed, deposits that vanished into
full-price charges, two clients booked on one chair. One HTML file, zero network — your books
never leave your browser.

## Files

- `Appointment_Auditor.html` — the finished tool. Open it in any browser.
- `SPEC.md` — the law: the exact specification the final prompt pastes.
- `PROMPTS.md` — the three prompts, word for word, exactly as sent on camera.
- `v1.html` / `v2.html` — the first two tries, kept runnable, their lies annotated
  (`engine_v1.js`, `engine_v2.js`).
- `engine.js` — the shipped engine, a pure function the test suite calls directly.
- `checker.py` — the independent Python rival, written by a model shown the SPEC and nothing
  else; 243 full audits / 43,848 numbers compared / 0 disagreements against the engine.
- `sample/` — Briarbell Salon & Spa, a fictional three-chair salon: `appointments.csv`
  (488 rows), `sales.csv` (481 rows), and `wrecked_appointments.csv`, a ruined copy the tool
  refuses to trust (87 rows refused by name → DO NOT TRUST THIS AUDIT).

## Your own shop

Export your appointment book (most booking apps export CSV) and your register's transactions.
Rename the headers to match the two column lists on the page, pick your three dials — how many
dollars of short ring to forgive, what your no-show policy actually charges, how late a payment
may land — and run it. Service amounts should exclude tips. The page does arithmetic against
the policy you give it; what you may charge a no-show is between you, your posted policy and
local rules.

## The numbers behind the episode

On the sample salon at the default dials: booked $37,760.00 · banked $35,947.00 · leak
$2,714.50 = 7.2% → DO NOT BLAME A SLOW MONTH. 19 visits never rung ($1,770.00), 14 short
rings ($172.00), 30 uncollected no-show fees ($772.50), 3 deposits never applied ($150.00),
30 walk-in sales listed, 2 double-booked pairs, 7 rows refused by name, 2 duplicates held.

DISCLOSURE: every client, stylist, price and date in the sample is fictional.
