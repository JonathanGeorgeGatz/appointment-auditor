#!/usr/bin/env python3
"""The Appointment Auditor -- cleanroom reference implementation from SPEC.md only.

Usage: python3 checker.py <appointments.csv> <sales.csv> <forgive> <feePct> <window>
Prints exactly one JSON object (SPEC section 10) to stdout.
Standard library only; fully deterministic.
"""
import sys
import json
import re
import datetime

REQ_A = ["Appt", "Date", "Time", "Minutes", "Staff", "Client", "Service",
         "Price", "Status", "Deposit"]
REQ_S = ["Receipt", "Date", "Client", "Type", "Amount"]

MONEY_RE = re.compile(r'\$?((?:\d{1,3}(?:,\d{3})+)|\d+)(?:\.(\d{1,2}))?')
ISO_RE = re.compile(r'(\d{4})-(\d{2})-(\d{2})')
US_RE = re.compile(r'(\d{1,2})/(\d{1,2})/(\d{4})')
TIME_RE = re.compile(r'(\d{1,2}):(\d{2})')
INT_RE = re.compile(r'[0-9]+')

STATUSES = {
    "completed": "completed",
    "no-show": "no-show", "no show": "no-show",
    "late-cancel": "late-cancel", "late cancel": "late-cancel",
    "cancelled": "cancelled", "canceled": "cancelled",
}
TYPES = {"service", "retail", "fee"}


# ---------------------------------------------------------------- CSV parsing

def parse_records(text):
    """Parse CSV text into a list of (start_physical_line, [trimmed fields]).

    Physical line numbers count every line (header is line 1, blank lines and
    line breaks inside quoted fields all advance the counter).  Fully blank
    lines are skipped (produce no record).  A quote opened and never closed
    runs to end of file and yields a single record.
    """
    if text.startswith('﻿'):
        text = text[1:]
    text = text.replace('\r\n', '\n')
    records = []
    n = len(text)
    i = 0
    line = 1
    while i < n:
        start_line = line
        fields = []
        buf = []
        saw_comma = False
        saw_quote = False
        at_field_start = True
        while True:
            if i >= n:
                fields.append(''.join(buf))
                break
            c = text[i]
            if at_field_start and c == '"':
                saw_quote = True
                i += 1
                closed = False
                while i < n:
                    ch = text[i]
                    if ch == '"':
                        if i + 1 < n and text[i + 1] == '"':
                            buf.append('"')
                            i += 2
                        else:
                            i += 1
                            closed = True
                            break
                    else:
                        if ch == '\n':
                            line += 1
                        buf.append(ch)
                        i += 1
                at_field_start = False
                if not closed:
                    # unclosed quote: ran to EOF, the single record ends here
                    fields.append(''.join(buf))
                    i = n
                    break
                continue
            if c == ',':
                fields.append(''.join(buf))
                buf = []
                saw_comma = True
                at_field_start = True
                i += 1
                continue
            if c == '\n':
                fields.append(''.join(buf))
                i += 1
                line += 1
                break
            buf.append(c)
            at_field_start = False
            i += 1
        if (not saw_comma and not saw_quote and len(fields) == 1
                and fields[0].strip() == ''):
            continue  # fully blank line: skipped, not counted as a row
        records.append((start_line, [f.strip() for f in fields]))
    return records


# ------------------------------------------------------------- field parsing

def parse_money(s):
    m = MONEY_RE.fullmatch(s)
    if not m:
        return None
    dollars = int(m.group(1).replace(',', ''))
    frac = m.group(2) or ''
    cents = int(frac.ljust(2, '0')) if frac else 0
    return dollars * 100 + cents


