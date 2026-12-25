import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, before, beforeEach, test } from "node:test";
import { DEFAULT_PRICES, isoDay, quoteTopUp, topUpTotal } from "../domain.ts";
import * as books from "./books.ts";
import { openDb, type Db } from "./db.ts";
import { isVibedSignature, toActivity } from "./vibed.ts";

/** A small stand-in for the Vibed sandbox. Set `next` to make one coming request fail. */
type Fail = { on: RegExp; status?: number; code?: string; after?: boolean };
let payments: Map<string, { id: string; status: string; card_id: string | null; amount_usd: number; price_usd: number }>;
let keys: Map<string, string>;
let cards = 0;
let paymentIds = 0;
let fail: Fail | null;
let extraCents = 0;
let finishAs = "completed";
let requests: string[];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function handle(method: string, path: string, body: Record<string, unknown>, key: string | null) {
  if (method === "POST" && path === "/payments") {
    const known = keys.get(key!);
    if (known) return json(payments.get(known), 201);
    const id = `pay_${++paymentIds}`;
    const card = Math.round((body.amount_usd as number) * 100);
    const price = topUpTotal(quoteTopUp(card, body.type === "topup")) + extraCents;
    payments.set(id, {
      id,
      status: "waiting",
      card_id: (body.card_id as string) ?? null,
      amount_usd: card / 100,
      price_usd: price / 100,
    });
    keys.set(key!, id);
    return json(payments.get(id), 201);
  }
  const paying = path.match(/^\/sandbox\/payments\/(.+)\/pay$/);
  if (paying) {
    const p = payments.get(paying[1])!;
    if (p.status === "waiting") {
      p.status = finishAs;
      if (finishAs === "completed") p.card_id ??= `card_${++cards}`;
    }
    return json(p);
  }
  const p = payments.get(path.replace("/payments/", ""));
  return p ? json(p) : json({ error: { code: "PAYMENT_NOT_FOUND", message: "" } }, 404);
}

const realFetch = globalThis.fetch;
let db: Db;
let n = 0;
let me: string;

before(async () => {
  // Set TEST_DATABASE_URL to an empty database to run the same tests on hosted Postgres.
  db = await openDb(process.env.TEST_DATABASE_URL);
  process.env.VIBED_API_KEY = "vbd_test_fake";
});

