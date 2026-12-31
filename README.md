# Rekindle

Automated billback for Campfire: unbilled expenses → allocation → invoicing.

**Setting Rekindle up for a customer?** Start with the [Implementation Guide](docs/IMPLEMENTATION.md). What's planned next is in the [Roadmap](docs/ROADMAP.md).

1. **Stamp:** fill each Pending bill line's Billing Type and Billback Customer from its Deals tag.
2. **Allocate:** bill Deal and Fund lines directly; split Allocation lines across owners by effective-dated percentages.
3. **Approve:** review what each fund or customer owes before anything is created.
4. **Invoice:** create one invoice per billback customer in Campfire and mark the lines Billed.

## Status

| Piece | State |
|---|---|
| Dry-run engine (stamp + allocate, nothing written) | ✅ working, tested on ABC_261106 |
| Web service for Render: webhooks, dry-run page, backfill | ✅ built; deploy next |
| Write stamps back to Campfire | ✅ built, **off** until `REKINDLE_WRITE=true` |
| Screens: Dashboard, Billback Queue, Deals, Allocations, Reclass, Approvals, Invoices | ✅ prototype, read-only; demo mode until an API key is set |
| Per-deal approvers, Google sign-in, approvals saved in Postgres | ✅ built; needs Google client + database on Render |
| Live deal list from Campfire; deal setup (billing type, customer, owners/%) edited on the Deals screen | ✅ built; saved in Postgres |
| Invoice PDF (draft, with supporting detail) | ✅ built; download from the Invoices screen |
| Invoice creation in Campfire: create, attach PDF, mark lines Billed | ✅ built; needs REKINDLE_INVOICE_PRODUCT_ID |

## The screens

Sign in at the service's address with `REKINDLE_ADMIN_TOKEN`. Without `CAMPFIRE_API_KEY` (or with `REKINDLE_DEMO=true`) the screens show the ABC_261106 test bill from the repo, marked **Demo data**; with a key they read bills live from Campfire.

| Screen | Shows | Works today |
|---|---|---|
| Dashboard | Unbilled amounts and their age (from open lines), invoiced, collected and outstanding (from Campfire invoices with a Deals tag); by deal and by customer, drilling into one deal's lines and invoices; CSV export | Yes; reads invoices (Accounting: Invoices = Read) |
| Billback Queue | Pending 13190 lines, billing type, billback customer, exceptions | Yes; **Stamp now** when writing is on |
| Deals | Each deal's billing type, customer, owners ($ amount or %) or saved allocation | Admins edit |
| Allocations | Saved splits (owners by $ or %) reused by several Allocation deals | Admins edit |
| Approvals | What each customer owes, share of the run, checks | Review only (recording approvals needs the database) |
| Invoices | Draft invoice per customer with source lines | Preview only |

## How it decides

