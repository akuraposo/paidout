import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { afterEach, before, beforeEach, test } from "node:test";
import { TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda, parseTransferCheckedInstruction } from "@solana-program/token";
import {
  address,
  decompileTransactionMessage,
  getAddressDecoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
import { invoiceErrors, isoDay } from "../domain.ts";
import { DEVNET_GENESIS, USDC_MINT, isWalletAddress } from "../solana.ts";
import type { PaymentState } from "../domain.ts";
import { PayError, buildPayment, sendPayment, waitUntilBooked } from "../solana-pay.ts";
import * as books from "./books.ts";
import { openDb, type Db } from "./db.ts";
import type { TransactionJson } from "./solana.ts";

const newWallet = (): string =>
  getAddressDecoder().decode(generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }).subarray(-32));
const usdcAccount = async (owner: string): Promise<string> =>
  (await findAssociatedTokenPda({ owner: address(owner), mint: address(USDC_MINT), tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];

/** A small stand-in for a devnet server. */
type Entry = { tx: TransactionJson; references: string[]; final: boolean };
let chain: Map<string, Entry>;
let genesis = DEVNET_GENESIS;
let down: boolean;
let calls: string[];
/** Answers that replace the normal ones, for one method. */
let special: Record<string, { result?: unknown; error?: { code: number; data?: unknown } }>;
let count = 0;

/** Newest first, like the real server, and only what is older than `before`. */
function page(params: unknown[]): [number] {
  const { before } = params[1] as { before?: string };
  const newestFirst = [...chain].filter(([, e]) => e.references.includes(params[0] as string)).reverse();
  return [before ? newestFirst.findIndex(([signature]) => signature === before) + 1 : 0];
}

function answer(method: string, params: unknown[]) {
  if (method === "getGenesisHash") return genesis;
  if (method === "getSignaturesForAddress")
    return [...chain]
      .filter(([, e]) => e.references.includes(params[0] as string))
      .map(([signature, e]) => ({
        signature,
        err: e.tx.meta!.err,
        confirmationStatus: e.final ? "finalized" : "confirmed",
      }))
      .reverse()
      .slice(...page(params))
      .slice(0, (params[1] as { limit: number }).limit);
  if (method === "getTransaction") {
    const entry = chain.get(params[0] as string);
    return entry?.final ? entry.tx : null;
  }
  throw new Error(method);
}

const realFetch = globalThis.fetch;
let db: Db;
let me: string;
let payTo: string;

before(async () => {
  db = await openDb(process.env.TEST_DATABASE_URL);
});

beforeEach(async () => {
  chain = new Map();
  genesis = DEVNET_GENESIS;
  down = false;
  calls = [];
  special = {};
  console.error = () => {};
  delete process.env.SOLANA_RPC_URL;
  globalThis.fetch = async (_url, init) => {
    if (down) throw new TypeError("network");
    const { method, params } = JSON.parse(String(init?.body));
    calls.push(method);
    if (special[method]) return Response.json({ jsonrpc: "2.0", id: 1, ...special[method] });
    return Response.json({ jsonrpc: "2.0", id: 1, result: answer(method, params) });
  };
  payTo = newWallet();
  me = `solana_${process.pid}_${++count}`;
  await books.openWorkspace(db, me);
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const input = { client: "A", email: "a@b.example", purpose: "C", amount: 1000, share: 100, due: isoDay(7), senderName: "Me", senderEmail: "me@b.example" };
const wallet = async () => (await books.openWorkspace(db, me)).wallet;
/** Without the pause between two checks, so that a test does not have to wait. */
const check = (id: string, hint?: string) => books.checkPayment(db, id, hint, 0);
const get = async (id: string) => (await books.findInvoice(db, me, id))!;

async function send() {
  const { id } = (await books.saveInvoice(db, me, null, { ...input, payTo }, "waiting"))!;
  const { invoice } = (await books.findPublicInvoice(db, id))!;
  return { id, reference: invoice.reference! };
}

type Options = Partial<{ to: string; units: number; mint: string; err: unknown; final: boolean; had: number; signature: string }>;

/** Puts a transfer on the fake chain. 10 USDC is 10_000_000 units. */
async function transfer(references: string[], options: Options = {}) {
  const { to = payTo, units = 10_000_000, mint = USDC_MINT, err = null, final = true, had } = options;
  const signature = options.signature ?? `${"5".repeat(80)}${String(++count).padStart(6, "1").replaceAll("0", "z")}`;
  const account = await usdcAccount(to);
  const balance = (amount: number) => ({ accountIndex: 1, mint, owner: to, uiTokenAmount: { amount: String(amount) } });
  chain.set(signature, {
    references,
    final,
    tx: {
      blockTime: Date.UTC(2026, 11, 26, 12) / 1000,
      meta: {
        err,
        preTokenBalances: had === undefined ? [] : [balance(had)],
        postTokenBalances: [balance((had ?? 0) + units)],
      },
      transaction: {
        signatures: [signature],
        message: { accountKeys: [newWallet(), account, ...references].map((pubkey) => ({ pubkey })) },
      },
    },
  });
  return signature;
}

test("an exact final payment is booked once, with its signature and date", async () => {
  const { id, reference } = await send();
  assert.equal(await check(id), "none");
  const signature = await transfer([reference], { had: 5_000_000 });
  const states = await Promise.all([1, 2, 3, 4].map(() => check(id)));
  assert.deepEqual(states, ["paid", "paid", "paid", "paid"]);
  const invoice = await get(id);
  assert.deepEqual([invoice.status, invoice.txSignature, invoice.paidOn], ["paid", signature, "2026-12-26"]);
  assert.equal(await wallet(), 48000 + 1000);
});

test("an invoice with a wallet cannot be paid by the simulation", async () => {
  const { id } = await send();
  assert.equal(await books.payInvoice(db, id), false);
  assert.equal((await get(id)).status, "waiting");
  assert.equal(await wallet(), 48000);
});

test("a simulated invoice never asks Solana", async () => {
  const { id } = (await books.saveInvoice(db, me, null, { ...input, payTo: "" }, "waiting"))!;
  assert.equal(await check(id), "none");
  assert.deepEqual(calls, []);
  assert.equal(await books.payInvoice(db, id), true);
  assert.equal((await get(id)).txSignature, null);
});

const wrongs: [string, Options, string][] = [
  ["failed", { err: { InstructionError: [0, "x"] } }, "none"],
  ["another token", { mint: "So11111111111111111111111111111111111111112" }, "none"],
  ["another receiver", { to: newWallet() }, "none"],
  ["one unit too little", { units: 9_999_999 }, "wrong"],
  ["one unit too much", { units: 10_000_001 }, "wrong"],
  ["money leaving", { had: 20_000_000, units: -10_000_000 }, "none"],
  ["not final", { final: false }, "pending"],
];
for (const [name, options, expected] of wrongs)
  test(`not booked: ${name}`, async () => {
    const { id, reference } = await send();
    const signature = await transfer([reference], options);
    assert.equal(await check(id), expected);
    assert.equal(await check(id, signature), expected, "a hint changes nothing");
    assert.equal((await get(id)).status, "waiting");
    assert.equal(await wallet(), 48000);
  });

test("a real payment for something else does not pay this invoice", async () => {
  const { id } = await send();
  const signature = await transfer([newWallet()]);
  assert.equal(await check(id, signature), "none");
  assert.equal(await wallet(), 48000);
});

test("one transaction pays one invoice, also when it names two", async () => {
  const [first, second] = [await send(), await send()];
  const signature = await transfer([first.reference, second.reference]);
  assert.equal(await check(first.id), "paid");
  assert.equal(await check(second.id, signature), "none");
  assert.equal((await get(second.id)).status, "waiting");
  assert.equal(await wallet(), 48000 + 1000);
});

test("a wrong or failed transfer does not stand in the way of a correct one", async () => {
  const { id, reference } = await send();
  await transfer([reference], { units: 1 });
  await transfer([reference], { err: "x" });
  await transfer([reference]);
  assert.equal(await check(id), "paid");
});

test("many other transactions with the same reference cannot hide a reported payment", async () => {
  const { id, reference } = await send();
  for (let i = 0; i < 15; i++) await transfer([reference], { units: 1 });
  const signature = await transfer([reference]);
  assert.equal(await check(id, signature), "paid");
});

test("no answer or another network is not a payment, and not a no", async () => {
  const { id, reference } = await send();
  await transfer([reference]);
  down = true;
  assert.equal(await check(id), "unknown");
  down = false;
  genesis = "another network";
  process.env.SOLANA_RPC_URL = "https://mainnet.example";
  assert.equal(await check(id), "unknown");
  assert.equal((await get(id)).status, "waiting");
});

test("money that arrives after cancelling is shown, not lost", async () => {
  const { id, reference } = await send();
  assert.equal(await books.removeInvoice(db, me, id), true);
  await transfer([reference]);
  await books.checkOpenPayments(db, me);
  assert.equal((await get(id)).status, "paid");
});

test("the wallet is remembered, and later changes do not touch sent invoices", async () => {
  const { id, reference } = await send();
  assert.equal((await books.openWorkspace(db, me)).payTo, payTo);
  const other = newWallet();
  const next = (await books.saveInvoice(db, me, null, { ...input, payTo: other }, "waiting"))!;
  assert.equal((await get(id)).payTo, payTo);
  assert.notEqual((await books.findPublicInvoice(db, next.id))!.invoice.reference, reference);
  await books.resetWorkspace(db, me);
  assert.equal((await books.openWorkspace(db, me)).payTo, "");
});

test("only a wallet address can receive money", async () => {
  assert.equal(isWalletAddress(payTo), true);
  for (const bad of ["", "x", payTo.slice(0, 20), `${payTo}1111`, "0x52908400098527886E0F7030069857D2E4169EE7", await usdcAccount(payTo)])
    assert.equal(isWalletAddress(bad), false, bad);
  const errors = invoiceErrors({ ...input, payTo: await usdcAccount(payTo) }, isoDay());
  assert.deepEqual(Object.keys(errors), ["payTo"]);
  assert.equal(await books.saveInvoice(db, me, null, { ...input, payTo: "x" }, "waiting"), null);
});

test("the wallet is asked to send exactly this amount, to this freelancer, with this reference", async () => {
  const [payer, reference] = [newWallet(), newWallet()];
  const bytes = await buildPayment({ payer, payTo, reference, amount: 1234 }, { blockhash: newWallet(), lastValidBlockHeight: 5 });
  const { messageBytes, signatures } = getTransactionDecoder().decode(bytes);
  assert.deepEqual(Object.keys(signatures), [payer], "only the client signs");
  const { instructions } = decompileTransactionMessage(getCompiledTransactionMessageDecoder().decode(messageBytes));
  assert.equal(instructions.length, 2);
  const last = instructions[1] as Parameters<typeof parseTransferCheckedInstruction>[0];
  const { accounts, data } = parseTransferCheckedInstruction(last);
  assert.equal(data.amount, BigInt(12_340_000));
  assert.equal(data.decimals, 6);
  assert.deepEqual(
    [accounts.source.address, accounts.mint.address, accounts.destination.address, accounts.authority.address],
    [await usdcAccount(payer), USDC_MINT, await usdcAccount(payTo), payer],
  );
  assert.equal(last.accounts.at(-1)?.address, reference);
});

test("a database from before this feature gets the new columns and keeps its data", async (t) => {
  if (process.env.TEST_DATABASE_URL) return t.skip("only for the local engine");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { PGlite } = await import("@electric-sql/pglite");
  const folder = `${mkdtempSync(`${tmpdir()}/paidout-`)}/db`;
  const old = new PGlite(folder);
  await old.exec(`
    CREATE TABLE workspaces (id text PRIMARY KEY, wallet bigint NOT NULL, card_id text, card_last4 text NOT NULL DEFAULT '',
      card_balance bigint NOT NULL DEFAULT 0, card_frozen boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE invoices (id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      number integer NOT NULL, client text NOT NULL, email text NOT NULL, purpose text NOT NULL, amount bigint NOT NULL,
      share double precision NOT NULL, status text NOT NULL, due text NOT NULL, paid_on text, top_up_card bigint,
      top_up_issue_fee bigint, top_up_fee bigint, top_up_state text, top_up_problem text,
      top_up_attempt integer NOT NULL DEFAULT 0, payment_id text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (workspace_id, number));
    INSERT INTO workspaces (id, wallet) VALUES ('old', 700);
    INSERT INTO invoices (id, workspace_id, number, client, email, purpose, amount, share, status, due)
      VALUES ('old1', 'old', 1, 'A', 'a@b.example', 'C', 500, 0, 'waiting', '2027-01-01');`);
  await old.close();
  const upgraded = await openDb(folder);
  assert.equal((await books.openWorkspace(upgraded, "old")).payTo, "");
  assert.equal((await books.findPublicInvoice(upgraded, "old1"))!.invoice.senderName, "Rani Prasetyo");
  assert.equal(await books.payInvoice(upgraded, "old1"), true);
  assert.equal((await books.openWorkspace(upgraded, "old")).wallet, 1200);
  t.after(() => {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // Windows can still hold the files.
    }
  });
});

test("a cancelled or deleted invoice says that it is closed, so nobody pays it", async () => {
  const [cancelled, deleted] = [await send(), await send()];
  await books.removeInvoice(db, me, cancelled.id);
  assert.equal(await check(cancelled.id), "closed");
  await transfer([cancelled.reference], { final: false });
  assert.equal(await check(cancelled.id), "pending", "money that is on its way is still followed");
  await books.resetWorkspace(db, me);
  assert.equal(await check(deleted.id), "closed");
});

test("an older wrong transfer is not a verdict on the payment that was just sent", async () => {
  const { id, reference } = await send();
  const old = await transfer([reference], { units: 9_000_000 });
  assert.equal(await check(id), "wrong");
  assert.equal(await check(id, "4".repeat(87)), "none", "the new payment is not known yet");
  assert.equal(await check(id, old), "wrong");
});

test("many older transactions cannot hide a payment when the page was closed", async () => {
  const { id, reference } = await send();
  for (let i = 0; i < 25; i++) await transfer([reference], { units: 1 });
  await transfer([reference]);
  const states = [];
  for (let i = 0; i < 3; i++) states.push(await check(id));
  assert.deepEqual(states, ["pending", "pending", "paid"]);
  assert.equal(calls.filter((c) => c === "getTransaction").length, 26, "nothing is read twice");
});

test("a payment behind more than one page of transactions is found", async () => {
  const { id, reference } = await send();
  const real = await transfer([reference]);
  for (let i = 0; i < 1005; i++) chain.set(`junk${i}`, { ...chain.get(real)!, tx: { ...chain.get(real)!.tx } });
  assert.equal(await check(id), "paid");
});

test("every open invoice gets its turn, also behind many cancelled ones", async () => {
  const { id, reference } = await send();
  for (let i = 0; i < 12; i++) await books.removeInvoice(db, me, (await send()).id);
  await transfer([reference]);
  for (let i = 0; i < 4; i++) await books.checkOpenPayments(db, me);
  assert.equal((await get(id)).status, "paid");
});

test("the dashboard is told to look again while a payment is on its way", async () => {
  const { reference } = await send();
  await transfer([reference], { final: false });
  assert.deepEqual(await books.checkOpenPayments(db, me), { changed: false, again: true });
  chain.forEach((entry) => (entry.final = true));
  await db.sql("UPDATE invoices SET checked_at = now() - interval '3 seconds' WHERE workspace_id = $1", [me]);
  assert.deepEqual(await books.checkOpenPayments(db, me), { changed: true, again: false });
});

test("asking again and again does not reach Solana each time", async () => {
  const { id } = await send();
  assert.equal(await books.checkPayment(db, id), "none");
  const before = calls.length;
  const states = await Promise.all(Array.from({ length: 20 }, (_, i) => books.checkPayment(db, id, String(i % 9 || 1).repeat(87))));
  assert.deepEqual(new Set(states), new Set(["none"]));
  assert.equal(calls.length, before);
});

test("known addresses that nobody can spend from are refused", async () => {
  for (const bad of [USDC_MINT, "11111111111111111111111111111111", TOKEN_PROGRAM_ADDRESS]) assert.equal(isWalletAddress(bad), false, bad);
});

test("the server asks devnet whether the address is a wallet, once", async () => {
  const system = "11111111111111111111111111111111";
  const account = (owner: string, space = 0, executable = false) => ({ result: { value: { owner, space, executable } } });
  special.getAccountInfo = account(TOKEN_PROGRAM_ADDRESS, 165);
  assert.match((await books.payToProblem(db, me, payTo))!, /cannot receive/);
  special.getAccountInfo = account(system, 80);
  assert.match((await books.payToProblem(db, me, payTo))!, /cannot receive/);
  special.getAccountInfo = { error: { code: 429 } };
  assert.match((await books.payToProblem(db, me, payTo))!, /Try again/);
  special.getAccountInfo = account(system);
  assert.equal(await books.payToProblem(db, me, payTo), null);
  special.getAccountInfo = { result: { value: null } };
  assert.equal(await books.payToProblem(db, me, payTo), null, "a new wallet has no account yet");
  await send();
  calls = [];
  assert.equal(await books.payToProblem(db, me, payTo), null);
  assert.equal(await books.payToProblem(db, me, ""), null);
  assert.deepEqual(calls, [], "the wallet of the last invoice was checked before");
});

const latest = { result: { value: { blockhash: newWallet(), lastValidBlockHeight: 5 } } };
const pay = (now: PaymentState = "none") =>
  sendPayment(
    { payer: newWallet(), payTo, reference: newWallet(), amount: 1000 },
    async (transaction) => {
      const signed = Uint8Array.from(transaction);
      return signed.fill(7, 1, 65); // Any signature will do here.
    },
    async () => now,
  );
const funded = () => {
  special.getBalance = { result: { value: 1 } };
  special.getLatestBlockhash = latest;
  special.getTokenAccountBalance = { result: { value: { amount: "10000000" } } };
  special.sendTransaction = { result: "ok" };
};

test("a busy Solana is not a wallet without money", async () => {
  special.getBalance = { result: { value: 1 } };
  special.getLatestBlockhash = latest;
  special.getTokenAccountBalance = { error: { code: 429 } };
  await assert.rejects(pay, (e) => e instanceof PayError && /not answering/.test(e.message));
  special.getTokenAccountBalance = { error: { code: -32602 } };
  await assert.rejects(pay, (e) => e instanceof PayError && /enough devnet USDC/.test(e.message));
});

test("a signed payment is followed unless devnet really refused it", async () => {
  special.getBalance = { result: { value: 1 } };
  special.getLatestBlockhash = latest;
  special.getTokenAccountBalance = { result: { value: { amount: "10000000" } } };
  special.sendTransaction = { error: { code: -32002 } };
  await assert.rejects(pay, (e) => e instanceof PayError && /refused/.test(e.message));
  special.sendTransaction = { error: { code: 429 } };
  assert.ok((await pay()).signature);
});

const status = (value: unknown, height = 1) => {
  special.getBlockHeight = { result: height };
  special.getSignatureStatuses = { result: { value: [value] } };
  special.sendTransaction = { result: "ok" };
};
const arrived = { err: null, confirmationStatus: "finalized" };
/** The page gets these answers from the server, one after another, and the last one from then on. */
function follow(...answers: PaymentState[]) {
  const sent = { signature: "s", wire: "w", lastValidBlockHeight: 5 };
  let rounds = 0;
  const wait = async () => {
    if (++rounds > 50) throw new Error("The page waits forever.");
  };
  return waitUntilBooked(sent, async () => (answers.length > 1 ? answers.shift()! : answers[0]), wait);
}

test("the page waits for the receipt, and sends a dropped payment again", async () => {
  status(null);
  assert.equal(await follow("none", "unknown", "pending", "paid"), null);
  assert.equal(calls.filter((c) => c === "sendTransaction").length, 3);
});

test("the page only says pay again when the payment can never arrive", async () => {
  status(null, 6);
  assert.match((await follow("unknown", "pending", "none"))!, /You can try again/);
  status({ err: "x", confirmationStatus: "finalized" });
  assert.match((await follow("none"))!, /You can try again/);
  status(arrived);
  assert.equal(await follow("none", "none", "none", "paid"), null);
});

test("an invoice that is closed meanwhile never asks for another payment", async () => {
  status(arrived);
  assert.equal(await follow("closed", "closed", "paid"), null, "a cancelled invoice is still booked");
  assert.match((await follow("closed"))!, /arrived.*do not pay again/);
  status(null, 6);
  assert.match((await follow("closed"))!, /Do not pay it/);
});

test("a signed payment is not sent when the invoice changed while the wallet was open", async () => {
  funded();
  for (const now of ["paid", "pending", "closed", "unknown"] as const)
    await assert.rejects(pay(now), (e) => e instanceof PayError && /Nothing was paid/.test(e.message), now);
  assert.ok(!calls.includes("sendTransaction"));
  await pay("wrong"); // An older transfer with a wrong amount does not stand in the way.
  assert.ok(calls.includes("sendTransaction"));
});

test("a payment that expired in the wallet is not blamed on the balance", async () => {
  funded();
  special.sendTransaction = { error: { code: -32002, data: { err: "BlockhashNotFound" } } };
  await assert.rejects(pay(), (e) => e instanceof PayError && /took too long/.test(e.message));
  special.sendTransaction = { error: { code: -32002, data: { err: { InstructionError: [1, { Custom: 1 }] } } } };
  await assert.rejects(pay(), (e) => e instanceof PayError && /has devnet USDC and SOL/.test(e.message));
});

test("the second of two payments for one invoice is not told that it paid", async () => {
  const { id, reference } = await send();
  const first = await transfer([reference]);
  assert.equal(await check(id, "4".repeat(87)), "other", "found the first one while the second is on its way");
  const second = await transfer([reference]);
  assert.equal(await check(id, second), "other");
  assert.equal(await check(id, first), "paid");
  assert.equal(await check(id), "paid", "a visitor sees the receipt");
  const simulated = (await books.saveInvoice(db, me, null, { ...input, payTo: "" }, "waiting"))!;
  await books.payInvoice(db, simulated.id);
  assert.equal(await check(simulated.id, first), "paid");
});

test("the page tells the second payer what happened to the money, and never sends it again", async () => {
  status(arrived);
  assert.match((await follow("other"))!, /yours arrived too.*do not pay again/i);
  status(null, 6);
  assert.match((await follow("other"))!, /Yours did not go through/);
  calls = [];
  status(null);
  let left = 3;
  const sent = { signature: "s", wire: "w", lastValidBlockHeight: 5 };
  await waitUntilBooked(sent, async () => "other", async () => void (--left || status(arrived)));
  assert.ok(!calls.includes("sendTransaction"));
});

test("the database that is online now gets the sender columns and keeps its data", async (t) => {
  if (process.env.TEST_DATABASE_URL) return t.skip("only for the local engine");
  const { id } = await send();
  await db.sql("ALTER TABLE invoices DROP COLUMN sender_name, DROP COLUMN sender_email");
  await db.sql("ALTER TABLE workspaces DROP COLUMN sender_name, DROP COLUMN sender_email");
  const { ADD_COLUMNS } = await import("./db.ts");
  await db.sql(ADD_COLUMNS);
  await db.sql(ADD_COLUMNS);
  assert.equal((await get(id)).senderName, "Rani Prasetyo");
  assert.equal((await get(id)).payTo, payTo);
  assert.equal((await books.openWorkspace(db, me)).senderName, "");
});