beforeEach(async () => {
  payments = new Map();
  keys = new Map();
  cards = 0;
  fail = null;
  extraCents = 0;
  finishAs = "completed";
  requests = [];
  console.error = () => {};
  globalThis.fetch = async (url, init) => {
    const path = String(url).split("/api/v1")[1];
    const method = init?.method ?? "GET";
    requests.push(`${method} ${path}`);
    const headers = new Headers(init?.headers);
    const run = () => handle(method, path, init?.body ? JSON.parse(String(init.body)) : {}, headers.get("idempotency-key"));
    if (fail?.on.test(`${method} ${path}`)) {
      const f = fail;
      fail = null;
      if (f.after) run();
      if (!f.status) throw new TypeError("network");
      return json({ error: { code: f.code ?? "X", message: "" } }, f.status);
    }
    if (method !== "POST") return run();
    // Like the real sandbox: a change starts from what it read, and overwrites what others did meanwhile.
    const before = structuredClone({ payments, keys });
    await new Promise((done) => setTimeout(done, 1));
    ({ payments, keys } = before);
    return run();
  };
  me = `workspace_${++n}`;
  await books.openWorkspace(db, me);
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const input = { client: "A", email: "a@b.example", purpose: "C", amount: 100000, share: 30, due: isoDay(7), payTo: "", senderName: "Me", senderEmail: "me@b.example" };
const wallet = async () => (await books.openWorkspace(db, me)).wallet;
/** Approves exactly the cost that the page would show. */
async function start(id: string, card: number) {
  const { cardId } = await books.openWorkspace(db, me);
  return books.startTopUp(db, me, id, card, topUpTotal(quoteTopUp(card, cardId !== null)), DEFAULT_PRICES);
}
const get = async (id: string) => (await books.findInvoice(db, me, id))!;

async function paidInvoice() {
  const invoice = (await books.saveInvoice(db, me, null, input, "waiting"))!;
  assert.equal(await books.payInvoice(db, invoice.id), true);
  return invoice.id;
}

test("a new workspace gets the samples once", async () => {
  await Promise.all([books.openWorkspace(db, "twice"), books.openWorkspace(db, "twice")]);
  assert.equal((await books.listInvoices(db, "twice")).length, 2);
  assert.equal(await wallet(), 48000);
});

test("draft, send, pay: nothing counts twice", async () => {
  const empty = { client: "", email: "", purpose: "", amount: 0, share: 30, due: "", payTo: "", senderName: "", senderEmail: "" };
  const draft = (await books.saveInvoice(db, me, null, empty, "draft"))!;
  assert.equal(draft.number, "003");
  assert.equal(await books.findPublicInvoice(db, draft.id), null, "a draft has no public page");
  assert.equal(await books.saveInvoice(db, me, draft.id, empty, "waiting"), null, "an incomplete draft is not sent");
  assert.equal((await books.saveInvoice(db, me, draft.id, input, "waiting"))?.status, "waiting");
  assert.equal(await books.saveInvoice(db, me, draft.id, input, "draft"), null, "a sent invoice cannot change");

  const paid = await Promise.all([1, 2, 3].map(() => books.payInvoice(db, draft.id)));
  assert.deepEqual(paid.filter(Boolean), [true]);
  assert.equal(await wallet(), 48000 + 100000);
  assert.equal(await books.removeInvoice(db, me, draft.id), false, "a paid invoice stays");
});

test("a cancelled invoice cannot be paid", async () => {
  const invoice = (await books.saveInvoice(db, me, null, input, "waiting"))!;
  assert.equal(await books.removeInvoice(db, me, invoice.id), true);
  assert.equal(await books.payInvoice(db, invoice.id), false);
  assert.equal((await books.findPublicInvoice(db, invoice.id))?.invoice.status, "cancelled");
});

test("another browser cannot see or change my invoices", async () => {
  const id = await paidInvoice();
  await books.openWorkspace(db, "stranger");
  assert.equal(await books.findInvoice(db, "stranger", id), null);
  assert.equal(await books.removeInvoice(db, "stranger", id), false);
  assert.match((await books.startTopUp(db, "stranger", id, 0, 0, DEFAULT_PRICES))!, /changed/);
  assert.equal((await get(id)).topUp, null);
  const page = await books.findPublicInvoice(db, id);
  assert.deepEqual(Object.keys(page!.invoice).sort(), [
    ...["amount", "due", "id", "number", "paidOn", "payTo", "purpose", "reference"],
    ...["senderEmail", "senderName", "status", "txSignature"],
  ]);
});

test("the first top-up creates the virtual card, the next one uses it", async () => {
  const [first, second] = [await paidInvoice(), await paidInvoice()];
  assert.equal(await start(first, 30000), null);
  await books.advanceTopUp(db, first);
  assert.equal((await get(first)).topUpState, "done");
  assert.equal((await books.openWorkspace(db, me)).cardId, "card_1");
  assert.equal(await wallet(), 48000 + 200000 - 30000 - 1005 - 1150);

  assert.equal(await start(second, 10000), null);
  await books.advanceTopUp(db, second);
  assert.equal(cards, 1);
  assert.equal(await wallet(), 48000 + 200000 - 32155 - 10390);
});

test("approving twice takes the money once", async () => {
  const id = await paidInvoice();
  const answers = await Promise.all([start(id, 30000), start(id, 30000)]);
  assert.equal(answers.filter((a) => a === null).length, 1);
  await Promise.all([1, 2, 3].map(() => books.advanceTopUp(db, id)));
  assert.equal(payments.size, 1);
  assert.equal(await wallet(), 48000 + 100000 - 32155);
});

test("only one top-up runs at a time, but keeping everything always works", async () => {
  const [first, second] = [await paidInvoice(), await paidInvoice()];
  await start(first, 30000);
  assert.match((await start(second, 30000))!, /still processing/);
  assert.equal(await start(second, 0), null);
  assert.equal((await get(second)).topUpState, "done");
});

test("two top-ups approved at the same moment: only one starts", async () => {
  const [first, second] = [await paidInvoice(), await paidInvoice()];
  const answers = await Promise.all([start(first, 30000), start(second, 30000)]);
  assert.equal(answers.filter((a) => a === null).length, 1);
  assert.equal(await wallet(), 248000 - 32155);
});

test("invoices saved at the same moment get different numbers", async () => {
  const saved = await Promise.all([1, 2, 3, 4].map(() => books.saveInvoice(db, me, null, input, "waiting")));
  assert.deepEqual(saved.map((i) => i?.number).sort(), ["003", "004", "005", "006"]);
});

test("amounts from the browser are checked again", async () => {
  const id = await paidInvoice();
  for (const bad of [-1, 1.5, 100001, NaN, "300" as unknown as number]) assert.match((await start(id, bad))!, /Choose an amount/);
  assert.match((await start(id, 500))!, /at least/);
  assert.equal(await wallet(), 148000);
});

for (const on of [/POST \/payments$/, /\/pay$/, /GET \/payments/])
  for (const after of [false, true])
    test(`no answer from ${on}, ${after ? "but it worked" : "nothing happened"}: retry books it once`, async () => {
      const id = await paidInvoice();
      await start(id, 30000);
      if (on.source.startsWith("GET")) {
        fail = { on: /\/pay$/ };
        await books.advanceTopUp(db, id);
      }
      fail = { on, after };
      await books.advanceTopUp(db, id);
      assert.equal((await get(id)).topUpState, "processing");
      assert.equal(await wallet(), 148000 - 32155, "the money stays reserved");
      await books.advanceTopUp(db, id);
      assert.equal((await get(id)).topUpState, "done");
      assert.equal(payments.size, 1);
      assert.equal(await wallet(), 148000 - 32155);
    });

test("a clear no gives the money back, and a new try is a new payment", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  fail = { on: /POST \/payments$/, status: 400, code: "BAD_AMOUNT" };
  await books.advanceTopUp(db, id);
  const invoice = await get(id);
  assert.equal(invoice.topUp, null);
  assert.match(invoice.topUpProblem!, /back in your wallet/);
  assert.equal(await wallet(), 148000);

  assert.equal(await start(id, 30000), null);
  await books.advanceTopUp(db, id);
  assert.equal((await get(id)).topUpState, "done");
  assert.equal((await get(id)).topUpProblem, null);
});

test("a no after the payment exists never gives money back that was spent", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  fail = { on: /\/pay$/, status: 409, after: true };
  await books.advanceTopUp(db, id);
  assert.equal((await get(id)).topUpState, "processing");
  fail = { on: /GET \/payments/, status: 401 };
  await books.advanceTopUp(db, id);
  assert.equal(await wallet(), 148000 - 32155);
  await books.advanceTopUp(db, id);
  assert.equal((await get(id)).topUpState, "done");
});

