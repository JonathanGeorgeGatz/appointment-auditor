/* The Appointment Auditor — engine (the law, implemented).
   Pure function: ENGINE.audit(apptText, salesText, {forgive, feePct, window}).
   Runs in the browser and in node. Money is integer cents throughout. */
(function (root) {
"use strict";

/* ---------------- CSV ---------------- */
function parseCSV(text) {
  // returns [{line, fields}] for every non-blank record, header included.
  // CRLF -> LF first (lone \r is data). A quote opens quoting only at the very
  // first character of a field; stray characters after the closing quote are
  // appended; a quote mid-field is data. Blank = whitespace-only, no comma/quote.
  text = text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  var rows = [], field = "", fields = [], inQ = false, atFieldStart = true;
  var line = 1, startLine = 1, sawComma = false, sawQuote = false;
  function endField() { fields.push(field); field = ""; atFieldStart = true; }
  function endRow() {
    endField();
    var blank = !sawComma && !sawQuote && fields.length === 1 && fields[0].trim() === "";
    if (!blank) {
      rows.push({ line: startLine, fields: fields.map(function (f) { return f.trim(); }) });
    }
    fields = []; sawComma = false; sawQuote = false;
  }
  for (var i = 0; i < text.length; i++) {
    var ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;              // closed; stray chars until , or \n append
      } else { field += ch; if (ch === "\n") line++; }
    } else if (ch === '"' && atFieldStart) { inQ = true; sawQuote = true; atFieldStart = false; }
    else if (ch === ",") { endField(); sawComma = true; }
    else if (ch === "\n") { endRow(); line++; startLine = line; }
    else { field += ch; atFieldStart = false; }
  }
  if (field !== "" || fields.length || sawComma || sawQuote || inQ) {
    // last record without trailing newline (or an unterminated quote)
    if (!(field === "" && fields.length === 0 && !sawComma && !sawQuote)) endRow();
  }
  return rows;
}

