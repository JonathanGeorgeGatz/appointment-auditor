/* engine_v2.js — PROMPT 2's build: told to be strict, it invented rules nobody
   made. Runnable on purpose. Its lies, annotated:
   LIE 1: a payment only counts if it lands the SAME DAY at the EXACT full price —
          deposits, card batches that settle tomorrow, and combined cut-plus-color
          rings all become "missing money" at full price.
   LIE 2: every service sale without a booking is flagged "unbooked revenue —
          possible theft" and its dollars join the problem total. Walk-ins are a
          crime now.
   LIE 3: it bills the no-show fee on PLAIN cancellations too — people who called
          a week ahead owe 25% in v2's court.
   LIE 4: a deposit on a missed visit is counted as owed back AND the fee owed in
          full on top — the same dollars counted against you twice.
   LIE 5: rows it cannot parse are "estimated" into the total at the average
          finding size, which is how a refusal list becomes extra damages. */
(function (root) {
"use strict";
function parseCsv(text) {
  var rows = [], f = "", cur = [], q = false;
  text = text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  for (var i = 0; i < text.length; i++) {
    var c = text[i];
    if (q) { if (c === '"') { if (text[i+1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { cur.push(f.trim()); f = ""; }
    else if (c === "\n") { cur.push(f.trim()); if (cur.join("")) rows.push(cur); cur = []; f = ""; }
    else f += c;
  }
  if (f || cur.length) { cur.push(f.trim()); if (cur.join("")) rows.push(cur); }
  return rows;
}
function cents(s) { var m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(s).replace(/[$,]/g, ""));
  return m ? +m[1] * 100 + (+((m[2] || "0") + "0").slice(0, 2)) : null; }
function audit(apptText, salesText) {
  var A = parseCsv(apptText), S = parseCsv(salesText);
  var unread = 0, flagged = [], total = 0, walkins = 0, walkinCents = 0;
  var saleByKey = {};                      // date|client -> [amounts]
  var usedBookings = {};
  for (var j = 1; j < S.length; j++) {
    var s = S[j];
    if (s.length !== S[0].length || cents(s[4]) === null) { unread++; continue; }
    var k = s[1] + "|" + s[2].toLowerCase();
    (saleByKey[k] = saleByKey[k] || []).push({ type: s[3].toLowerCase(), amt: cents(s[4]), receipt: s[0] });
  }
  for (var i = 1; i < A.length; i++) {
    var a = A[i];
    if (a.length !== A[0].length || cents(a[7]) === null) { unread++; continue; }
    var status = a[8].toLowerCase().replace(/\s+/g, "-");
    var price = cents(a[7]), dep = a[9] ? (cents(a[9]) || 0) : 0;
    var k2 = a[1] + "|" + a[5].toLowerCase();
    if (status === "completed") {
      var pool = saleByKey[k2] || [], hit = false;
      for (var p = 0; p < pool.length; p++) {
        if (pool[p].type === "service" && pool[p].amt === price && !pool[p].used) {  // LIE 1
          pool[p].used = true; usedBookings[k2] = true; hit = true; break;
        }
      }
      if (!hit) { flagged.push({ appt: a[0], why: "no same-day full-price payment", amt: price }); total += price; }
    } else if (status === "no-show" || status === "late-cancel" || status === "cancelled" || status === "canceled") {
      var fee = Math.round(price * 0.25);                       // LIE 3
      var owed = fee + dep;                                     // LIE 4
      flagged.push({ appt: a[0], why: "missed/cancelled — fee and deposit owed", amt: owed });
      total += owed;
    } else unread++;
  }
  Object.keys(saleByKey).forEach(function (k) {
    saleByKey[k].forEach(function (s) {
      if (s.type === "service" && !s.used) {                    // LIE 2
        walkins++; walkinCents += s.amt;
        flagged.push({ appt: s.receipt, why: "unbooked revenue — possible theft", amt: s.amt });
        total += s.amt;
      }
    });
  });
  var avg = flagged.length ? Math.round(total / flagged.length) : 0;
  var estimated = unread * avg;                                 // LIE 5
  total += estimated;
  return { flagged: flagged.length, unread: unread, estimated: estimated,
    walkins: walkins, walkinCents: walkinCents, total: total,
    verdict: "STRICT AUDIT: " + flagged.length + " problems found. $" + (total / 100).toFixed(2) +
      " missing or suspect (includes $" + (estimated / 100).toFixed(2) + " estimated across " +
      unread + " unreadable rows). Investigate your front desk." };
}
var V2 = { audit: audit };
if (typeof module !== "undefined" && module.exports) module.exports = V2;
else root.V2 = V2;
})(typeof window !== "undefined" ? window : globalThis);