test("a payment that Vibed refuses to take gives the money back", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  fail = { on: /\/pay$/, status: 422 };
  await books.advanceTopUp(db, id);
  assert.equal((await get(id)).topUpState, null);
  assert.match((await get(id)).topUpProblem!, /back in your wallet/);
  assert.equal(await wallet(), 148000);
});

test("a refused payment that was paid after all is booked, not given back", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  fail = { on: /\/pay$/, status: 422, after: true };
  await books.advanceTopUp(db, id);
  assert.equal((await get(id)).topUpState, "done");
  assert.equal(await wallet(), 148000 - 32155);
});

test("a finished top-up does not need the card id again", async () => {
  const [first, second] = [await paidInvoice(), await paidInvoice()];
  await start(first, 30000);
  await books.advanceTopUp(db, first);
  await start(second, 30000);
  await db.sql("UPDATE invoices SET payment_id = $2 WHERE id = $1", [second, `no-card-${second}`]);
  payments.set(`no-card-${second}`, { id: `no-card-${second}`, status: "completed", card_id: null, amount_usd: 300, price_usd: 311.5 });
  await books.advanceTopUp(db, second);
  assert.equal((await get(second)).topUpState, "done");
  assert.equal((await books.openWorkspace(db, me)).cardId, "card_1");
});

test("a busy Vibed is not a no", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  for (const status of [409, 429, 500, 503]) {
    fail = { on: /POST \/payments$/, status };
    await books.advanceTopUp(db, id);
    assert.equal((await get(id)).topUpState, "processing", String(status));
  }
});

test("a failed payment gives the money back once", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  finishAs = "failed";
  await Promise.all([books.advanceTopUp(db, id), books.advanceTopUp(db, id)]);
  assert.equal((await get(id)).topUpState, null);
  assert.equal(await wallet(), 148000);
});

test("a changed price is never paid", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  extraCents = 1;
  await books.advanceTopUp(db, id);
  assert.match((await get(id)).topUpProblem!, /price is now \$321\.56, not \$321\.55/);
  assert.equal(requests.some((r) => r.endsWith("/pay")), false);
  assert.equal(await wallet(), 148000);
});

