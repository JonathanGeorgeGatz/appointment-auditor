# The three prompts, exactly as sent (Build It With AI — Episode 46)

## Prompt 1 — the opening ask (produces v1.html, kept in this kit)

> Here are two CSV files from my salon. appointments.csv is the booking app's export — every
> appointment with its date, time, length, stylist, client, service, menu price, status
> (completed, no-show, late-cancel, cancelled) and any deposit taken at booking.
> sales.csv is the register's export — every receipt with its date, client, type (service,
> retail, or a collected cancellation fee) and amount, tips excluded. Build me a single HTML
> page I can open in a browser that reads both files and tells me which finished appointments
> never got paid for.

## Prompt 2 — spelling it out (produces v2.html, kept in this kit)

> That's wrong: it dropped twenty-eight of my rows without naming them, it counted a client
> as paid because she once bought shampoo, and it told me my no-show fees collect themselves.
> Rebuild it properly. A completed appointment is paid by a service sale for that client
> around that date for around that price; a deposit already in the drawer lowers what the
> ring should be; no-show fees only count when they actually landed; and every row you cannot
> read gets reported to me by line, not skipped. Be strict about it.

## Prompt 3 — the law (produces Appointment_Auditor.html, the shipped tool)

> Still wrong — now it calls every walk-in a thief and bills cancellation fees to people who
> cancelled a week ahead. Throw it away and build it to this exact law, no improvising:
>
> [the full SPEC.md was pasted here — it ships in this kit as SPEC.md]
>
> Money in integer cents, strict calendar dates, the $20 match corridor, combined rings
> matched first, the deposit lowering the expected ring, the forgiveness / fee-policy /
> payment-window dials, duplicates held not counted, orphan fees and cancellation deposits
> parked loud, refusals by file and line, the banner past five percent, and the self-audit
> that withholds every finding when its own checks fail. Single offline HTML file, no
> network, stable element ids, and the engine as a pure function the test suite can call.
