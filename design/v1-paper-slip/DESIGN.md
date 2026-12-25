# PaidOut design system

PaidOut lets a freelancer send an invoice, get paid in USDC from Base, and move a chosen share onto a virtual card. All interface copy is in English.

## 1. Visual theme and atmosphere

The idea is the carbonless invoice pad: white top copy, canary second copy, pink third copy. In PaidOut each paper color always means the same thing.

- **White copy:** the invoice the client sees.
- **Canary copy:** money kept in the freelancer's wallet.
- **Pink copy:** money going to the virtual card.

**Signature element, the split slip.** An invoice slip is divided by one vertical perforation. The canary part and the pink part have widths equal to the real percentages. Use it once per screen, as the largest element. Everything around it stays quiet.

Light mode only. Flat paper on a cool desk. No gradients, glows, glass effects or drop shadows.

## 2. Color palette and roles

| Name | Hex | Role |
|---|---|---|
| Desk mist | `#DDE5EC` | Page background |
| Top copy | `#FFFFFF` | Invoice slips, inputs, tables |
| Canary copy | `#FFE07A` | Kept in wallet, nothing else |
| Pink copy | `#F8B4C0` | To virtual card, nothing else |
| Carbon blue | `#1B2A6B` | Text, primary buttons, 1px rules |
| Faded carbon | `#4C5785` | Secondary text |
| Rule | `#B7C3D3` | Table lines, input borders |
| Paid green | `#17663F` | Paid status, always with the word "Paid" |
| Error red | `#A8201A` | Errors, always with a text explanation |

Text on canary and pink is always carbon blue. Never use canary or pink for buttons, tags or decoration.

## 3. Typography

One family: **Schibsted Grotesk** (Google Fonts). Use `font-variant-numeric: tabular-nums` for every amount.

| Use | Size / line | Weight |
|---|---|---|
| Main amount | 56 / 60 desktop, 44 / 48 mobile | 500 |
| Page title | 28 / 34 | 600 |
| Section title | 18 / 24 | 600 |
| Body, inputs, buttons | 16 / 24 | 400, buttons 600 |
| Table and helper text | 14 / 20 | 400 |

Sentence case everywhere. No all-caps labels, no small label above headings, no monospace.

## 4. Components

- **Invoice slip:** white, 2px radius, 1px carbon blue border, 24px padding.
- **Perforation:** a vertical line of 4px desk mist dots, 10px apart. Only on the split slip.
- **Primary button:** carbon blue fill, white text, 6px radius, 48px high. One per screen.
- **Secondary button:** no fill, 1px carbon blue border, 6px radius, 48px high.
- **Input:** white, 1px rule border, 6px radius, 48px high, label above in 14px.
- **Virtual card:** pink copy fill, 14px radius, ratio 1.586 to 1, carbon blue text. Show the words "Virtual card" and the last four digits. No bank or network logos.
- **Status:** plain text with a small icon. No colored pills.
- **Focus:** 3px carbon blue outline with a 2px gap.

## 5. Layout

- 8px base unit. Content is left aligned.
- Desktop: max width 1120px, 32px side padding, simple top bar with the PaidOut wordmark in plain text.
- Mobile: 390px wide, 20px side padding, primary button full width at the bottom.
- Touch targets are at least 44px.
- Use rules and spacing to group content. Do not wrap every group in a card.

## 6. Stitch generation notes

- Always write "virtual card", never "debit card", "credit card" or just "card" on first mention.
- Use the exact amounts in the prompts. They add up.
- Do not add charts, testimonials, stock photos, crypto coin art, extra navigation or marketing claims.
- Do not state transfer times or fees that are not in the prompt.
- People and companies in the prompts are fictional sample data. The bridge fee is a sample until a live quote is available.