test("never takes more than the freelancer approved", async () => {
  const id = await paidInvoice();
  const prices = { ...DEFAULT_PRICES, issueFee: 5005 };
  assert.match((await books.startTopUp(db, me, id, 30000, 32155, prices))!, /changed to \$361\.55/);
  assert.equal(await wallet(), 148000);
  assert.equal(await books.startTopUp(db, me, id, 30000, 36155, prices), null);
});

test("a payment Vibed does not know gives the money back and unblocks other top-ups", async () => {
  const [first, second] = [await paidInvoice(), await paidInvoice()];
  await start(first, 30000);
  await db.sql("UPDATE invoices SET payment_id = $2 WHERE id = $1", [first, `gone-${first}`]);
  await books.advanceTopUp(db, first);
  assert.match((await get(first)).topUpProblem!, /back in your wallet/);
  assert.equal(await wallet(), 248000);
  assert.equal(await start(second, 30000), null);
});

/** A database that runs `meanwhile` once: after Vibed created the payment, before the app writes it down. */
function duringCreate(meanwhile: () => Promise<unknown>): Db {
  let first = true;
  return {
    ...db,
    sql: async (text, params) => {
      if (first && text.includes("SET payment_id = $2")) {
        first = false;
        await meanwhile();
      }
      return db.sql(text, params);
    },
  };
}
const paidAtVibed = () => [...payments.values()].filter((p) => p.status === "completed").length;

test("two checks at once: money is never both refunded and spent", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  const slow = duringCreate(async () => {
    fail = { on: /POST \/payments$/, status: 422 };
    await books.advanceTopUp(db, id);
  });
  await books.advanceTopUp(slow, id);
  await books.advanceTopUp(db, id);
  const spent = paidAtVibed() ? 32155 : 0;
  assert.equal(await wallet(), 148000 - spent);
  assert.equal((await get(id)).topUpState, spent ? "done" : null);
});

test("a late refusal cannot undo a payment that was written down", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  // The slow call has not seen the payment. Meanwhile a second call finishes the top-up completely.
  let transactions = 0;
  const slow: Db = {
    ...db,
    transaction: async (work) => {
      // The first one asks Vibed for the payment, the second one is the refund.
      if (++transactions === 2) await books.advanceTopUp(db, id);
      return db.transaction(work);
    },
  };
  fail = { on: /POST \/payments$/, status: 422 };
  await books.advanceTopUp(slow, id);
  assert.equal((await get(id)).topUpState, "done");
  assert.equal(paidAtVibed(), 1);
  assert.equal(await wallet(), 148000 - 32155);
});

test("many checks at once, with random refusals and lost answers, always add up", async () => {
  for (let round = 0; round < 40; round++) {
    await books.resetWorkspace(db, me);
    payments.clear();
    keys.clear();
    const id = await paidInvoice();
    await start(id, 30000);
    const normal = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const wait = () => new Promise((done) => setTimeout(done, Math.random() * 4));
      await wait();
      const luck = Math.random();
      if (luck < 0.15) return json({ error: { code: "CONFLICT", message: "" } }, 409);
      if (luck < 0.25) throw new TypeError("network");
      const response = await normal(url, init);
      await wait();
      if (luck < 0.4) throw new TypeError("answer lost");
      return response;
    };
    await Promise.all([1, 2, 3, 4, 5].map(() => books.advanceTopUp(db, id)));
    globalThis.fetch = normal;
    await books.advanceTopUp(db, id);
    const spent = paidAtVibed() ? 32155 : 0;
    assert.equal(await wallet(), 148000 - spent, `round ${round}`);
    assert.equal((await get(id)).topUpState, spent ? "done" : null, `round ${round}`);
  }
});

test("many visitors at once do not lose each other's virtual cards", async () => {
  const visitors = [1, 2, 3, 4, 5, 6].map((v) => `${me}_visitor_${v}`);
  await Promise.all(
    visitors.map(async (visitor) => {
      await books.openWorkspace(db, visitor);
      const id = (await books.listInvoices(db, visitor)).find((i) => i.status === "waiting")!.id;
      await books.payInvoice(db, id);
      await books.startTopUp(db, visitor, id, 16000, 17623, DEFAULT_PRICES);
      await Promise.all([books.advanceTopUp(db, id), books.advanceTopUp(db, id)]);
      await books.advanceTopUp(db, id);
      assert.equal((await books.findInvoice(db, visitor, id))?.topUpState, "done");
    }),
  );
  assert.equal(paidAtVibed(), 6);
});

