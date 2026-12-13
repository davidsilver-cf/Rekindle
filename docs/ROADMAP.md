<img src="images/rekindle-icon.png" alt="Rekindle logo" width="96">

# Rekindle Roadmap

December 12, 2026 · David Silver

What's planned for Rekindle, what we need from Campfire, and what still needs checking in a live workspace. See also the [Implementation Guide](IMPLEMENTATION.md).

## Built

### Import splits (December 2026)

Admins can load deals, their setup and allocation splits from a CSV file on **Deals → Import**, with a template, a preview that flags every problem by row, and an all-or-nothing save to the audit log. Deals and billback customers not yet in Campfire are created there on save. See the [Implementation Guide](IMPLEMENTATION.md#step-4--set-up-deals-test-go-live).

**Still to do:** read Excel (.xlsx) files directly.

### Billing back time, at cost (December 2026)

Staff time billed back to deals like expenses. It doesn't matter where time is tracked: a CSV export from any timesheet tool (or a spreadsheet), or `POST /api/time` from any tool or agent, becomes the same time entry. Each entry is valued at the employee's **Hourly Cost Rate** (a custom field on their Campfire vendor record, saved on the entry), posted in one journal entry (Dr 13190 / Cr a time recovery account, tagged with the deal, Professional Time and any tag-group columns), then allocated, approved and invoiced with the deal's expenses. Re-importing the same rows is skipped. See the [Implementation Guide](IMPLEMENTATION.md#step-4--set-up-deals-test-go-live).

**Still to do:** a department column; Excel files directly; a rate history (today the rate is read at import).

## Planned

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

### Time at cost plus (add-on)

Bill time at cost plus a markup, sold as an add-on to billing back time at cost.

**Scope:**

- **A markup %** per firm, with overrides per deal or customer, effective-dated like allocations.
- **The markup posts separately:** the cost part stays exactly as at cost (Cr the time recovery account); the markup is credited to a fee income account, so turning the add-on on or off never changes the cost side.
- **The invoice and PDF** show cost and markup, or one rate, by firm choice.

**Open questions:** does markup on time paid by funds raise fee-offset or LPA issues for the firm (the controller's call)? Markup on the expensed (management company) share: none, presumably.

**Status:** not started.

### Logging time from Ember and other agents

Let people log hours by asking: "Log 2.5 hours yesterday on Falcon, lender call."

**Scope:** Ember (or any agent) turns the request into a time entry and sends it to Rekindle, which checks it like an import and holds it for posting. `POST /api/time` already does this for anything that can send JSON with a bearer token.

**Open questions:**

- Can a custom Ember agent call an outside URL with a header? If not, a Rekindle MCP endpoint (Streamable HTTP; tools such as log_time, list_time, unbilled_by_deal) may be the way in.
- Sign-in: one shared token can't say who logged the time. Per-user tokens or OAuth are needed before this is offered to customers.

**Status:** API built; Ember connection not started.

## Asks of Campfire

Platform limits Rekindle works around today, to raise with Campfire's team.

| Ask | Workaround today |
| --- | --- |
| Let the app's Tags permission reach the tags API (`/coa/api/tag`) | Rekindle uses `CAMPFIRE_API_KEY` for that call |
| Include the user's email in `cf_ctx` | Users link their account once (Link my account, or an admin assigns them) |
| Allow apps the openid, email and profile scopes | Sign in with Campfire is hidden; people sign in to Rekindle directly |
| Custom app icons, including in the page header | Campfire's default icon shows |
| An employee record (or custom fields on users) for cost rates | Employees are vendors with an Hourly Cost Rate custom field |
| Document the tag group list endpoint | Rekindle tries the likely paths |
| Use the app's name in the browser tab title (it says "App \| Campfire") | None |

## To verify in a live workspace

Built and tested against a stand-in Campfire, not yet confirmed against the real one.

- [ ] Reclass: the journal entry posts, and the source lines are marked Expensed
- [ ] New deal: creates the Deals tag, and for a new company the Campfire customer and its Billback Customer tag
- [ ] Invoice and journal entry links open the record from inside Campfire
- [ ] Payment Information box: Rekindle can read the entity's Invoice Message
- [ ] Time: employees come back from `/coa/api/vendor?vendor_type=vendor` with their email, and the rate as `custom_field_hourly_cost_rate`
- [ ] Time: the tag group list is found (Rekindle tries `/coa/api/v1/tag_group`, `/coa/api/tag_group` and the hyphenated forms)
- [ ] Time: the time journal entry posts with vendor and tags on each line
