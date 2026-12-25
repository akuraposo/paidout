# PaidOut

Send an invoice, get paid in USDC, and move the share you choose onto a virtual card.

Built for the Vibed Hackathon on Solana. The virtual card runs on the **Vibed sandbox**. Clients can pay with USDC on **Solana devnet**, and the server checks the transaction. The bridge from Base and the transfer from the wallet to Vibed are **simulated**, so no real money moves.

- [`web/`](web/): the Next.js app. Its [README](web/README.md) explains how to run and deploy it, and what is real and what is simulated.
- [`design/`](design/): the design rules and the first screen drafts.
