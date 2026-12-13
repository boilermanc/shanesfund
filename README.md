# Shane’s Retirement Fund

A mobile-first app for tracking lottery pools with friends, family and coworkers. The app is free for captains and members. There are no plan-based limits on pools, members, tickets, scanning or insights. Groups purchase tickets, settle contributions and handle winnings separately. Historical subscription columns are retained for compatibility.

## Run locally

Use Node.js 22.18 or later and npm. Install dependencies with `npm ci`. Supply the public frontend configuration from `.env.example` in your local environment. Never use service credentials in the browser.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite on port 3000 |
| `npm test` | Run offline account, invitation, draw, ticket and notification tests |
| `npm run typecheck` | Check the frontend and its shared rules with TypeScript |
| `npm run build` | Build the production frontend |
| `npm run preview` | Serve the local build |
| `deno check --no-config --no-lock supabase/functions/check-wins/index.ts supabase/functions/fetch-lottery-results/index.ts supabase/functions/update-jackpots/index.ts supabase/functions/scan-ticket/index.ts` | Check the four changed Edge Functions against Deno runtime types |

The frontend uses React, TypeScript, Zustand, Framer Motion, Lucide, Tailwind via CDN and Vite. Supabase provides Auth, Postgres, storage and Edge Functions. The public site and in-app mascot use `public/shane-tickets.webp` and the six poses in `public/shane-expressions.webp`.

## Pools, draws and contributions

The invite link and QR encode a same-site `/#join=CODE` preview. Signing in and confirming membership are separate actions. Recording a contribution sends no money. The pool ledger lets the captain review past and current claims and send in-app reminders to unpaid members for the current draw. Reminders respect notification settings and are limited to one per member, pool and draw. Only confirmed contributions count toward user totals.

### Missed payments

Open **Contribution ledger**, choose the exact drawing and select **Record missed payment**. Only the active pool's captain can do this. Select a member and verify that the full amount was received for that drawing strictly before cutoff. Enter the receipt date and time in Eastern time, the method and a brief explanation of what was checked. Leave out bank details and transaction IDs. The app relies on the captain's attestation. It has no access to bank records.

The roster uses membership at cutoff, including members who left afterwards. A member who already has a pending or confirmed payment cannot be added again. Review an existing pending payment directly. The server uses the first recorded contribution rate for the drawing, falling back to the pool rate if no snapshot exists. If the amount changes while the form is open, the captain must verify it again.

The server saves the actual receipt time separately from the time of entry. A private entry in `missed_payment_audit` preserves who recorded it, the member, pool, date, amount, receipt time, method, verification note and outcome. Every current member, including the captain, receives one in-app notice. Former members receive one only for their own correction or an existing allocation in the drawing. Notices exclude the method and note. A failed notice insert rolls back the whole correction.

Before settlement, a verified correction counts as a confirmed payment. Any remaining eligible pending claims still hold the split. After a decision the receipt is recorded as `review_required`. That marker records how the payment entered the ledger. The latest review determines the outcome.

### Correcting a finalized split

Open **View split review** in the payment notification, or open the dated contribution ledger. Compare original and proposed shares and verify the payment with the group. Only original paid recipients for the drawing can vote. The captain and anyone added by a post-settlement correction are excluded. Leaving the pool after the draw does not remove an original recipient's vote. Their notification opens only the review for that drawing.

| Independent original recipients | Decision |
| --- | --- |
| Two or more | Two different recipients must approve the same proposal. |
| One | That recipient must approve. |
| None | The existing split stays in place for manual review. |

A dispute freezes the split. Legacy wins, draws with no eligible payers, unverified amounts and mismatched records also require manual review. The pool must resolve these cases separately. No captain override or automatic manual-case payout is available. An authorized operator can compare the private audit, supporting evidence, votes and original amounts before any separately authorized reconciliation.

Another correction during voting creates a combined proposal and starts a fresh vote. The deciding vote updates each winning ticket in whole cents and saves the original amounts, proposal and votes. Members receive the updated breakdown. Pool prize totals and the original win email stay unchanged.

The captain can record off-app payments after approval. Use **Original shares paid** only after verifying the original distribution, or **Nothing paid yet** if applicable. For partial payouts use **Edit amount** and enter the net received by each person after returns. Unknown payouts stay unknown. **Mark settled** fills in the adjusted amount and **Save amount** records it. This never sends money.

The browser and server use the same number and prize rules in `supabase/functions/_shared/gameRules.ts`. The draw calendar uses Eastern time. A ticket's `jurisdiction` is `fixed` for the standard table, `CA` for California or null when unknown. California, unknown jurisdictions, jackpots and unverifiable multipliers stay pending. Record the printed multiplier per Mega Millions play. A Powerball multiplier of 1 indicates Power Play was purchased. The multiplier for prize calculation comes from the official draw. See [Mega Millions](https://www.megamillions.com/How-to-Play.aspx) and [Powerball](https://www.powerball.com/) for the game rules.

## Win checks and captain emails

