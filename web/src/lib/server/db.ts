import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { Pool, type PoolClient } from "pg";

/** The small part of Postgres this app needs. Works the same on both engines below. */
export type Sql = <Row>(text: string, params?: unknown[]) => Promise<Row[]>;
export type Db = { sql: Sql; transaction: <T>(work: (sql: Sql) => Promise<T>) => Promise<T> };

/** Added later, so a database that already has the tables gets them too. pay_to is the freelancer's wallet. */
export const ADD_COLUMNS = `
  DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'invoices' AND column_name = 'sender_email') THEN
      -- On a workspace: what the last invoice used, to fill in the next one.
      ALTER TABLE workspaces
        ADD COLUMN IF NOT EXISTS pay_to text,
        ADD COLUMN IF NOT EXISTS sender_name text,
        ADD COLUMN IF NOT EXISTS sender_email text;
      ALTER TABLE invoices
        ADD COLUMN IF NOT EXISTS pay_to text,
        ADD COLUMN IF NOT EXISTS reference text UNIQUE,
        ADD COLUMN IF NOT EXISTS tx_signature text UNIQUE,
        -- The search for a payment: when it last ran, what it said, and which transactions it need not read again.
        ADD COLUMN IF NOT EXISTS checked_at timestamptz,
        ADD COLUMN IF NOT EXISTS checked text[] NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS wrong_amount boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS last_state text,
        ADD COLUMN IF NOT EXISTS sender_name text,
        ADD COLUMN IF NOT EXISTS sender_email text;
    END IF;
  END $$;
`;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS workspaces (
    id text PRIMARY KEY,
    wallet bigint NOT NULL,
    card_id text,
    card_last4 text NOT NULL DEFAULT '',
    card_balance bigint NOT NULL DEFAULT 0,
    card_frozen boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS invoices (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    number integer NOT NULL,
    client text NOT NULL,
    email text NOT NULL,
    purpose text NOT NULL,
    amount bigint NOT NULL CHECK (amount >= 0),
    share double precision NOT NULL,
    status text NOT NULL CHECK (status IN ('draft', 'waiting', 'paid', 'cancelled')),
    due text NOT NULL,
    paid_on text,
    top_up_card bigint,
    top_up_issue_fee bigint,
    top_up_fee bigint,
    top_up_state text CHECK (top_up_state IN ('processing', 'done')),
    top_up_problem text,
    top_up_attempt integer NOT NULL DEFAULT 0,
    payment_id text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, number)
  );
  ${ADD_COLUMNS}
`;

/** Hosted Postgres, for deployment. */
async function openHosted(url: string): Promise<Db> {
  const pool = new Pool({
    connectionString: url,
    // Serverless hosts run many copies of the app, so each one keeps few connections and lets go early.
    max: 3,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });
  // The host may close a resting connection. Without a listener that would stop the whole process.
  pool.on("error", (error) => console.error(`Database connection closed: ${error.message}`));

  const via =
    (runner: Pool | PoolClient): Sql =>
    async <Row>(text: string, params?: unknown[]) =>
      (await runner.query(text, params)).rows as Row[];

  async function transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    let broken = false;
    // Without a listener, a connection that is lost right now would stop the whole process.
    const onLost = () => (broken = true);
    client.on("error", onLost);
    try {
      await client.query("BEGIN");
      const result = await work(via(client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => (broken = true));
      throw error;
    } finally {
      client.off("error", onLost);
      client.release(broken);
    }
  }

  await transaction(async (sql) => {
    // Two copies starting together must not create the tables at the same moment.
    await sql("SELECT pg_advisory_xact_lock(20261225)");
    await sql(SCHEMA);
  });
  return { sql: via(pool), transaction };
}

/** Stops a second process from opening the same folder, because that damages the data. */
function lockFolder(folder: string) {
  const file = `${folder}.lock`;
  const owner = existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
  if (owner && owner !== process.pid && isRunning(owner))
    throw new Error(`Process ${owner} already uses ${folder}. Stop it first, or delete ${file} if it is not this app.`);
  writeFileSync(file, String(process.pid));
}

function isRunning(pid: number) {
  try {
    process.kill(pid, 0); // Signal 0 only asks if the process exists.
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Postgres inside this process, for development and tests. Without a folder the data is only in memory. */
async function openLocal(folder?: string): Promise<Db> {
  if (folder) {
    mkdirSync(folder, { recursive: true });
    lockFolder(folder);
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const engine = new PGlite(folder);
  await engine.exec(SCHEMA);
  const via =
    (runner: PGlite | Transaction): Sql =>
    async <Row>(text: string, params?: unknown[]) =>
      (await runner.query<Row>(text, params)).rows;
  return {
    sql: via(engine),
    transaction: (work) => engine.transaction((tx) => work(via(tx))),
  };
}

/** Takes a postgres:// address or a local folder. */
export function openDb(target?: string): Promise<Db> {
  return target && /^postgres(ql)?:\/\//.test(target) ? openHosted(target) : openLocal(target);
}

// Development reloads modules. Two engines on one folder would damage the data, so keep one per process.
const shared = globalThis as typeof globalThis & { paidoutDb?: Promise<Db> };

export async function getDb() {
  const { DATABASE_URL, DATA_DIR, VERCEL } = process.env;
  // Files there do not last, so invoices would disappear without a warning.
  if (!DATABASE_URL && VERCEL) throw new Error("Set DATABASE_URL to a hosted Postgres database.");
  shared.paidoutDb ??= openDb(DATABASE_URL || DATA_DIR || ".data/paidout").catch((error) => {
    shared.paidoutDb = undefined;
    throw error;
  });
  return shared.paidoutDb;
}
