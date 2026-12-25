# PaidOut

Send an invoice, get paid in USDC, and move the share you choose onto a virtual card.

## What is real

| Part | State |
|---|---|
| Virtual card: create, top up, balance, activity, freeze, details, purchases | Real calls to the **Vibed sandbox** |
| Invoices, pay links, balances | Stored on the server in Postgres |
| Client payment, bridge from Base, Solana wallet balance | **Simulated** |
| Transfer from the wallet to Vibed | **Simulated** with the sandbox "pay" endpoint |
| People and companies | Fictional |

No real money moves. The app refuses any key that does not start with `vbd_test_`.

## Run

1. Copy `.env.example` in the project root to `.env` and add a Vibed sandbox key. In production, set the same variables on the host.
2. In this folder:

```
npm install
npm run dev
```

Open http://localhost:3000. The first visit creates a private workspace with sample data.

## Demo flow

1. **New invoice**, **Use sample details**, **Create invoice link**.
2. **Open as client**, then **Connect wallet to pay** (simulated).
3. **Go to the freelancer's side**, then approve the top-up. The first one creates a virtual card.
4. On the dashboard, use **Simulate a purchase**, then **Freeze** and try again. **Reset demo** starts over.

## Pages

| Path | Screen |
|---|---|
| `/` | Dashboard |
| `/invoices/new` | New invoice |
| `/pay/[id]` | Client payment page, public |
| `/invoices/[id]/approve` | Approve top-up |
| `/api/webhooks/vibed` | Vibed webhook, needs `VIBED_WEBHOOK_SECRET` |

## Code

- `src/lib/domain.ts`: money rules and input checks. Amounts are whole cents.
- `src/lib/server/books.ts`: invoices, balances and the top-up steps.
- `src/lib/server/vibed.ts`: Vibed API client.
- `src/lib/server/db.ts`: database. Uses the Postgres at `DATABASE_URL`, or PGlite, a local Postgres in `.data/`, when that is empty.
- `src/lib/server/views.ts` and `src/app/actions.ts`: what pages can read and do.
- `src/proxy.ts`: gives each browser its own workspace cookie.
- `src/app/globals.css`: design tokens from `design/DESIGN.md`.

## Deploy

The app needs a Next.js host and a hosted Postgres. These steps use Vercel and Neon.

1. Neon: create a project and copy the **pooled** connection string. The app creates its tables by itself.
2. Vercel: import the GitHub repository and set **Root Directory** to `web`.
3. Add `VIBED_API_KEY` and `DATABASE_URL` for Production, then deploy. Choose a function region near the database.
4. Vibed dashboard: save the webhook URL `https://<your domain>/api/webhooks/vibed`, add the secret it shows as `VIBED_WEBHOOK_SECRET`, and deploy again.
5. Open a pay link on another device, then send a test event from Vibed.

Use a separate database for preview deployments, or do not give them `DATABASE_URL`.

Use a separate Vibed account for the online app. The sandbox forgets a change when two arrive together. The app
sends them one at a time, but it cannot do that for a second app, such as your own computer, on the same account.

## Before real use

- There is no sign-in. Whoever has the browser cookie owns the workspace, and clearing cookies loses access.
- Without the webhook, an interrupted top-up is finished the next time its page or the dashboard opens.

Checks: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.

To run the server tests on a hosted Postgres, set `TEST_DATABASE_URL` to an empty database.