- The result and win jobs report `off_schedule_dates` for historical plays on dates with no drawing for that game. Those plays stay unchecked. Verify the printed ticket before correcting a date.
- Dashboard and Board previews never settle a ticket. The server fetches recent results and missing draw dates, then checks outstanding plays by game and date. Admin Quick Actions invoke authenticated jobs. The winner check can send messages. An authorized request can target a game and date.
- A winning ticket adds to the pool total once. Personal shares require membership at cutoff and one full, captain-confirmed payment for that exact pool and draw. This includes the captain. Payment happens outside the app. Members submit claims before cutoff and captains may confirm them later. Only the documented missed-payment process above allows a later entry for money already received before cutoff.
- A valid pending payment holds every winning ticket for that pool and date (`awaiting_confirmation`). The captain gets a link to the dated ledger. The last confirmation or rejection automatically resolves the split in the same transaction. Rejected, late, incomplete and unrelated payments earn nothing. If nobody qualifies, the win stays on record with `no_eligible_payments` and no shares.
- Each distinct eligible payer gets one share per ticket. Divide in whole cents, distributing any remainder deterministically. Personal totals and win notices use those stored shares. Queue the captain's email after allocation, even when the captain is only the pool contact. The app does not disburse prize money.
- Older winnings remain unchanged (`legacy`). Never infer personal shares from membership or a pool average. Older claims lack a server snapshot, so check the original creation time, the pool amount and evidence of confirmed on-time payment. Membership history captures departures going forward.
- Future jackpot estimates belong only in `jackpot_estimates`. A changed result after processing sets `lottery_draws.needs_review` and stores the proposed correction. Compare the original tickets, official result, existing allocations and delivery logs before authorizing reconciliation. Never blindly reset checked tickets or resend notices.
- The server reserves one captain message per pool and draw. Only an eligible current captain with an active membership, enabled alerts and a verified Auth address can receive it. Members receive in-app alerts according to their preferences. **Profile → Notification Settings** separately controls optional support invitations, which default off and are suppressed for pending prizes.
- Check the job's `processing_errors` and `captain_emails` and inspect `captain_win_outbox` for queued, sending or review rows. Missing provider configuration leaves jobs queued. Each claimed delivery may make three short attempts under one idempotency key. The next job can reclaim a failed or abandoned delivery after ten minutes. At six claims or 23 hours from the first attempt, further delivery requires review. Reconcile uncertain outcomes with the provider before any manual retry. A sent log means provider acceptance.

## Release prerequisites

Keep the old jobs paused during a coordinated, authorized rollout. Back up the affected rows and record the existing schedules. Check for duplicate winning tickets, a unique key on `lottery_draws(game_type,draw_date)`, the existing admin function, valid cron authentication and a verified Resend sender. The draw migration adds a missing unique ticket index and stops on duplicates. The contribution migration replaces the original all-status key with a unique index on pending and confirmed claims so rejected attempts remain in the ledger. Apply the following migrations in order through the bound project.

1. `20261213184058_captain_win_email.sql` adds the editable captain template and delivery reservation.
2. `20261213184104_draw_processing.sql` adds estimates, draw holds, payment snapshots, a private missed-payment audit, paid-only allocations, departure history, settlement and the email queue. When supported, it extends only original default pg_cron schedules with retries. Custom schedules remain unchanged.
3. `20261213184108_contribution_permissions.sql` enforces the submission cutoff, protects payment details, allows verified captain corrections with pool-wide notices and resolves held winnings after a captain decision. Apply together with step 2 before enabling settlement.
4. `20261213184113_contribution_reminders.sql` enables authenticated in-app reminders.
5. `20261213184117_split_reviews.sql` adds versioned corrections, independent votes, audit history and external payout tracking. Apply all five migrations before enabling corrections or draw jobs.

Release the four checked functions and frontend together. Verify the active jobs, fetch results, validate an isolated draw and test retry behavior using test recipients before enabling real sends. Reconcile any old checked tickets and queued backlog before enabling the template. To pause sends, deactivate `captain_win`. To stop processing, pause the jobs. Preserve historical shares, holds, outbox keys and logs while resolving issues. Rolling back the frontend alone cannot reverse a delivery or settlement.

Run `node --experimental-strip-types tests/paid-splits.mjs` and `node --experimental-strip-types tests/join-reminders.mjs` with PGlite available, or pass the absolute path to its CommonJS entry point as the first argument to each script. These standalone tests use in-memory PostgreSQL and require no project database.

## Optional support

The public `/donate` page explains optional one-time tips for the app operator. Visitors confirm the terms before following a hosted payment link and choose their amount there. The app never collects payment details or grants paid entitlements.

Leave both settings unset until the operator, terms, contact details and processor eligibility have been verified for this lottery-pool tracking use. Review the existing policy notice provisions before publishing. Use an approved provider’s sandbox to confirm the one-time amount, receipt and refund flow first.

1. Set `VITE_SUPPORT_CHECKOUT_URL` to the approved public HTTPS hosted checkout link when building the frontend. It must accept customer-selected one-time tips. Never put secrets, pool identifiers or personal information in this link.
2. Verify the public support page, then set `SUPPORT_PAGE_URL` on `check-wins` to that site’s full HTTPS URL ending in `/donate` without a query or fragment. This is the only support destination in captain emails. Do not use a direct checkout link here.
3. To pause requests, unset the server-side support page URL. To close checkout, also disable the hosted link at the provider and rebuild without the frontend setting. Win alerts continue. To pause all captain email, deactivate the `captain_win` template.

## Project layout

- `App.tsx`, `components/`, `components/landing/` and `components/admin/` contain the application, public pages and admin tools.
- `hooks/`, `store/`, `services/`, `types/`, `lib/` and `utils/` contain state, data access, domain types and utilities.
- `supabase/functions/` and `supabase/migrations/` contain server logic and schema history.

Follow the global working agreements for branches, review, Supabase Switchboard routing and release authorization. The frontend targets Vercel with client-side routing configured in `vercel.json`.