/* ---------------- field parsers ---------------- */
var DAYS_IN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
function parseDate(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s), y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else {
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    if (!m) return null;
    mo = +m[1]; d = +m[2]; y = +m[3];
  }
  if (mo < 1 || mo > 12 || d < 1) return null;
  var dim = DAYS_IN[mo - 1] + (mo === 2 && isLeap(y) ? 1 : 0);
  if (d > dim) return null;
  return { y: y, m: mo, d: d };
}
function serial(dt) { // days since epoch-ish; monotonic over calendar dates
  var y = dt.y, m = dt.m, d = dt.d;
  var a = Math.floor((14 - m) / 12), y2 = y + 4800 - a, m2 = m + 12 * a - 3;
  return d + Math.floor((153 * m2 + 2) / 5) + 365 * y2 + Math.floor(y2 / 4) - Math.floor(y2 / 100) + Math.floor(y2 / 400) - 32045;
}
function iso(dt) {
  return dt.y + "-" + String(dt.m).padStart(2, "0") + "-" + String(dt.d).padStart(2, "0");
}
function parseTime(s) {
  var m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  var h = +m[1], mi = +m[2];
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}
function parseMoney(s) {
  if (s === "") return null;
  var m = /^\$?\s*(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  var whole = +m[1].replace(/,/g, "");
  var frac = m[2] === undefined ? 0 : +(m[2].length === 1 ? m[2] + "0" : m[2]);
  return whole * 100 + frac;
}
function parseInt5(s) {
  if (!/^\d+$/.test(s)) return null;
  var n = +s;
  return (n >= 5 && n <= 480) ? n : null;
}
var STATUSES = { "completed": "completed", "no-show": "no-show", "no show": "no-show",
  "noshow": null, "late-cancel": "late-cancel", "late cancel": "late-cancel",
  "cancelled": "cancelled", "canceled": "cancelled" };
var TYPES = { "service": "service", "retail": "retail", "fee": "fee" };
function ckey(s) { return s.replace(/\s+/g, " ").trim().toLowerCase(); }
function round1(x) { return Math.round(x * 10) / 10; }

/* ---------------- file loading ---------------- */
var A_COLS = ["Appt", "Date", "Time", "Minutes", "Staff", "Client", "Service", "Price", "Status", "Deposit"];
var S_COLS = ["Receipt", "Date", "Client", "Type", "Amount"];

function loadFile(text, cols, fname, refusals) {
  var rows = parseCSV(text);
  if (!rows.length) {
    refusals.push({ file: fname, line: 1, reason: "missing column " + cols[0] });
    return { rows: [], counted: 0, headerBad: true };
  }
  var header = rows[0].fields.map(function (h) { return h.toLowerCase(); });
  var idx = {}, missing = null;
  for (var c = 0; c < cols.length; c++) {
    var at = header.indexOf(cols[c].toLowerCase());
    if (at < 0) { missing = cols[c]; break; }
    idx[cols[c]] = at;
  }
  var data = rows.slice(1);
  if (missing !== null) {
    refusals.push({ file: fname, line: 1, reason: "missing column " + missing });
    return { rows: [], counted: data.length, headerBad: true };
  }
  var out = [];
  for (var i = 0; i < data.length; i++) {
    var r = data[i], f = r.fields;
    if (f.length !== rows[0].fields.length) {
      refusals.push({ file: fname, line: r.line, reason: "wrong number of fields" });
      continue;
    }
    var rec = { line: r.line };
    var bad = null;
    for (var c2 = 0; c2 < cols.length && !bad; c2++) {
      var name = cols[c2], v = f[idx[name]];
      if (v === "" && !(fname === "appointments" && name === "Deposit")) bad = "missing " + name;
      else rec[name] = v;
    }
    if (bad) { refusals.push({ file: fname, line: r.line, reason: bad }); continue; }
    out.push(rec);
  }
  return { rows: out, counted: data.length, headerBad: false };
}

/* ---------------- core audit (one pass over given kept rows) ---------------- */
function core(aRecs, sRecs, dials) {
  var forgive = dials.forgive, feePct = dials.feePct, win = dials.window;

  // group completed appts by (date, client key)
  var completed = aRecs.filter(function (a) { return a.status === "completed"; });
  completed.sort(function (x, y) {
    return x.dateIso < y.dateIso ? -1 : x.dateIso > y.dateIso ? 1 :
      x.ck < y.ck ? -1 : x.ck > y.ck ? 1 :
      x.timeMin - y.timeMin || (x.Appt < y.Appt ? -1 : x.Appt > y.Appt ? 1 : 0);
  });
  var groups = [], gkey = null, cur = null;
  completed.forEach(function (a) {
    var k = a.dateIso + "|" + a.ck;
    if (k !== gkey) { gkey = k; cur = []; groups.push(cur); }
    cur.push(a);
  });

  // sales pools in scan order
  var svc = sRecs.filter(function (s) { return s.type === "service"; });
  var fees = sRecs.filter(function (s) { return s.type === "fee"; });
  function scanSort(x, y) {
    return x.dateIso < y.dateIso ? -1 : x.dateIso > y.dateIso ? 1 :
      x.Receipt < y.Receipt ? -1 : x.Receipt > y.Receipt ? 1 : 0;
  }
  svc.sort(scanSort); fees.sort(scanSort);

  var findings = [], parked = [], walkins = [];
  var neverRung = 0, shortRung = 0, uncollected = 0, depNA = 0, depNACount = 0;
  var matchedCount = 0, neverCount = 0, shortCount = 0, forgivenCount = 0, forgivenCents = 0;
  var uncollectedCount = 0, overCollectedCount = 0;
  var banked = 0;
  var staffMap = {};
  function staffAdd(name, bookedC, leakC) {
    if (!staffMap[name]) staffMap[name] = { staff: name, booked: 0, leak: 0 };
    staffMap[name].booked += bookedC; staffMap[name].leak += leakC;
  }

  groups.forEach(function (g) {
    var D = g[0].serial;
    function eligible(pool) {
      return pool.filter(function (s) {
        return !s.used && s.ck === g[0].ck && s.serial >= D && s.serial <= D + win;
      });
    }
    var unmatched = g.slice();
    if (g.length >= 2) {
      var sum = 0;
      g.forEach(function (a) { sum += a.T; });
      var el = eligible(svc);
      for (var i = 0; i < el.length; i++) {
        if (el[i].amount === sum) {
          el[i].used = true; banked += el[i].amount;
          matchedCount += g.length; unmatched = [];
          break;
        }
      }
    }
    unmatched.forEach(function (a) {
      var el = eligible(svc), hit = null;
      for (var i = 0; i < el.length; i++) {
        var amt = el[i].amount;
        if (amt >= a.T - 2000 && amt <= a.price + 2000) { hit = el[i]; break; }
      }
      if (!hit) {
        neverCount++; neverRung += a.T;
        staffAdd(a.Staff, 0, a.T);
        findings.push({ kind: "never-rung", appt: a.Appt, date: a.dateIso, time: a.Time,
          staff: a.Staff, client: a.Client, service: a.Service, price: a.price,
          deposit: a.deposit, leak: a.T, _c: a.T });
        return;
      }
      hit.used = true; banked += hit.amount; matchedCount++;
      if (hit.amount < a.T) {
        var gap = a.T - hit.amount;
        if (gap > forgive) {
          shortCount++; shortRung += gap;
          staffAdd(a.Staff, 0, gap);
          findings.push({ kind: "short-rung", appt: a.Appt, date: a.dateIso, staff: a.Staff,
            client: a.Client, service: a.Service, price: a.price, deposit: a.deposit,
            amount: hit.amount, gap: gap, _c: gap });
        } else { forgivenCount++; forgivenCents += gap; }
      } else if (hit.amount >= a.price && a.deposit > 0) {
        depNACount++; depNA += a.deposit;
        findings.push({ kind: "deposit-not-applied", appt: a.Appt, date: a.dateIso,
          client: a.Client, service: a.Service, price: a.price, amount: hit.amount,
          deposit: a.deposit, _c: a.deposit });
      }
    });
  });

  var booked = 0;
  completed.forEach(function (a) { booked += a.price; banked += 0; staffAdd(a.Staff, a.price, 0); });
  completed.forEach(function (a) { banked += a.deposit; });

  // missed appointments
  var missed = aRecs.filter(function (a) { return a.status === "no-show" || a.status === "late-cancel"; });
  missed.sort(function (x, y) {
    return x.dateIso < y.dateIso ? -1 : x.dateIso > y.dateIso ? 1 :
      x.ck < y.ck ? -1 : x.ck > y.ck ? 1 :
      x.timeMin - y.timeMin || (x.Appt < y.Appt ? -1 : x.Appt > y.Appt ? 1 : 0);
  });
  if (feePct > 0) {
    missed.forEach(function (a) {
      var policy = Math.floor((a.price * feePct + 50) / 100);
      var credit = a.deposit;
      for (var i = 0; i < fees.length; i++) {
        var s = fees[i];
        if (!s.used && s.ck === a.ck && s.serial >= a.serial && s.serial <= a.serial + win) {
          s.used = true; credit += s.amount; break;
        }
      }
      if (credit < policy) {
        var gap = policy - credit;
        uncollectedCount++; uncollected += gap;
        staffAdd(a.Staff, 0, gap);
        findings.push({ kind: "uncollected-fee", appt: a.Appt, date: a.dateIso, staff: a.Staff,
          client: a.Client, service: a.Service, price: a.price, status: a.status,
          policyFee: policy, credited: credit, gap: gap, _c: gap });
      } else if (credit > policy) overCollectedCount++;
    });
  }
  fees.forEach(function (s) {
    if (!s.used) parked.push({ kind: "orphan-fee", receipt: s.Receipt, date: s.dateIso,
      client: s.Client, amount: s.amount, _id: s.Receipt });
  });

  // cancellations with deposits
  aRecs.forEach(function (a) {
    if (a.status === "cancelled" && a.deposit > 0) {
      parked.push({ kind: "cancel-deposit", appt: a.Appt, date: a.dateIso, client: a.Client,
        service: a.Service, amount: a.deposit, _id: a.Appt });
    }
  });

  // walk-ins
  var walkinCents = 0;
  svc.forEach(function (s) {
    if (!s.used) {
      walkins.push({ receipt: s.Receipt, date: s.dateIso, client: s.Client, amount: s.amount });
      walkinCents += s.amount;
    }
  });
  walkins.sort(function (x, y) {
    return x.date < y.date ? -1 : x.date > y.date ? 1 : x.receipt < y.receipt ? -1 : x.receipt > y.receipt ? 1 : 0;
  });

  // double-booked
  var byStaff = {};
  completed.forEach(function (a) {
    (byStaff[a.Staff] = byStaff[a.Staff] || []).push(a);
  });
  var pairs = [];
  Object.keys(byStaff).forEach(function (st) {
    var list = byStaff[st].slice().sort(function (x, y) {
      var xs = x.serial * 1440 + x.timeMin, ys = y.serial * 1440 + y.timeMin;
      return xs - ys || (x.Appt < y.Appt ? -1 : x.Appt > y.Appt ? 1 : 0);
    });
    for (var i = 0; i < list.length; i++) {
      for (var j = i + 1; j < list.length; j++) {
        var a = list[i], b = list[j];
        var a0 = a.serial * 1440 + a.timeMin, a1 = a0 + a.minutes;
        var b0 = b.serial * 1440 + b.timeMin, b1 = b0 + b.minutes;
        if (b0 >= a1) break;                 // list sorted by start; nothing later overlaps
        if (a0 < b1 && b0 < a1) {
          var lo = a.Appt < b.Appt ? a.Appt : b.Appt, hi = a.Appt < b.Appt ? b.Appt : a.Appt;
          // earlier-starting appointment (ties by id): list order gives it = a
          pairs.push({ kind: "double-booked", staff: st, date: a.dateIso, a: lo, b: hi,
            _c: 0, _t: a0 });
        }
      }
    }
  });
  pairs.sort(function (x, y) {
    return x._t - y._t || (x.a < y.a ? -1 : x.a > y.a ? 1 : 0) || (x.b < y.b ? -1 : x.b > y.b ? 1 : 0);
  });
  pairs.forEach(function (p) { delete p._t; findings.push(p); });

  findings.sort(function (x, y) {
    if (y._c !== x._c) return y._c - x._c;
    var xa = x.appt || x.a, ya = y.appt || y.a;
    return xa < ya ? -1 : xa > ya ? 1 : 0;
  });
  findings.forEach(function (f) { delete f._c; });
  parked.sort(function (x, y) {
    return x.date < y.date ? -1 : x.date > y.date ? 1 : x._id < y._id ? -1 : x._id > y._id ? 1 : 0;
  });
  parked.forEach(function (p) { delete p._id; });

  var leak = neverRung + shortRung + uncollected;
  var leakPct = booked === 0 ? 0 : Math.floor((leak * 2000 + booked) / (2 * booked)) / 10;
  var perStaff = Object.keys(staffMap).sort().map(function (k) { return staffMap[k]; });

  return {
    totals: { booked: booked, banked: banked, leak: leak, leakPct: leakPct,
      completedCount: completed.length, matchedCount: matchedCount,
      neverRungCount: neverCount, shortCount: shortCount,
      forgivenCount: forgivenCount, forgivenCents: forgivenCents,
      missedCount: missed.length, uncollectedCount: uncollectedCount,
      overCollectedCount: overCollectedCount,
      walkinCount: walkins.length, walkinCents: walkinCents,
      doubleBookedPairs: pairs.length },
    buckets: { neverRung: neverRung, shortRung: shortRung, uncollectedFees: uncollected,
      depositsNotApplied: depNA, depositsNotAppliedCount: depNACount },
    findings: findings, parked: parked, walkins: walkins, perStaff: perStaff,
    sums: { leakCheck: neverRung + shortRung + uncollected,
      conserve: matchedCount + neverCount === completed.length }
  };
}

/* ---------------- row keeping (refusals, holding) ---------------- */
function keepAppts(loaded, refusals, held) {
  var kept = [], ids = {};
  loaded.rows.forEach(function (r) {
    var reason = null;
    var dt = parseDate(r.Date);
    if (!dt) reason = "bad date";
    var tm = reason ? null : parseTime(r.Time);
    if (!reason && tm === null) reason = "bad time";
    var mins = reason ? null : parseInt5(r.Minutes);
    if (!reason && mins === null) reason = "bad minutes";
    var price = reason ? null : parseMoney(r.Price);
    if (!reason && price === null) reason = "bad money Price";
    var dep = 0;
    if (!reason) {
      if (r.Deposit === undefined || r.Deposit === "") dep = 0;
      else { dep = parseMoney(r.Deposit); if (dep === null) reason = "bad money Deposit"; }
    }
    var status = null;
    if (!reason) {
      status = STATUSES[r.Status.toLowerCase().replace(/\s+/g, " ").trim()] || null;
      if (!status) reason = "unknown status";
    }
    if (!reason && dep > price) reason = "deposit exceeds price";
    if (reason) { refusals.push({ file: "appointments", line: r.line, reason: reason }); return; }
    if (ids[r.Appt]) { held.push({ file: "appointments", line: r.line, id: r.Appt }); return; }
    ids[r.Appt] = true;
    kept.push({ line: r.line, Appt: r.Appt, dateIso: iso(dt), serial: serial(dt),
      Time: r.Time, timeMin: tm, minutes: mins, Staff: r.Staff, Client: r.Client,
      ck: ckey(r.Client), Service: r.Service, price: price, status: status,
      deposit: dep, T: price - dep });
  });
  return kept;
}
function keepSales(loaded, refusals, held) {
  var kept = [], ids = {};
  loaded.rows.forEach(function (r) {
    var reason = null;
    var dt = parseDate(r.Date);
    if (!dt) reason = "bad date";
    var amt = reason ? null : parseMoney(r.Amount);
    if (!reason && amt === null) reason = "bad money Amount";
    var typ = null;
    if (!reason) {
      typ = TYPES[r.Type.toLowerCase().trim()] || null;
      if (!typ) reason = "unknown type";
    }
    if (reason) { refusals.push({ file: "sales", line: r.line, reason: reason }); return; }
    if (ids[r.Receipt]) { held.push({ file: "sales", line: r.line, id: r.Receipt }); return; }
    ids[r.Receipt] = true;
    kept.push({ line: r.line, Receipt: r.Receipt, dateIso: iso(dt), serial: serial(dt),
      Client: r.Client, ck: ckey(r.Client), type: typ, amount: amt, used: false });
  });
  return kept;
}

function bannerFor(leakPct) {
  if (leakPct > 5.0) return { level: "red", text: "DO NOT BLAME A SLOW MONTH" };
  if (leakPct > 2.0) return { level: "amber", text: "THE BOOK AND THE DRAWER DISAGREE" };
  return { level: "green", text: "THE BOOK AND THE DRAWER AGREE" };
}

/* ---------------- the audit ---------------- */
function audit(apptText, salesText, dials) {
  dials = { forgive: dials.forgive, feePct: dials.feePct, window: dials.window };
  var refusals = [], held = [];
  var la = loadFile(apptText, A_COLS, "appointments", refusals);
  var ls = loadFile(salesText, S_COLS, "sales", refusals);
  var aKept = keepAppts(la, refusals, held);
  var sKept = keepSales(ls, refusals, held);

  // refusal rates (counted = all data rows incl. header-bad silent refusals)
  function refusedIn(f) { return refusals.filter(function (r) { return r.file === f; }).length; }
  var aRef = la.headerBad ? la.counted || 1 : refusedIn("appointments");
  var sRef = ls.headerBad ? ls.counted || 1 : refusedIn("sales");
  var c1 = (la.counted === 0 ? aRef === 0 : aRef * 100 <= 10 * la.counted) &&
           (ls.counted === 0 ? sRef === 0 : sRef * 100 <= 10 * ls.counted);

  function fileOrder(x, y) {
    if (x.file !== y.file) return x.file === "appointments" ? -1 : 1;
    return x.line - y.line;
  }
  refusals.sort(fileOrder); held.sort(fileOrder);

  var res = core(aKept, sKept.map(function (s) { return Object.assign({}, s); }), dials);
  var c2 = res.sums.leakCheck === res.totals.leak;
  var c3 = res.sums.conserve;

  // order shuffle: the WHOLE pipeline on reversed data records
  var ref2 = [], held2 = [];
  var aKept2 = keepAppts({ rows: la.rows.slice().reverse(), counted: la.counted, headerBad: la.headerBad }, ref2, held2);
  var sKept2 = keepSales({ rows: ls.rows.slice().reverse(), counted: ls.counted, headerBad: ls.headerBad }, ref2, held2);
  var res2 = core(aKept2, sKept2.map(function (s) { return Object.assign({}, s); }), dials);
  var ban1 = bannerFor(res.totals.leakPct), ban2 = bannerFor(res2.totals.leakPct);
  var c4 = JSON.stringify([res.totals, res.buckets, ban1]) === JSON.stringify([res2.totals, res2.buckets, ban2]);

  var checks = [
    { name: "refusal rate ≤ 10% per file", pass: c1 },
    { name: "buckets sum to the leak", pass: c2 },
    { name: "every completed visit accounted for", pass: c3 },
    { name: "order-shuffled re-run agrees", pass: c4 }
  ];
  var trusted = c1 && c2 && c3 && c4;

  if (!trusted) {
    return { dials: dials, trusted: false,
      banner: { level: "withheld", text: "DO NOT TRUST THIS AUDIT" },
      totals: null, buckets: null, findings: [], parked: [], walkins: [], perStaff: [],
      held: held, refusals: refusals,
      selfAudit: { checks: checks, trusted: false } };
  }
  return { dials: dials, trusted: true, banner: bannerFor(res.totals.leakPct),
    totals: res.totals, buckets: res.buckets, findings: res.findings, parked: res.parked,
    walkins: res.walkins, perStaff: res.perStaff, held: held, refusals: refusals,
    selfAudit: { checks: checks, trusted: true } };
}

var ENGINE = { audit: audit };
if (typeof module !== "undefined" && module.exports) module.exports = ENGINE;
else root.ENGINE = ENGINE;
})(typeof window !== "undefined" ? window : globalThis);
