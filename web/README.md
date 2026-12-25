# PaidOut

Send an invoice, get paid in USDC, and move the share you choose onto a virtual card.

## What is real

| Part | State |
|---|---|
| Virtual card: create, top up, balance, activity, freeze, details, purchases | Real calls to the **Vibed sandbox** |
| Invoices, pay links, balances | Stored on the server in Postgres |
| Client payment, when the invoice has a Solana wallet | Real USDC transfer on **Solana devnet**, checked by the server |
| Client payment without a wallet, bridge from Base | **Simulated**, and the page says so |
| "In your wallet" on the dashboard | The app's own books. It is not read from the Solana wallet |
| Transfer from the wallet to Vibed | **Simulated** with the sandbox "pay" endpoint. Devnet USDC stays in the freelancer's wallet |
| Sender's name and email | Typed by the freelancer and not checked. The pay page says so |
| People and companies in the sample data | Fictional |

No real money moves: devnet USDC has no value. The app refuses any key that does not start with `vbd_test_`.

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
2. **Open as client**, then **Simulate payment**. For a real devnet payment, see below.
3. **Go to the freelancer's side**, then approve the top-up. The first one creates a virtual card.
4. On the dashboard, use **Simulate a purchase**, then **Freeze** and try again. **Reset demo** starts over.

## Pay with devnet USDC

You need two wallets in the browser, or two accounts in one wallet, set to Solana devnet.

1. Fund the client's wallet: USDC from https://faucet.circle.com (20 USDC every 2 hours) and SOL from https://faucet.solana.com.
2. Create an invoice of about 10 USDC and fill in the freelancer's address under **Your Solana wallet**.
3. Open the pay link and pay with the client's wallet. The page becomes a receipt with a link to Solana Explorer.

Before an invoice is sent, the server also asks devnet whether the address can receive money: a token, a program or a
token account is refused.

The server looks at Solana itself and never trusts the browser. It books a payment only when the transaction:

- is on devnet, final and successful;
- adds exactly the invoice amount of Circle's devnet USDC to the freelancer's account;
- has the random reference of this one invoice;
- did not pay another invoice before.

A payment is also found when the client closes the page too early: the pay link looks again when it is opened, and the dashboard keeps looking while it is open.
Checks of one invoice share an answer for 2 seconds, and each search goes on where the last one stopped.

Only one payment counts for an invoice. The page looks again after the wallet signed and before it sends. If two payments
still cross, the second payer is told to ask for the money back. The app does not return it.

The public devnet server refuses to answer when it is asked too often. Set `SOLANA_RPC_URL` to your own devnet address
for more room. The browser always uses the public one.

## Pages

| Path | Screen |
|---|---|
| `/` | Dashboard |
| `/invoices/new` | New invoice |
| `/pay/[id]` | Client payment page, public |
| `/invoices/[id]/approve` | Approve top-up |
| `/api/payments/check` | Looks for payments on Solana, used by the dashboard |
| `/api/webhooks/vibed` | Vibed webhook, needs `VIBED_WEBHOOK_SECRET` |

## Code

- `src/lib/domain.ts`: money rules and input checks. Amounts are whole cents.
- `src/lib/server/books.ts`: invoices, balances and the top-up steps.
- `src/lib/server/solana.ts`: finds and checks the client's payment on Solana.
- `src/lib/solana-pay.ts`: builds and sends that payment in the browser.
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
