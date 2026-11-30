/* engine_v1.js — PROMPT 1's build, kept exactly as naive as it came back.
   Runnable on purpose. Its lies, annotated:
   LIE 1: parses CSV with split(",") — every service name containing a comma
          ("Wash, Cut & Finish") explodes its row into 11 fields, and the row is
          dropped on the floor with a counter, not a name.
   LIE 2: marks a completed appointment "paid" if that client has ANY sale row
          anywhere in the register — any date, any amount, any type. A client who
          bought a $24 bottle of shampoo in March "paid for" an August balayage.
   LIE 3: retail counts toward money-in (see LIE 2 — type is never checked).
   LIE 4: no-show fees are assumed collected: it adds 25% of each missed visit's
          price to "recovered fees" without looking at the drawer at all. */
(function (root) {
"use strict";
function audit(apptText, salesText) {
  var aLines = apptText.replace(/^﻿/, "").split(/\r?\n/).filter(function (l) { return l.trim(); });
  var sLines = salesText.replace(/^﻿/, "").split(/\r?\n/).filter(function (l) { return l.trim(); });
  var aHead = aLines[0].split(","), sHead = sLines[0].split(",");
  var dropped = 0, completed = 0, paid = 0, unpaid = [], unpaidTotal = 0, feeRecovered = 0, missed = 0;
  var paidClients = {};
  for (var j = 1; j < sLines.length; j++) {
    var sf = sLines[j].split(",");
    if (sf.length !== sHead.length) { continue; }
    paidClients[(sf[2] || "").trim().toLowerCase()] = true;   // LIE 2 + LIE 3
  }
  for (var i = 1; i < aLines.length; i++) {
    var f = aLines[i].split(",");                              // LIE 1
    if (f.length !== aHead.length) { dropped++; continue; }
    var status = (f[8] || "").trim().toLowerCase();
    var price = Math.round(parseFloat(f[7]) * 100) || 0;
    var client = (f[5] || "").trim().toLowerCase();
    if (status === "completed") {
      completed++;
      if (paidClients[client]) paid++;                         // LIE 2
      else { unpaid.push({ appt: f[0], client: f[5], service: f[6], price: price }); unpaidTotal += price; }
    } else if (status === "no-show" || status === "late-cancel") {
      missed++; feeRecovered += Math.round(price * 0.25);      // LIE 4
    }
  }
  return { dropped: dropped, completed: completed, paid: paid,
    unpaid: unpaid, unpaidTotal: unpaidTotal, missed: missed, feeRecovered: feeRecovered,
    verdict: "Checked " + completed + " completed appointments: " + paid + " paid. Only $" +
      (unpaidTotal / 100).toFixed(2) + " unaccounted across " + unpaid.length +
      " visits, and your no-show policy recovered $" + (feeRecovered / 100).toFixed(2) +
      " on " + missed + " missed visits. The book and the drawer basically agree." };
}
var V1 = { audit: audit };
if (typeof module !== "undefined" && module.exports) module.exports = V1;
else root.V1 = V1;
})(typeof window !== "undefined" ? window : globalThis);