- Only lines on account **13190 – Unbilled Receivable** with Billback Status **Pending** are touched.
- **Card charges** (Ramp, Brex and other feeds post them as journal entries) on 13190 are read like bill lines; one with no Billback Status counts as Pending. Refunds net off. Other journal entries are read only when a line on 13190 is tagged Pending. Rekindle's own time and reclass entries, and the entries behind bills and invoices, are never picked up. Tags are written to the one journal line; amounts and other lines are never sent back.
- **Billing Type:** the line's value always wins. Rekindle only fills a blank, from the deal's row in `config/rekindle.json`.
- **Deal / Fund:** billed 100% to the deal's billback customer; Rekindle adds the Billback Customer tag if it's missing.
- **Allocation:** split across the owners whose start/end dates cover the bill date. Amounts are worked in cents; leftover cents go to the largest share, so the split always adds back to the line.
- **Expense:** not billed back. Marked **To be expensed**, then the **Reclass** screen posts one journal entry per batch (Dr the Recharge Category's expense account, set on Settings → Reclass accounts / Cr the unbilled account, each line keeping its deal, department and tags) and marks the lines **Expensed**. Needs the app's Accounting → Journal Entries: Write.
- **Exceptions** (no Deals tag, tag not set up, owners not 100%) are reported and left alone.
- Every pending cent must land in billed, expense or exceptions, or the run fails.

## Setup

`config/rekindle.json` holds the tag groups, the deal → billing type → customer mapping (Tag Setup), and the allocation percentages (Allocations). IDs are Campfire IDs.

## Run it

Requires Node 20+. No packages to install.

```bash
npm test                    # engine tests
npm run dry-run:fixture     # offline, against test/fixtures/ABC_261106.json

export CAMPFIRE_API_KEY=... # from Campfire Settings → API Keys; never commit it
npm run dry-run             # live: all bills, paid or not
npm run dry-run -- --bill ABC_261106
```

The API key is only ever read from the `CAMPFIRE_API_KEY` environment variable (on Render: the service's **Environment** settings).

## Deploy on Render

1. Render → **New → Blueprint** → pick this repo. `render.yaml` sets up a free web service.
2. When asked, paste the Campfire API key into `CAMPFIRE_API_KEY`. Leave `CAMPFIRE_WEBHOOK_SECRET` blank for now.
3. Open `https://<your-service>.onrender.com/health`. It should show `"write": false`.
4. Open `https://<your-service>.onrender.com/dry-run?token=<REKINDLE_ADMIN_TOKEN>&bill=ABC_261106`. The token is under the service's **Environment** tab.
5. In Campfire: **Settings → Developer → Webhooks → New Webhook**, URL `https://<your-service>.onrender.com/webhooks/campfire`, topics `Bill.created` and `Bill.updated`, plus `JournalEntry.created` and `JournalEntry.updated` to stamp card charges as they sync. Copy the signing token it shows into `CAMPFIRE_WEBHOOK_SECRET` on Render.
6. When the dry run looks right, set `REKINDLE_WRITE=true`. Rekindle then stamps lines as bills are created or edited. `POST /run?token=…` stamps every bill with lines to bill back at once, paid or not.

| Endpoint | What it does |
|---|---|
| `GET /health` | Up? Writing on? |
| `GET /dry-run?token=…[&bill=…]` | The dry-run report, live from Campfire |
| `POST /run?token=…` | Process every bill with lines to bill back, paid or not (writes only if `REKINDLE_WRITE=true`) |
| `POST /webhooks/campfire` | Campfire bill and journal entry events; signature-checked |

Rekindle's own write fires a `Bill.updated` event; the second pass finds nothing left to stamp, so it doesn't loop. The free Render plan sleeps when idle, so the first webhook after a quiet spell can take up to a minute.

**Before turning writes on:** Campfire's bill update replaces every line, so Rekindle sends all lines back with their existing values. The exact shape for writing tags and the Billing Type custom field isn't spelled out in Campfire's API docs, so the first write should be checked on the test bill.

## Approvals and sign-in

Each deal has an **approver** (set by an admin on the Deals screen). On **Approvals**, the run is grouped by deal; only that deal's approver can **Approve** or **Send back** (with an optional note). A deal with no approver can be decided by an admin. **Bill date from** and **to** limit the screen, and what's approved, to those dates' lines; **Approve all** approves every deal shown that's waiting for you. To approve or send back only some of a deal's lines, open **Choose lines** under the deal and tick them; the note is kept on every line ticked. A line sent back stays out of **Approve** and **Approve all** for the rest of the deal until its approver ticks it, or its amount or split changes. Lines can also be approved from the **Billback Queue** with **Approve selected**. Approval is kept per line: a changed amount or split shows **Changed since approval** and must be approved again, and a new line waits without undoing the rest (**Partly approved**). Invoices include only approved lines; lines not yet approved are shown as waiting (linked to Approvals) and stay for a later invoice.

People sign in with **Google**. Admins can be added on **Settings → Admins** (stored in Postgres) as well as in `REKINDLE_ADMINS`; `REKINDLE_ADMINS` is how the first admin gets in. Anyone with an `@REKINDLE_ALLOWED_DOMAIN` address (or listed in `REKINDLE_ALLOWED_EMAILS`) can sign in and view; `REKINDLE_ADMINS` can set approvers. The access token still works as an admin sign-in.

Approvers, decisions and an audit log are kept in Postgres (`DATABASE_URL`). Without it they're kept in memory and lost on restart; the Approvals screen says so.

### Setup on Render

1. **Database.** Render → **New → Postgres** (same region as the service). Copy its **Internal Database URL** into the service's `DATABASE_URL`. Tables are created on start.
2. **Google sign-in.** Google Cloud Console → APIs & Services → **Credentials → Create credentials → OAuth client ID** → *Web application*. Authorized redirect URI: `https://<your-service>.onrender.com/auth/google/callback`. Put the client ID and secret in `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`. (The OAuth consent screen should be *Internal* to your Google Workspace.)
3. **People.** `REKINDLE_ADMINS` = comma-separated admin emails. `REKINDLE_ALLOWED_DOMAIN` = your Google Workspace domain.

`/health` reports `"database": true` and `"google": true` when both are connected.

## Invoice PDF

**Invoices → pick a customer → Download PDF.** Page 1 is the invoice: from, bill to, one line per recharge category, total due. It's followed by **supporting detail**: every source bill line (bill, vendor, date, description, line amount, share, billed amount), so the customer can trace each dollar. Drafts carry a DRAFT watermark and "not yet issued" in place of an invoice number; once invoices are created in Campfire, the PDF will carry the Campfire invoice number and can be attached to it.

The PDF is generated by Rekindle itself (`src/pdf.js`, no libraries). Branding lives in `config/rekindle.json` under `invoice`:

| Field | What it does |
|---|---|
| `fromName` | Name at the top. Empty = the Campfire entity on the bill |
| `fromAddress` | Address lines under the name |
| `remitTo` | Payment instructions in the Bill to box |
| `terms`, `termsDays` | e.g. "Net 30" and 30, which adds a due date. Used only for customers with no payment terms of their own in Campfire |
| `footer` | Footer text on every page |
| `accentColor` | The top bar and INVOICE title color |

## Deal setup

The **Deals** screen lists every **Deals** tag in Campfire, read live. A new tag shows as **Needs setup**, and its pending lines are held as exceptions (with a **Set up** link on the queue) until an admin sets it up:

- **Billing type:** Deal, Fund, Allocation or Expense.
- **Billed to** (Deal or Fund): one of the **Billback Customer** tags in Campfire. Several deals can bill the same fund, e.g. deals in diligence charged to the fund.
- **Owners** (Allocation): billback customer, share %, effective from/to. Wherever ownership changes, the owners in force must total 100%.

Setup is saved in Postgres and wins over `config/rekindle.json`, which is now only a starter for the original test deals. Deals are matched by tag ID, so renaming a tag in Campfire keeps its setup. **Without `DATABASE_URL`, setup is lost when Render restarts.**

## Creating invoices

**Invoices** lists each billback customer with what it's still owed. A customer can be invoiced once its Billback Customer tag is linked to a Campfire customer (or a Campfire customer has the same name) and at least one of its lines is approved; the invoice carries only approved lines. Click a customer to see its lines and untick any to leave for a later invoice; they stay approved. Tick the customers to bill, **Create selected**, check the confirmation page, then **Create in Campfire**. For each customer Rekindle:

1. **Reserves** the bill-line shares in its database. A share already on an invoice is refused, so nothing is billed twice, even with two clicks at once.
2. **Creates the invoice** in Campfire: one line per source bill line (or per owner's share of a split line), on the invoice product, with a reference (`RK-…`) in the invoice's reference number. Each line carries the source line's **department** and its tags (Deals, Recharge Category, Class, any others), plus the **Billback Customer** it's billed to and **Billback Status = Billed**. If Campfire doesn't keep the tags on create, Rekindle sets them on the invoice's lines right after.
3. **Builds the PDF** with Campfire's invoice number and **attaches** it to the invoice.
4. **Marks the source bill lines** Billed. A split line stays **Allocated Pending Invoice** until every owner's share has been invoiced, then becomes Billed.

**Invoice history** shows every run. If something fails partway:

| Status | Meaning | What to do |
|---|---|---|
| Not created | Campfire refused the invoice; the lines were released | Read the reason, fix it, create again |
| Check Campfire | Rekindle couldn't tell whether Campfire created it | Search Campfire for the `RK-…` reference, then press **It was created** (with its ID) or **It wasn't created** |
| Created · PDF not attached / lines not marked | The invoice exists; a later step failed | **Retry** finishes it without creating another invoice |

Only admins create invoices, and only with `REKINDLE_WRITE=true`.

**Setup:** `REKINDLE_INVOICE_PRODUCT_ID` = the **number** of the Campfire product to put on invoice lines (not its long UUID). On that product set **Invoice Credit Account** = 13190 Unbilled Receivable, untick **Recognize Revenue?** and **MRR item**, so each invoice posts Dr Accounts Receivable / Cr 13190 and clears the unbilled balance. (Left blank, the Invoice Credit Account falls back to deferred revenue.) Due dates use `invoice.termsDays` in `config/rekindle.json` (0 = due on the invoice date).

**Re-apply tags** (Invoice history, admins) copies department and tags from the source bill lines onto an invoice Rekindle already created, e.g. one made before line tags were sent. If Campfire won't keep them, the run shows a "Tags:" note saying so.

## Campfire app (OAuth)

Rekindle can connect to Campfire as an OAuth app instead of using an API key: scoped access, tokens that renew themselves, one-click disconnect, and an entry on Campfire's Connections page.

**In Campfire** (Settings → Apps; feature-flagged, ask Campfire to enable it):

| Field | Value |
|---|---|
| Redirect URI | `https://<your-service>.onrender.com/auth/campfire/callback` |
| Connect URL | `https://<your-service>.onrender.com/connect/campfire` |
| Manage URL | `https://<your-service>.onrender.com/campfire/manage` |
| Scopes | Accounting read + write; `openid`, `email`, `profile` |

**On Render:** `CAMPFIRE_CLIENT_ID`, `CAMPFIRE_CLIENT_SECRET` (shown once when the app is created). Optional: `CAMPFIRE_OAUTH_SCOPES` (scopes to request; blank = the app's allowed scopes), `CAMPFIRE_AUTHORIZE_URL` / `CAMPFIRE_TOKEN_URL` (if Campfire's discovery document isn't found), `CAMPFIRE_CONTEXT_SECRET` (if Manage URL contexts are signed with something other than the client secret).

**Then:** Rekindle → **Settings → Connect Campfire** (admins only), approve in Campfire, pick the workspace. From then on Rekindle calls Campfire with that connection; `CAMPFIRE_API_KEY` is only a fallback and can be deleted.

- Tokens are stored in Postgres, encrypted with a key derived from `SESSION_SECRET` (changing it means reconnecting). They refresh before expiry, and once on a 401.
- **Sign in with Campfire** is on the login page (asks only `openid email profile`). The same sign-in rules apply: `REKINDLE_ALLOWED_DOMAIN`, `REKINDLE_ALLOWED_EMAILS`, `REKINDLE_ADMINS`.
- **Manage URL:** Campfire opens it with a signed `cf_ctx`. A valid one (HS256 with the client secret or `CAMPFIRE_CONTEXT_SECRET`, or RS256/ES256 from Campfire's JWKS) signs the person straight in; anything else sends them through Sign in with Campfire.
- **Disconnect** (Settings) revokes the tokens and Rekindle goes back to demo data (or the API key, if set).

## Inside Campfire (buttons, panels, navigation)

Set up on the Rekindle app in Campfire (Settings → Apps). Replace the host with your service's.

| Kind | Label | Object / placement | URL template |
|---|---|---|---|
| Navigation | Rekindle | Top level, no URL (a section) | — |
| Navigation | Dashboard · Billback Queue · Deals · Allocations · Reclass · Approvals · Invoices · Settings | Under Rekindle | `/dashboard` · `/` · `/deals` · `/allocations` · `/reclass` · `/approvals` · `/invoices` · `/settings` |
| Panel | Rekindle billback | Bills, Detail page | `https://<host>/campfire/panel/bill/{{record.id}}` |
| Panel | Rekindle | Invoices, Detail page | `https://<host>/campfire/panel/invoice/{{record.id}}` |
| Button | Open in Rekindle | Bills, Detail page header, Open link | `https://<host>/?bill={{record.number}}` |
| Button | Rekindle PDF | Invoices, Detail page header, Open link | `https://<host>/campfire/invoice/{{record.id}}/pdf` |

- Pages shown inside Campfire get a slim tab bar instead of the sidebar. Framing is allowed only for Campfire (`REKINDLE_FRAME_ANCESTORS` overrides the list).
- A signed `cf_ctx` from Campfire signs the person in on any page. Without one, an embedded page offers **Sign in to Rekindle** in a new tab, then Reload. The session cookie is `SameSite=None` over HTTPS so it works in the frame; form posts from other sites are refused.
- Campfire's `cf_ctx` is an HS256 JWT naming the person by `user_id` and the workspace by `customer_id` (no email). Rekindle checks it with `CAMPFIRE_CONTEXT_SECRET` if set, else the client secret or its SHA-256. Each Campfire user links to their Rekindle email once with **Link my account** (signs in in a new tab; stored in Postgres, listed on Settings), or an admin pre-links them with `REKINDLE_CAMPFIRE_USERS` (`1234=jane@firm.com, …`), so admin rights and deal approvals apply (or make one an admin directly with `campfire:<user_id>` in `REKINDLE_ADMINS`); limit which workspaces get in with `REKINDLE_CAMPFIRE_WORKSPACES` (customer IDs). Settings shows both IDs once you've come in from Campfire.
- Rejected `cf_ctx` tokens are logged with their header and claim *names* (never values), to see how Campfire signs them.
