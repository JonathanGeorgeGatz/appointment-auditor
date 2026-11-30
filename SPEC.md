# The Appointment Auditor — SPEC (the law)

One self-contained offline HTML page. It reads TWO files the owner already has —
the appointment book's export and the register's export — and counts what the book
promised against what the drawer banked. No network, no accounts, nothing leaves
the browser. The engine is a pure function (`window.ENGINE.audit(apptText, salesText, dials)`)
separate from the UI, so a test suite can call exactly what ships.

## 1. Inputs

### appointments.csv (the book)
Header row (case-insensitive match on names; extra columns ignored; any required
column missing ⇒ the whole file is refused — see §2):

`Appt,Date,Time,Minutes,Staff,Client,Service,Price,Status,Deposit`

- **Appt** — the booking id (e.g. `A-1042`). Non-empty.
- **Date** — `YYYY-MM-DD` or `M/D/YYYY`. Must be a real calendar date.
- **Time** — 24-hour `H:MM` or `HH:MM`, hours 0–23, minutes 00–59.
- **Minutes** — integer 5–480. The booked duration.
- **Staff** — non-empty.
- **Client** — non-empty.
- **Service** — non-empty.
- **Price** — money (see §3). The menu price the book promised.
- **Status** — one of `completed`, `no-show`, `late-cancel`, `cancelled`
  (case-insensitive; a space or hyphen may separate `no show` / `late cancel`;
  `canceled` with one L is accepted). Anything else refuses the row.
- **Deposit** — money, or blank (blank = 0). Collected at booking time and already
  in the drawer. `Deposit > Price` refuses the row.

### sales.csv (the drawer)
Header: `Receipt,Date,Client,Type,Amount`

- **Receipt** — the register's id (e.g. `R-2210`). Non-empty.
- **Date** — as above.
- **Client** — non-empty.
- **Type** — `service`, `retail`, or `fee` (case-insensitive). `fee` is a
  cancellation / no-show fee collection. Anything else refuses the row.
- **Amount** — money. **Service amounts exclude tips** (the register exports tips
  separately; they are nobody's leak).

### CSV form
UTF-8, optional BOM. `\r\n` is normalized to `\n` before parsing; a lone `\r` is
ordinary data. A `"` at the very first character of a field opens quoting: inside,
`""` is a literal quote and commas and newlines are data (newlines still count
toward physical line numbers); a lone `"` closes it, and any stray characters
between the closing quote and the next comma or newline are appended as data. A
`"` anywhere else in an unquoted field is ordinary data (whitespace before a quote
makes the whole field literal). Every field is trimmed of surrounding whitespace
after unquoting. A line is **blank** — skipped as a record but still counted in
physical line numbers — only when it contains no comma and no quote and is
whitespace-only; `,` or `""` alone is a data row. A data row with more or fewer
fields than the header's field count refuses with `wrong number of fields`
(duplicate header names: the first occurrence wins; extra columns are carried but
ignored). A quote opened and never closed runs to the end of the file; the single
row it produces is judged like any other.

## 2. Row validation (refusals)
A row that breaks any rule above is **refused by name**: file (`appointments` or
`sales`), its 1-based physical line number in that file (the header is line 1),
and the first reason that applies, tested in this order:
`wrong number of fields` → `missing <Column>` (a BLANK field in any required
column except `Deposit`, first such column in header order — blankness is tested
before any format rule, so an empty Date is `missing Date`, never `bad date`) →
`bad date` → `bad time` → `bad minutes` → `bad money <Column>` (negative or
signed is bad; a bare trailing dot (`215.`) or leading dot (`.50`) is bad;
commas, when present, must form well-formed thousands groups; leading zeros are
fine; money columns are tested in header order, `Price` before `Deposit`) →
`unknown status` / `unknown type` → `deposit exceeds price`.
Status and Type are matched after lowercasing, trimming and collapsing internal
whitespace runs to one space; outputs carry the canonical hyphenated status.
A refused row takes no further part. If a required column is missing from a
header, the single refusal `missing column <Column>` (first missing in §1 column
order) is recorded against line 1 of that file, every data row of that file is
refused silently, and §9's check 1 fails for that file regardless of row counts
(an empty file counts as a missing header).

## 3. Money and arithmetic
Money is parsed from an optional `$`, optional thousands commas, and 0–2 decimals
(`215`, `215.5`, `$1,234.56`), and **held as integer cents** from then on. Negative
money is `bad money`. Percentages in the output carry exactly one decimal, rounded
half-up. The policy fee (§6) is `floor((Price_cents × feePct + 50) / 100)` — i.e.
feePct percent of the price, rounded half-up to the cent. Date arithmetic is by
serial day number (calendar days, no time zones).

## 4. Keys, duplicates, order
- **Client key** = Client, trimmed, internal whitespace runs collapsed to one
  space, lowercased. `  Marisol  Vega ` and `marisol vega` are the same person.
- **Duplicates**: a kept appointment row whose `Appt` id was already kept, or a
  kept sale row whose `Receipt` id was already kept, goes to **holding** — listed
  with file + line + id, counted once (the first row stands), and takes no further
  part. Refusal is tested before holding.
- Appointments are processed grouped by (Date, client key): groups in Date-ascending
  order, ties by client key ascending; inside a group, Time ascending, then Appt id
  ascending. Sales are always scanned Date-ascending, ties by Receipt id ascending.

## 5. The dials (the owner's judgment calls)
1. **forgive** ∈ {0, 500, 1500} cents — how many dollars under the expected ring a
   sale may fall before it is flagged (`$0 / $5 / $15`). Default **500**.
2. **feePct** ∈ {0, 25, 50} — the shop's own no-show / late-cancel fee policy as a
   percent of the booked price. Default **25**.
3. **window** ∈ {0, 1, 3} days — how many days after the appointment its payment
   may land (0 = same day only). Default **1**.

## 6. The audit

### 6a. Matching completed appointments to service sales
For each (Date D, client) group of `completed` appointments, in §4 order:

- Each appointment's **expected ring** is `T = Price − Deposit` (the deposit is
  already in the drawer).
