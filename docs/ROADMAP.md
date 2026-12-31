<img src="images/rekindle-icon.png" alt="Rekindle logo" width="96">

# Rekindle Roadmap

December 12, 2026 · David Silver

What's planned for Rekindle, what we need from Campfire, and what still needs checking in a live workspace. See also the [Implementation Guide](IMPLEMENTATION.md).

## Built

### Import splits (December 2026)

Admins can load deals, their setup and allocation splits from a CSV file on **Deals → Import**, with a template, a preview that flags every problem by row, and an all-or-nothing save to the audit log. Deals and billback customers not yet in Campfire are created there on save. See the [Implementation Guide](IMPLEMENTATION.md#step-4--set-up-deals-test-go-live).

**Still to do:** read Excel (.xlsx) files directly.

### Billing back time, at cost (December 2026)

Staff time billed back to deals like expenses. It doesn't matter where time is tracked: a CSV export from any timesheet tool (or a spreadsheet), or `POST /api/time` from any tool or agent, becomes the same time entry. Each entry is valued at the employee's **Hourly Cost Rate** (a custom field on their Campfire Employee payee, saved on the entry), posted in one journal entry (Dr 13190 / Cr a time recovery account, tagged with the deal, Professional Time and any tag-group columns), then allocated, approved and invoiced with the deal's expenses. Re-importing the same rows is skipped. See the [Implementation Guide](IMPLEMENTATION.md#step-4--set-up-deals-test-go-live).

**Still to do:** a department column; Excel files directly; a rate history (today the rate is read at import).

### Workspace setup per customer (December 2026)

Each customer's tag group and tag IDs, accounts, invoice product and time settings live in Rekindle's database, edited on **Settings → Workspace setup**, with **Find in Campfire** filling them by name and a checklist of what's missing. A new customer needs no repo edits.

**Still to do:** invoice branding on Settings too (it's still in `config/rekindle.json`); checking the custom fields themselves.

### API keys and the MCP connector (December 2026)

Personal API keys (log own time, or admin), shown once, revocable, recorded in the audit log. Rekindle is an MCP server at `/mcp` (Streamable HTTP; bearer key or key in the URL) with log_time, list_time, list_deals and unbilled_by_deal, so Ember, Claude and other AI tools can log time by chat. Nothing posts from there: time waits for an admin.

**Still to do:** OAuth sign-in for clients that require it; check Ember's connector against it.

## Planned

### Multi-tenant: one Rekindle for many customers

Today each customer gets their own Rekindle (a Render service and database) connected to one Campfire workspace. Multi-tenant means one shared Rekindle serving many customers, each seeing only their own workspace.

**Why:** one place to upgrade, monitor and support; a new customer is a sign-up, not a deployment; lower hosting cost per customer.

**Scope:** a workspace ID on every table (deals, approvals, invoices, time, settings, keys) and on every query; one Campfire connection per workspace, chosen by who's signed in; sign-in that knows which workspace a person belongs to (Campfire's cf_ctx already says); per-workspace admins and keys; tests that prove one customer can never see another's data.

**Open questions:** host it (Campfire or us), and how customers are billed; whether some customers still want their own deployment.

**Status:** not started.

### Multicurrency

Bill back expenses for entities whose currency isn't USD, such as a GBP or CAD entity.

**Why:** Rekindle assumes USD throughout today: amounts are formatted as USD in the dashboard, invoice PDF and reports, and invoices are written without a currency.

**Scope:**

- **The invoice is in the entity's currency.** An invoice from a GBP entity is in GBP; from a CAD entity, in CAD.
- **Reports follow the entity too.** The invoice PDF, Billback Queue, Approvals, Invoices, Reclass and Dashboard show each entity's amounts in its own currency.

**Open questions:**

- A bill entered in a currency other than its entity's: convert at the bill's exchange rate, or keep the bill's currency?
- Firm-wide totals on the Dashboard across entities with different currencies: show them per currency, or convert to one?

**Status:** not started.

### Time as a % of the month

Let people report time as a share of a period ("40% Falcon, 30% Harbor in December") instead of hours, as many PE firms allocate deal-team time.

**Scope:** % rows come in the same ways as hours (CSV import, Ember, the time API) with a **period** (a month) in place of a date, and go through the same posting, allocation, approval and invoicing. Each person's percentages for a period must not total more than 100%.

**Options for valuing a %:**

- **Convert to hours:** a standard number of hours per period (e.g. 160 a month), so 40% = 64 hours at the Hourly Cost Rate. Simplest; nothing downstream changes.
- **% of monthly cost:** a **Monthly Cost** field on the employee's payee record, so 40% of $30,000 = $12,000. Closer to how firms allocate comp; needs the second field.

**Open questions:** which date a % entry is split and booked on (period end?); whether a person can mix hours and % in one period.

**Status:** not started.

### A separate unbilled account for time

Post time to its own unbilled account (e.g. 13195 Unbilled Time) instead of 13190, so the balance sheet shows unbilled time and unbilled expenses apart.

**Scope:**

- **Workspace setup:** an optional **Unbilled time account**; blank keeps time on 13190 as today.
- **Posting time** debits it (Dr 13195 / Cr the time recovery account).
- **Invoicing** credits it for time lines, so it clears when time is invoiced. That needs a second invoice product (Invoice Credit Account = 13195), or invoice lines that name the account.
- **Reclass** of time on an Expense deal credits it too.
- Allocation, approval, the Billback Queue and the Dashboard work as they do now.

**Status:** not started. 13195 Unbilled Time exists in the sandbox workspace.

### Time at cost plus (add-on)

Bill time at cost plus a markup, sold as an add-on to billing back time at cost.

**Scope:**

- **A markup %** per firm, with overrides per deal or customer, effective-dated like allocations.
- **The markup posts separately:** the cost part stays exactly as at cost (Cr the time recovery account); the markup is credited to a fee income account, so turning the add-on on or off never changes the cost side.
- **The invoice and PDF** show cost and markup, or one rate, by firm choice.

**Open questions:** does markup on time paid by funds raise fee-offset or LPA issues for the firm (the controller's call)? Markup on the expensed (management company) share: none, presumably.

**Status:** not started.

### Logging time from Ember

**Status:** built. Ember's custom connector sends one workspace-wide static bearer token, so Ember uses a **Shared connector** key: anyone can log anyone's time, always naming whose, hours only, marked "Logged via Ember". Next: try it in a live Ember workspace.

**Open question:** if Ember ever passes the signed-in user to connectors, Rekindle could check who's asking (e.g. only EAs log for others).

## Asks of Campfire

Platform limits Rekindle works around today, to raise with Campfire's team.

| Ask | Workaround today |
| --- | --- |
| Let the app's Tags permission reach the tags API (`/coa/api/tag`) | Rekindle uses `CAMPFIRE_API_KEY` for that call |
| Include the user's email in `cf_ctx` | Users link their account once (Link my account, or an admin assigns them) |
| Allow apps the openid, email and profile scopes | Sign in with Campfire is hidden; people sign in to Rekindle directly |
| Custom app icons, including in the page header | Campfire's default icon shows |
| Document the Employee payee type in the API (vendor_type=employee) | Rekindle reads Employee payees, then Vendor payees |
| Document the tag group list endpoint | Rekindle tries the likely paths |
| Use the app's name in the browser tab title (it says "App \| Campfire") | None |

## To verify in a live workspace

Built and tested against a stand-in Campfire, not yet confirmed against the real one.

- [ ] Reclass: the journal entry posts, and the source lines are marked Expensed
- [ ] New deal: creates the Deals tag, and for a new company the Campfire customer and its Billback Customer tag
- [ ] Invoice and journal entry links open the record from inside Campfire
- [ ] Payment Information box: Rekindle can read the entity's Invoice Message
- [ ] Time: Employee payees come back from `/coa/api/vendor?vendor_type=employee` with their email, and the rate as `custom_field_hourly_cost_rate`
- [ ] Time: the tag group list is found (Rekindle tries `/coa/api/v1/tag_group`, `/coa/api/tag_group` and the hyphenated forms)
- [ ] Workspace setup: Find in Campfire lists accounts from `/coa/api/account/balance-sheet` and finds 13190 by number
- [ ] MCP: Ember (and Claude) connect to `/mcp` with a key, and log_time works
- [ ] Time: the time journal entry posts with vendor and tags on each line
- [ ] Card charges: a Ramp or Brex charge on 13190 comes back from `/coa/api/transaction` as type `credit_card`, with its tags and receipt
- [ ] Card charges: the app connection may read and tag journal lines, and the tags stay after the next card sync