def parse_date(s):
    m = ISO_RE.fullmatch(s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    else:
        m = US_RE.fullmatch(s)
        if not m:
            return None
        mo, d, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    try:
        dt = datetime.date(y, mo, d)
    except ValueError:
        return None
    return dt.toordinal(), dt.isoformat()


def parse_time(s):
    m = TIME_RE.fullmatch(s)
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    if h > 23 or mi > 59:
        return None
    return h * 60 + mi


def client_key(s):
    return ' '.join(s.split()).lower()


# ------------------------------------------------------------ row validation

def validate_appt(fields, hdr, hlen, line):
    if len(fields) != hlen:
        return "wrong number of fields", None
    v = {c: fields[hdr[c]] for c in REQ_A}
    for c in REQ_A:
        if c != "Deposit" and v[c] == '':
            return "missing " + c, None
    d = parse_date(v["Date"])
    if d is None:
        return "bad date", None
    t = parse_time(v["Time"])
    if t is None:
        return "bad time", None
    if not INT_RE.fullmatch(v["Minutes"]):
        return "bad minutes", None
    mins = int(v["Minutes"])
    if mins < 5 or mins > 480:
        return "bad minutes", None
    price = parse_money(v["Price"])
    if price is None:
        return "bad money Price", None
    dep = 0
    if v["Deposit"] != '':
        dep = parse_money(v["Deposit"])
        if dep is None:
            return "bad money Deposit", None
    st = STATUSES.get(' '.join(v["Status"].split()).lower())
    if st is None:
        return "unknown status", None
    if dep > price:
        return "deposit exceeds price", None
    return None, {
        "line": line, "id": v["Appt"], "dser": d[0], "diso": d[1],
        "time_raw": v["Time"], "tmin": t, "minutes": mins,
        "staff": v["Staff"], "client": v["Client"],
        "ckey": client_key(v["Client"]), "service": v["Service"],
        "price": price, "dep": dep, "status": st,
    }


def validate_sale(fields, hdr, hlen, line):
    if len(fields) != hlen:
        return "wrong number of fields", None
    v = {c: fields[hdr[c]] for c in REQ_S}
    for c in REQ_S:
        if v[c] == '':
            return "missing " + c, None
    d = parse_date(v["Date"])
    if d is None:
        return "bad date", None
    amt = parse_money(v["Amount"])
    if amt is None:
        return "bad money Amount", None
    ty = ' '.join(v["Type"].split()).lower()
    if ty not in TYPES:
        return "unknown type", None
    return None, {
        "line": line, "id": v["Receipt"], "dser": d[0], "diso": d[1],
        "client": v["Client"], "ckey": client_key(v["Client"]),
        "type": ty, "amount": amt,
    }


def process_file(records, req, validator):
    """Return (refusals [(line, reason)], counted, refused, kept_rows, header_dead)."""
    refusals = []
    if not records:
        # an empty file counts as a missing header (SPEC section 2)
        refusals.append((1, "missing column " + req[0]))
        return refusals, 0, 0, [], True
    _hline, hfields = records[0]
    low = [f.lower() for f in hfields]
    hdr = {}
    missing = None
    for c in req:
        if c.lower() in low:
            hdr[c] = low.index(c.lower())
        else:
            missing = c
            break
    data = records[1:]
    counted = len(data)
    if missing is not None:
        refusals.append((1, "missing column " + missing))
        # every data row refused silently; section 9 check 1 fails for this file
        return refusals, counted, counted, [], True
    refused = 0
    kept = []
    for line, fields in data:
        reason, row = validator(fields, hdr, len(hfields), line)
        if reason is not None:
            refusals.append((line, reason))
            refused += 1
        else:
            kept.append(row)
    return refusals, counted, refused, kept, False


# ------------------------------------------------------------------ the audit

def banner_for(tenths):
    if tenths > 50:
        return {"level": "red", "text": "DO NOT BLAME A SLOW MONTH"}
    if tenths > 20:
        return {"level": "amber", "text": "THE BOOK AND THE DRAWER DISAGREE"}
    return {"level": "green", "text": "THE BOOK AND THE DRAWER AGREE"}


def compute(a_records, s_records, forgive, feePct, window):
    a_ref, a_cnt, a_refd, a_kept0, a_dead = process_file(a_records, REQ_A, validate_appt)
    s_ref, s_cnt, s_refd, s_kept0, s_dead = process_file(s_records, REQ_S, validate_sale)

    held = []
    a_kept = []
    seen = set()
    for r in a_kept0:
        if r["id"] in seen:
            held.append({"file": "appointments", "line": r["line"], "id": r["id"]})
        else:
            seen.add(r["id"])
            a_kept.append(r)
    s_kept = []
    seen = set()
    for r in s_kept0:
        if r["id"] in seen:
            held.append({"file": "sales", "line": r["line"], "id": r["id"]})
        else:
            seen.add(r["id"])
            s_kept.append(r)

    completed = [r for r in a_kept if r["status"] == "completed"]
    missed = [r for r in a_kept if r["status"] in ("no-show", "late-cancel")]
    cancelled = [r for r in a_kept if r["status"] == "cancelled"]

    svc = sorted((r for r in s_kept if r["type"] == "service"),
                 key=lambda r: (r["dser"], r["id"]))
    fees = sorted((r for r in s_kept if r["type"] == "fee"),
                  key=lambda r: (r["dser"], r["id"]))
    for s in svc:
        s["used"] = False
    for s in fees:
        s["used"] = False

    # 6a -- matching completed appointments to service sales
    groups = {}
    for r in completed:
        groups.setdefault((r["dser"], r["ckey"]), []).append(r)

    matched = 0
    never = []            # row
    shorts = []           # (row, amount, gap)
    depna = []            # (row, amount)
    forgiven_cnt = 0
    forgiven_cents = 0
    consumed_amt = 0

    for key in sorted(groups):
        D, ck = key
        grp = sorted(groups[key], key=lambda r: (r["tmin"], r["id"]))

        def eligible():
            for s in svc:
                if (not s["used"] and s["ckey"] == ck
                        and D <= s["dser"] <= D + window):
                    yield s

        done = False
        if len(grp) >= 2:
            sumT = sum(r["price"] - r["dep"] for r in grp)
            for s in eligible():
                if s["amount"] == sumT:
                    s["used"] = True
                    consumed_amt += s["amount"]
                    matched += len(grp)
                    done = True
                    break
        if not done:
            for r in grp:
                T = r["price"] - r["dep"]
                hit = None
                for s in eligible():
                    if T - 2000 <= s["amount"] <= r["price"] + 2000:
                        hit = s
                        break
                if hit is None:
                    never.append(r)
                    continue
                hit["used"] = True
                consumed_amt += hit["amount"]
                matched += 1
                amt = hit["amount"]
                if amt < T:
                    gap = T - amt
                    if gap > forgive:
                        shorts.append((r, amt, gap))
                    else:
                        forgiven_cnt += 1
                        forgiven_cents += gap
                elif amt >= r["price"] and r["dep"] > 0:
                    depna.append((r, amt))
                # else: clean match

    walkins_rows = [s for s in svc if not s["used"]]

    # 6b -- missed appointments
    missed_sorted = sorted(missed,
                           key=lambda r: (r["dser"], r["ckey"], r["tmin"], r["id"]))
    uncol = []            # (row, policyFee, credited, gap)
    overc = 0
    if feePct > 0:
        for r in missed_sorted:
            pf = (r["price"] * feePct + 50) // 100
            credit = r["dep"]
            for s in fees:
                if (not s["used"] and s["ckey"] == r["ckey"]
                        and r["dser"] <= s["dser"] <= r["dser"] + window):
                    s["used"] = True
                    credit += s["amount"]
                    break
            if credit < pf:
                uncol.append((r, pf, credit, pf - credit))
            elif credit > pf:
                overc += 1
    orphan_fees = [s for s in fees if not s["used"]]

    # 6c -- cancellations
    cancel_deps = [r for r in cancelled if r["dep"] > 0]

    # 6d -- double-booking
    bystaff = {}
    for r in completed:
        bystaff.setdefault(r["staff"], []).append(r)
    pairs = []
    for staff, rows in bystaff.items():
        iv = [(r["dser"] * 1440 + r["tmin"], r) for r in rows]
        for i in range(len(iv)):
            for j in range(i + 1, len(iv)):
                s1, r1 = iv[i]
                s2, r2 = iv[j]
                e1 = s1 + r1["minutes"]
                e2 = s2 + r2["minutes"]
                if s1 < e2 and s2 < e1:  # strict overlap; touching endpoints excluded
                    if (s1, r1["id"]) <= (s2, r2["id"]):
                        early, estart = r1, s1
                    else:
                        early, estart = r2, s2
                    a, b = sorted([r1["id"], r2["id"]])
                    pairs.append((estart, a, b, {
                        "kind": "double-booked", "staff": staff,
                        "date": early["diso"], "a": a, "b": b}))
    pairs.sort(key=lambda p: (p[0], p[1], p[2]))

    # 7 -- totals, buckets, banner
    booked = sum(r["price"] for r in completed)
    banked = consumed_amt + sum(r["dep"] for r in completed)
    nr_total = sum(r["price"] - r["dep"] for r in never)
    sr_total = sum(g for (_r, _a, g) in shorts)
    uf_total = sum(g for (_r, _p, _c, g) in uncol)
    leak = nr_total + sr_total + uf_total
    tenths = 0
    if booked > 0:
        tenths = (2 * leak * 1000 + booked) // (2 * booked)  # half-up, one decimal
    leakPct = tenths / 10.0
    banner = banner_for(tenths)

    walkin_cents = sum(s["amount"] for s in walkins_rows)
    dep_na_total = sum(r["dep"] for (r, _a) in depna)

    totals = {
        "booked": booked, "banked": banked, "leak": leak, "leakPct": leakPct,
        "completedCount": len(completed), "matchedCount": matched,
        "neverRungCount": len(never), "shortCount": len(shorts),
        "forgivenCount": forgiven_cnt, "forgivenCents": forgiven_cents,
        "missedCount": len(missed), "uncollectedCount": len(uncol),
        "overCollectedCount": overc,
        "walkinCount": len(walkins_rows), "walkinCents": walkin_cents,
        "doubleBookedPairs": len(pairs),
    }
    buckets = {
        "neverRung": nr_total, "shortRung": sr_total,
        "uncollectedFees": uf_total,
        "depositsNotApplied": dep_na_total,
        "depositsNotAppliedCount": len(depna),
    }

    # findings, sorted by contribution descending, ties by appt id (a for pairs)
    fl = []
    for r in never:
        fl.append((r["price"] - r["dep"], r["id"], {
            "kind": "never-rung", "appt": r["id"], "date": r["diso"],
            "time": r["time_raw"], "staff": r["staff"], "client": r["client"],
            "service": r["service"], "price": r["price"], "deposit": r["dep"],
            "leak": r["price"] - r["dep"]}))
    for (r, amt, g) in shorts:
        fl.append((g, r["id"], {
            "kind": "short-rung", "appt": r["id"], "date": r["diso"],
            "staff": r["staff"], "client": r["client"], "service": r["service"],
            "price": r["price"], "deposit": r["dep"], "amount": amt, "gap": g}))
    for (r, pf, cr, g) in uncol:
        fl.append((g, r["id"], {
            "kind": "uncollected-fee", "appt": r["id"], "date": r["diso"],
            "staff": r["staff"], "client": r["client"], "service": r["service"],
            "price": r["price"], "status": r["status"], "policyFee": pf,
            "credited": cr, "gap": g}))
    for (r, amt) in depna:
        fl.append((r["dep"], r["id"], {
            "kind": "deposit-not-applied", "appt": r["id"], "date": r["diso"],
            "client": r["client"], "service": r["service"], "price": r["price"],
            "amount": amt, "deposit": r["dep"]}))
    fl.extend((0, p[1], p[3]) for p in pairs)
    fl.sort(key=lambda t: (-t[0], t[1]))  # stable: pairs keep 6d order on ties
    findings = [t[2] for t in fl]

    # parked, sorted by (date, id)
    parked_raw = []
    for s in orphan_fees:
        parked_raw.append((s["dser"], s["id"], {
            "kind": "orphan-fee", "receipt": s["id"], "date": s["diso"],
            "client": s["client"], "amount": s["amount"]}))
    for r in cancel_deps:
        parked_raw.append((r["dser"], r["id"], {
            "kind": "cancel-deposit", "appt": r["id"], "date": r["diso"],
            "client": r["client"], "service": r["service"], "amount": r["dep"]}))
    parked_raw.sort(key=lambda t: (t[0], t[1]))
    parked = [t[2] for t in parked_raw]

    walkins = [{"receipt": s["id"], "date": s["diso"], "client": s["client"],
                "amount": s["amount"]} for s in walkins_rows]  # already (date, receipt) asc

    # 8 -- per-staff rollup
    ps = {}
    for r in completed:
        e = ps.setdefault(r["staff"], {"booked": 0, "leak": 0})
        e["booked"] += r["price"]
    for r in never:
        ps[r["staff"]]["leak"] += r["price"] - r["dep"]
    for (r, _a, g) in shorts:
        ps[r["staff"]]["leak"] += g
    for (r, _p, _c, g) in uncol:
        e = ps.setdefault(r["staff"], {"booked": 0, "leak": 0})
        e["leak"] += g
    perStaff = [{"staff": k, "booked": ps[k]["booked"], "leak": ps[k]["leak"]}
                for k in sorted(ps)]

    refusals = ([{"file": "appointments", "line": l, "reason": rs} for (l, rs) in a_ref]
                + [{"file": "sales", "line": l, "reason": rs} for (l, rs) in s_ref])

    return {
        "totals": totals, "buckets": buckets, "banner": banner,
        "findings": findings, "parked": parked, "walkins": walkins,
        "perStaff": perStaff, "held": held, "refusals": refusals,
        "stats": [(a_cnt, a_refd, a_dead), (s_cnt, s_refd, s_dead)],
    }


# ------------------------------------------------------------------ self-audit

def main(argv):
    if len(argv) != 6:
        sys.stderr.write("usage: checker.py <appointments.csv> <sales.csv> "
                         "<forgive> <feePct> <window>\n")
        return 2
    with open(argv[1], 'rb') as f:
        atext = f.read().decode('utf-8')
    with open(argv[2], 'rb') as f:
        stext = f.read().decode('utf-8')
    forgive = int(argv[3])
    feePct = int(argv[4])
    window = int(argv[5])

    a_rec = parse_records(atext)
    s_rec = parse_records(stext)
    res = compute(a_rec, s_rec, forgive, feePct, window)

    # 1. refusal rate per file <= 10%; a header refusal fails regardless of counts
    c1 = all(not dead and (cnt == 0 or refd * 10 <= cnt)
             for cnt, refd, dead in res["stats"])
    # 2. buckets sum = leak
    b, t = res["buckets"], res["totals"]
    c2 = (b["neverRung"] + b["shortRung"] + b["uncollectedFees"] == t["leak"])
    # 3. conservation
    c3 = (t["matchedCount"] + t["neverRungCount"] == t["completedCount"])
    # 4. order shuffle: re-run with both files' data rows reversed
    def rev(recs):
        return recs[:1] + list(reversed(recs[1:]))
    res2 = compute(rev(a_rec), rev(s_rec), forgive, feePct, window)
    c4 = (res2["totals"] == res["totals"] and res2["buckets"] == res["buckets"]
          and res2["banner"] == res["banner"])
    trusted = c1 and c2 and c3 and c4
    self_audit = {
        "checks": [
            {"name": "refusal rate ≤ 10% per file", "pass": c1},
            {"name": "buckets sum to the leak", "pass": c2},
            {"name": "every completed visit accounted for", "pass": c3},
            {"name": "order-shuffled re-run agrees", "pass": c4},
        ],
        "trusted": trusted,
    }

    out = {
        "dials": {"forgive": forgive, "feePct": feePct, "window": window},
        "trusted": trusted,
    }
    if trusted:
        out["banner"] = res["banner"]
        out["totals"] = res["totals"]
        out["buckets"] = res["buckets"]
        out["findings"] = res["findings"]
        out["parked"] = res["parked"]
        out["walkins"] = res["walkins"]
        out["perStaff"] = res["perStaff"]
    else:
        out["banner"] = {"level": "withheld", "text": "DO NOT TRUST THIS AUDIT"}
        out["totals"] = None
        out["buckets"] = None
        out["findings"] = []
        out["parked"] = []
        out["walkins"] = []
        out["perStaff"] = []
    out["held"] = res["held"]
    out["refusals"] = res["refusals"]
    out["selfAudit"] = self_audit
    print(json.dumps(out))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