- **Eligible sales** = not-yet-consumed `service` sales with the same client key
  and `D ≤ sale.Date ≤ D + window`, scanned in §4 order.
- **Combined ring first**: if the group has two or more appointments, and some
  eligible sale's Amount equals the group's `ΣT` exactly, the first such sale is
  consumed and every appointment in the group is matched clean (gap 0). (Salons
  ring a cut-plus-color visit as one payment.)
- **Otherwise, one by one**: each appointment matches the first eligible sale with
  `T − 2000 ≤ Amount ≤ Price + 2000` (a $20 corridor each side), consuming it.
  - `Amount < T`: the **gap** is `T − Amount`. `gap > forgive` ⇒ finding
    **short-rung** (the gap joins the leak). `gap ≤ forgive` ⇒ forgiven: counted
    and totalled, no finding, no leak.
  - `Amount ≥ Price` while `Deposit > 0` ⇒ finding **deposit-not-applied** (the
    client paid the full price and the deposit was never credited; the Deposit
    amount joins the deposits bucket, **not** the leak).
  - anything else in the corridor is a clean match.
- **Never rung**: a completed appointment with no match ⇒ finding **never-rung**;
  `T` joins the leak.
- Service sales never consumed by any group are **walk-ins**: id, date, client and
  amount are listed (retail miscoded as service looks the same — the page says to
  look), with a count and a total. Not a leak.

### 6b. Missed appointments (no-show and late-cancel)
For each kept appointment with status `no-show` or `late-cancel`, in §4 order,
when `feePct > 0`:
- `policyFee = floor((Price × feePct + 50)/100)`.
- **credit** = Deposit (kept deposits count toward the fee) + the Amount of the
  first not-yet-consumed `fee` sale with the same client key dated in
  `[D, D + window]` (consumed; at most one per appointment).
- `credit < policyFee` ⇒ finding **uncollected-fee** with `gap = policyFee − credit`;
  the gap joins the leak. `credit > policyFee` ⇒ counted as over-collected
  (count only, no finding).
When `feePct = 0` nothing here runs and no fee findings exist.
`fee` sales never consumed are **parked**: `fee with no missed appointment`.

### 6c. Cancellations
A kept `cancelled` appointment expects nothing. If its Deposit > 0 it is
**parked**: `deposit held on a cancellation` (refund it or credit it — the page
does not decide), amount = Deposit. Not a leak.

### 6d. Double-booking (the operational smell)

Per Staff (matched by exact trimmed name), over kept `completed` appointments:
two whose time intervals strictly overlap (a shared endpoint is not an overlap)
⇒ finding **double-booked** naming both Appt ids ascending as `a` and `b`.
Intervals are measured in absolute minutes (`serial day × 1440 + minutes of
day`, length `Minutes`), so an appointment crossing midnight can overlap one on
the next date. The pair's `date` is the earlier-starting appointment's date
(ties on start broken by Appt id). Count each unordered pair once, generated in
(earlier absolute start, `a`, `b`) ascending order. No money.

