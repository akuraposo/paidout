import assert from "node:assert/strict";
import { test } from "node:test";
import {
  feeEstimate,
  invoiceErrors,
  isId,
  isoDay,
  parseAmount,
  parseCardAmount,
  percentLabel,
  quoteTopUp,
  readInvoiceInput,
  splitByShare,
  topUpProblem,
  topUpTotal,
  usd,
} from "./domain.ts";

test("split always adds up to the invoice", () => {
  assert.deepEqual(splitByShare(120000, 30), { wallet: 84000, card: 36000 });
  for (let share = 0; share <= 100; share++) {
    const s = splitByShare(33333, share);
    assert.equal(s.wallet + s.card, 33333);
    assert.ok(s.wallet >= 0 && s.card >= 0);
  }
});

test("top-up cost equals what the Vibed sandbox charged", () => {
  // Measured with POST /payments on 25 December 2026.
  const measured: [number, boolean, number][] = [
    [900, false, 1950],
    [5055, false, 6263],
    [900, true, 945],
    [1001, true, 1050],
    [3333, true, 3470],
    [10001, true, 10392],
    [90000, true, 93430],
  ];
  for (const [card, hasCard, price] of measured) assert.equal(topUpTotal(quoteTopUp(card, hasCard)), price);
  assert.equal(topUpTotal(quoteTopUp(0, false)), 0);
  assert.equal(topUpTotal(quoteTopUp(10000, true, { issueFee: 0, percent: 5, fixed: 100 })), 10600);
});

test("top-up limits are explained", () => {
  assert.match(topUpProblem(quoteTopUp(899, true), true, 99999)!, /smallest .* \$9\.00/);
  assert.match(topUpProblem(quoteTopUp(10000, true), true, 10000)!, /smaller share/);
  assert.equal(topUpProblem(quoteTopUp(900, true), true, 99999), null);
  assert.equal(topUpProblem(quoteTopUp(0, true), true, 0), null);
  assert.match(topUpProblem(quoteTopUp(999, false), false, 99999)!, /first top-up .* \$10\.00/);
  assert.equal(topUpProblem(quoteTopUp(1000, false), false, 99999), null);
});

test("amount parsing", () => {
  assert.equal(parseAmount("1,200.00"), 120000);
  assert.equal(parseAmount("19.9"), 1990);
  assert.equal(parseAmount("0.29"), 29);
  for (const bad of ["", "0", "-5", "abc", "1,20", "1.234", "1e5", "9999999999"])
    assert.equal(parseAmount(bad), null, bad);
});

test("a typed card amount survives being stored as a percent", () => {
  for (const amount of [120000, 33333, 99_999_999])
    for (const card of [0, 1, 499, 30001, 33333]) {
      const parsed = parseCardAmount((card / 100).toFixed(2), amount);
      assert.equal(parsed, card);
      assert.equal(splitByShare(amount, (card / amount) * 100).card, card);
    }
  assert.equal(parseCardAmount("$300", 120000), 30000);
  assert.equal(parseCardAmount("1,200.00", 120000), 120000);
  for (const bad of ["", "$", "1200.01", "-1", "abc"]) assert.equal(parseCardAmount(bad, 120000), null, bad);
  assert.equal(parseCardAmount("0", 0), null);
});

test("money format", () => {
  assert.equal(usd(129617), "$1,296.17");
  assert.equal(usd(-2400), "-$24.00");
});

test("fee estimate matches the real cost", () => {
  assert.match(feeEstimate(36000, true), /^About \$13\.78 in virtual card fees\. /);
  assert.match(feeEstimate(36000, false), /^About \$23\.83 .*\$10\.05 for a new virtual card/);
  assert.match(feeEstimate(0, true), /^No virtual card fees/);
  assert.match(feeEstimate(899, true), /smallest/);
  assert.match(feeEstimate(999, false), /first top-up/);
});

test("percent labels never hide a small amount", () => {
  const cases: [number, string][] = [
    [0, "0%"], [0.1, "<1%"], [0.99, "<1%"], [1, "1%"], [29.6, "30%"],
    [99, "99%"], [99.01, ">99%"], [99.75, ">99%"], [100, "100%"],
  ];
  for (const [share, label] of cases) assert.equal(percentLabel(share), label);
});

const input = { client: "A", email: "a@b.example", purpose: "C", amount: 10000, share: 10, due: "2027-01-15", payTo: "", senderName: "Me", senderEmail: "me@b.example" };

test("an invoice must be complete before it is sent", () => {
  assert.deepEqual(invoiceErrors(input, "2027-01-15"), {});
  const empty = { client: "", email: "x", purpose: "", amount: 0, due: "2027-01-14", payTo: "", senderName: "", senderEmail: "me" };
  assert.deepEqual(Object.keys(invoiceErrors(empty, "2027-01-15")), [
    ...["client", "email", "purpose", "amount", "due", "senderName", "senderEmail"],
  ]);
});

test("untrusted invoice input is checked and trimmed", () => {
  assert.equal(readInvoiceInput({ ...input, client: "  A  ", extra: 1 })?.client, "A");
  assert.ok(!("extra" in readInvoiceInput({ ...input, extra: 1 })!));
  for (const bad of [
    null, "x", {}, { ...input, amount: 1.5 }, { ...input, amount: -1 }, { ...input, amount: "100" },
    { ...input, amount: 1e12 }, { ...input, share: 101 }, { ...input, share: NaN }, { ...input, due: "2027-02-31" },
    { ...input, client: "x".repeat(121) }, { ...input, email: { $: 1 } }, { ...input, payTo: 1 }, { ...input, payTo: undefined },
    { ...input, senderName: undefined }, { ...input, senderEmail: "x".repeat(121) },
  ])
    assert.equal(readInvoiceInput(bad), null, JSON.stringify(bad));
});

test("invisible characters and strange ids are not stored", () => {
  assert.equal(readInvoiceInput({ ...input, client: "A\u0000B\n" })?.client, "A B");
  assert.equal(readInvoiceInput({ ...input, client: "\u0000" })?.client, "");
  assert.equal(readInvoiceInput({ ...input, client: "Café 株式会社" })?.client, "Café 株式会社");
  assert.ok(isId("ckX7qLj__syC1RGo6HZ4aw"));
  for (const bad of ["", "a\u0000", "a b", "a\n", "x".repeat(65), null, 5, ["a"]]) assert.equal(isId(bad), false);
});

test("dates roll over months and years", () => {
  assert.equal(isoDay(14, new Date(2026, 11, 25, 23, 59)), "2027-01-08");
  assert.equal(isoDay(0, new Date(2027, 0, 1, 0, 1)), "2027-01-01");
});
