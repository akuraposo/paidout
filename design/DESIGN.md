# PaidOut design system (v2)

PaidOut lets a freelancer send an invoice, get paid in USDC on Solana devnet, and move a chosen share onto a virtual card. All interface copy is in English.

Visual reference: `references/1-selected-digital-banking.jpg` ("Digital Banking Dashboard UI" by Outcrowd, https://dribbble.com/shots/27975435-Digital-Banking-Dashboard-UI). Borrow its mood, spacing and shapes only. Do not copy its brand, logo, copy, people or exact layout. The previous version is in `v1-paper-slip/`.

## 1. Visual theme and atmosphere

A calm, light banking workspace: white rounded panels on a very light cool gray page, large light-weight headings, black pill buttons, and two strong colors that always carry meaning.

- **Blue** always means money that stays in the wallet.
- **Orange** always means money for the virtual card.
- **Diagonal hatching** always means fees or an empty remainder.

**Signature element, the split bar.** One thick horizontal bar divided into a blue segment and an orange segment, with widths equal to the real percentages. Use it once per screen, as the strongest element. Everything around it is black, white and gray.

Light mode only. Flat panels. No gradients, glows, glass effects or drop shadows.

## 2. Color palette and roles

| Name | Hex | Role |
|---|---|---|
| Canvas | `#F4F5F7` | Page background |
| Panel | `#FFFFFF` | Panels, inputs |
| Quiet band | `#F7F7F8` | Table header rows, summary rows |
| Track | `#E9EAEC` | Slider track, hatching lines |
| Hairline | `#E3E5E9` | 1px borders and dividers |
| Ink | `#0E0F12` | Main text, primary button fill |
| Muted ink | `#5F6368` | Secondary text and helper text |
| Wallet blue | `#1768F2` | Wallet segment, focus ring, nothing else |
| Card orange | `#FF832D` | Virtual card segment and the virtual card itself, nothing else |
| Paid green | `#0B7A43` on `#E7F6EE` | Paid status, always with the word "Paid" |
| Error red | `#C5301A` | Errors, always with a text explanation |

Text on wallet blue is white. Text on card orange is ink, never white.

## 3. Typography

One family: **Outfit** (Google Fonts). Weights 400 and 500 only. Large text stays at 400; hierarchy comes from size, not from bold.

| Use | Size / line | Weight |
|---|---|---|
| Page title | 44 / 52 desktop, 32 / 40 mobile | 400 |
| Main amount | 40 / 48 desktop, 32 / 40 mobile | 400 |
| Panel title | 22 / 28 | 400 |
| Body, inputs, buttons | 16 / 24 | 400, buttons 500 |
| Table and helper text | 14 / 20 | 400 |

Use `font-variant-numeric: tabular-nums` only in table columns, never on large amounts. Sentence case everywhere. No all-caps labels, no small label above headings, no monospace.

## 4. Components

- **Panel:** white, 24px radius, 28px padding on desktop and 20px on mobile, no border, no shadow.
- **Split bar:** 72px high on desktop, 56px on mobile, 14px radius, a 4px gap between segments. The percentage sits inside a segment only when that segment is at least 15 percent wide. **Amounts and labels never sit inside the bar.** They sit below it in two blocks: wallet on the left, virtual card on the right. Both are left aligned, so they line up when they stack on a small screen. Each block has a 10px color square, the label, then the main amount. Text must never be clipped at any percentage from 0 to 100. Percentages always mean a share of the invoice, so they match the slider. Write "<1%" or ">99%" instead of a rounded 0% or 100%. Fees are written in dollars, and only the part taken from this invoice is drawn.
- **Motion:** when a payment is about to be split, the orange segment slides in once (700ms) when the page opens, and not again after the amount is changed. Nothing else moves, and it stays still when the user prefers reduced motion.
- **Hatched segment:** 45 degree lines in track gray on white, only for fees or an empty remainder.
- **Slider:** 6px track in track gray, orange fill on the part for the virtual card, 28px white thumb with a 2px ink border. Below it, a small field to type the exact dollar amount.
- **Primary button:** ink fill, white text, full pill radius, 52px high. One per screen.
- **Secondary button:** white fill, 1px hairline border, ink text, full pill radius, 52px high.
- **Input:** white, 1px hairline border, 14px radius, 64px high, a 13px muted label inside at the top and the value below it at 16px. Focus: 2px wallet blue border.
- **Virtual card:** card orange fill, 20px radius, ratio 1.586 to 1, ink text. Show the words "Virtual card", the balance and the last four digits. Full details open in rows below it. Without a virtual card, show a short text panel instead. No bank or network logos.
- **Status:** small pill with a word. Paid is green on pale green. Waiting and cancelled are ink on `#F1F2F4`.
- **Confirmation dialog:** white panel with no shadow over a 40% ink backdrop. Only for actions that cannot be undone. The button that keeps things as they are comes first.
- **Focus on buttons and links:** 3px wallet blue outline with a 2px gap.

## 5. Layout

- 4px base unit, 16px gap between panels. Content is left aligned.
- Desktop: max width 1200px, 32px side padding, plain top bar with the PaidOut wordmark in text.
- Mobile: 390px wide, 16px side padding, primary button full width.
- Touch targets are at least 44px.
- At most one colored card per screen. At most three panels per screen, plus one panel at the top of the dashboard when a payment needs a decision. While it shows, its button is the primary one.

## 6. Stitch generation notes

- Always write "virtual card", never "debit card", "credit card" or just "card" on first mention.
- Use the exact amounts in the prompts. They add up.
- Do not add charts, avatars, testimonials, stock photos, crypto coin art, extra navigation or marketing claims.
- Do not state transfer times or fees that are not in the prompt.
- The virtual card panel shows live Vibed sandbox data: balance, last four digits, activity. A declined purchase keeps its row, with the amount struck through and the reason below it. "Simulate a purchase" is a text button under the activity.
- People and companies in the prompts are fictional sample data. A payment without a Solana wallet is simulated and says so. Its bridge fee is a sample until a live quote is available.