## 7. Totals, buckets, the banner
- **booked** = Σ Price over kept completed appointments.
- **banked** = Σ consumed service-sale Amounts + Σ Deposit over kept completed
  appointments. (What the drawer actually holds for the book's completed work.)
- **leak** = Σ never-rung T + Σ short-rung gaps + Σ uncollected-fee gaps.
- **leakPct** = leak / booked × 100 to one decimal, half-up, in integer
  arithmetic: `tenths = floor((leak × 2000 + booked) / (2 × booked))`, leakPct =
  tenths / 10. booked = 0 ⇒ leakPct 0. Banner thresholds compare this rounded
  value (tenths > 50 ⇒ red, tenths > 20 ⇒ amber).
- Deposit bucket: **depositsNotApplied** = Σ Deposit over §6a deposit-not-applied
  findings (money the shop is sitting on, not money it lost — reported beside the
  leak, never inside it).
- **Banner**: leakPct > 5.0 ⇒ RED `DO NOT BLAME A SLOW MONTH`;
  2.0 < leakPct ≤ 5.0 ⇒ AMBER `THE BOOK AND THE DRAWER DISAGREE`;
  leakPct ≤ 2.0 ⇒ GREEN `THE BOOK AND THE DRAWER AGREE`.

## 8. Per-staff rollup
For each Staff over kept completed appointments: booked (Σ Price) and that staff's
leak share (never-rung T + short-rung gaps of their appointments; fee gaps join
the staff on the missed appointment). Sorted by staff name ascending.

## 9. Self-audit (the trust pass)
Four checks, run every audit:
1. **refusal rate** — per file, refused rows ÷ counted data rows ≤ 10%.
2. **buckets sum** — never-rung + short-rung + uncollected-fee totals = leak.
3. **conservation** — matched + never-rung findings = kept completed count.
4. **order shuffle** — the WHOLE pipeline (validation, holding, matching) re-run
   with both files' data records (blank lines removed) in reverse order produces
   identical totals, buckets and banner. (Line numbers and refusal lists may
   differ and are not compared. A duplicated id whose two rows differ in content
   is order-dependent and correctly lands here as untrusted.)
If any check fails the page shows **DO NOT TRUST THIS AUDIT**: refusals and held
rows stay listed, every other number and finding is withheld.

## 10. Output (the engine's JSON; the UI renders exactly this)
All money integer cents; dates `YYYY-MM-DD`; percentages one-decimal numbers.

```
{
 "dials": {"forgive": c, "feePct": p, "window": d},
 "trusted": true|false,
 "banner": {"level": "red"|"amber"|"green"|"withheld", "text": "..."},
 "totals": {"booked","banked","leak","leakPct","completedCount","matchedCount",
            "neverRungCount","shortCount","forgivenCount","forgivenCents",
            "missedCount","uncollectedCount","overCollectedCount",
            "walkinCount","walkinCents","doubleBookedPairs"},
 "buckets": {"neverRung","shortRung","uncollectedFees",
             "depositsNotApplied","depositsNotAppliedCount"},
 "findings": [ ... ],
 "parked":   [ ... ],
 "walkins":  [{"receipt","date","client","amount"}, ...],
 "perStaff": [{"staff","booked","leak"}, ...],
 "held":     [{"file","line","id"}, ...],
 "refusals": [{"file","line","reason"}, ...],
 "selfAudit": {"checks": [{"name","pass"}, ...], "trusted": true|false}
}
```
- `selfAudit.checks` is always the four §9 checks, in §9 order, with exactly these
  names: `refusal rate ≤ 10% per file` (the ≤ is U+2264), `buckets sum to the
  leak`, `every completed visit accounted for`, `order-shuffled re-run agrees`.
  `selfAudit.trusted` equals the top-level `trusted`.
- `findings` kinds and fields:
  - `{"kind":"never-rung","appt","date","time","staff","client","service","price","deposit","leak"}`
  - `{"kind":"short-rung","appt","date","staff","client","service","price","deposit","amount","gap"}`
  - `{"kind":"uncollected-fee","appt","date","staff","client","service","price","status","policyFee","credited","gap"}`
  - `{"kind":"deposit-not-applied","appt","date","client","service","price","amount","deposit"}`
  - `{"kind":"double-booked","staff","date","a","b"}`
  stably sorted by contribution descending (never-rung `leak`, short-rung `gap`,
  uncollected-fee `gap`, deposit-not-applied `deposit`, double-booked 0), ties by
  `appt` id ascending (double-booked uses `a`; remaining ties keep §6 generation
  order). A finding's `time` carries the input text trimmed; `client` and `staff`
  carry the row's raw trimmed text, never the normalized key.
- `parked` kinds: `{"kind":"orphan-fee","receipt","date","client","amount"}` and
  `{"kind":"cancel-deposit","appt","date","client","service","amount"}`, sorted by
  (date, id) ascending where id is `receipt` or `appt`.
- `walkins` sorted (date, receipt) ascending. `held` in file order, appointments
  file first. `refusals` in file order, appointments file first.
- When untrusted: `totals` and `buckets` are `null`; `findings`, `parked`,
  `walkins`, `perStaff` are `[]`; `held` and `refusals` stay; banner level
  `"withheld"`, text `DO NOT TRUST THIS AUDIT`.

## 11. No network, no accounts
The page makes zero network requests, stores nothing, and changes nothing. It
reads the two files it is handed and does arithmetic. Which no-show fee a shop MAY
charge is policy and local law — the page only counts the shop's own stated policy
against what actually landed.