test("a reset during a top-up stops it before it is paid", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  await books.advanceTopUp(duringCreate(() => books.resetWorkspace(db, me)), id);
  assert.equal(paidAtVibed(), 0);
  assert.equal(await wallet(), 48000);
});

test("the payment date is the client's, when it is possible", async () => {
  for (const [today, expected] of [[isoDay(1), isoDay(1)], [isoDay(-1), isoDay(-1)], ["2020-01-01", isoDay()], ["x", isoDay()]]) {
    const invoice = (await books.saveInvoice(db, me, null, input, "waiting"))!;
    await books.payInvoice(db, invoice.id, today);
    assert.equal((await get(invoice.id)).paidOn, expected);
  }
});

test("a live key is refused before any request", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  process.env.VIBED_API_KEY = "vbd_live_fake";
  try {
    await books.advanceTopUp(db, id);
  } finally {
    process.env.VIBED_API_KEY = "vbd_test_fake";
  }
  assert.deepEqual(requests, []);
  assert.equal(await wallet(), 148000);
});

test("reset starts over", async () => {
  const id = await paidInvoice();
  await start(id, 30000);
  await books.advanceTopUp(db, id);
  await books.resetWorkspace(db, me);
  const workspace = await books.openWorkspace(db, me);
  assert.deepEqual([workspace.wallet, workspace.cardId], [48000, null]);
  assert.equal((await books.listInvoices(db, me)).length, 2);
});

test("only a correct webhook signature is accepted", () => {
  const body = '{"id":"1"}';
  const good = createHmac("sha256", "s").update(body).digest("hex");
  assert.equal(isVibedSignature(body, good, "s"), true);
  for (const bad of [null, "", "00", good.replace(/^./, (c) => (c === "0" ? "1" : "0")), `${good}00`])
    assert.equal(isVibedSignature(body, bad, "s"), false);
  assert.equal(isVibedSignature(`${body} `, good, "s"), false);
});

test("declined purchases say why", () => {
  const t = { id: "1", description: "WEB HOSTING", amount_usd: -12.34, status: "declined", decline_reason: "Card frozen" };
  assert.deepEqual(toActivity(t), {
    id: "1",
    label: "Web hosting",
    amount: -1234,
    declined: "Declined, the virtual card is frozen",
  });
  assert.equal(toActivity({ ...t, status: "success", decline_reason: null }).declined, null);
});

test("the client sees who sent the invoice, and a new name does not change sent ones", async () => {
  assert.equal((await books.openWorkspace(db, me)).senderName, "", "a new freelancer has no name yet");
  const first = (await books.saveInvoice(db, me, null, input, "waiting"))!;
  assert.equal((await books.openWorkspace(db, me)).senderName, "Me");
  const second = (await books.saveInvoice(db, me, null, { ...input, senderName: "Budi", senderEmail: "budi@b.example" }, "waiting"))!;
  const seen = async (id: string) => (await books.findPublicInvoice(db, id))!.invoice;
  assert.deepEqual([(await seen(first.id)).senderName, (await seen(first.id)).senderEmail], ["Me", "me@b.example"]);
  assert.deepEqual([(await seen(second.id)).senderName, (await seen(second.id)).senderEmail], ["Budi", "budi@b.example"]);
  assert.equal((await books.openWorkspace(db, me)).senderEmail, "budi@b.example", "filled in for the next invoice");
  assert.equal((await books.openWorkspace(db, "stranger")).senderName, "");
  await books.resetWorkspace(db, me);
  assert.equal((await books.openWorkspace(db, me)).senderName, "");
});

test("a draft keeps the sender, and cannot be sent without one", async () => {
  const draft = (await books.saveInvoice(db, me, null, { ...input, senderName: "" }, "draft"))!;
  assert.equal(draft.senderName, "");
  assert.equal((await books.openWorkspace(db, me)).senderName, "", "only a sent invoice is remembered");
  assert.equal(await books.saveInvoice(db, me, draft.id, { ...input, senderName: "" }, "waiting"), null);
  assert.equal((await books.saveInvoice(db, me, draft.id, input, "waiting"))!.senderName, "Me");
});

test("invoices from before there were names keep the sample freelancer", async () => {
  const sample = (await books.listInvoices(db, me)).at(-1) ?? (await books.openWorkspace(db, me), (await books.listInvoices(db, me)).at(-1)!);
  assert.equal(sample.senderName, "Rani Prasetyo");
  assert.equal(sample.senderEmail, "rani@prasetyo.example");
});
