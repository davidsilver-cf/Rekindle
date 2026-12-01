<img src="images/rekindle-icon.png" alt="Rekindle logo" width="96">

# Rekindle Roadmap

November 15, 2026 · David Silver

What's planned for Rekindle, what we need from Campfire, and what still needs checking in a live workspace. See also the [Implementation Guide](IMPLEMENTATION.md).

## Planned

### Import splits

Load allocation splits from a file instead of typing them on the Deals page, for onboarding a firm with many allocation deals or a new split schedule.

**Why:** splits live in Rekindle's own database, not in Campfire, so Ember can't load them, and Claude has no way in other than typing them through a browser. An import gives both a door: Claude (or an Ember CSV export) turns the firm's schedule into the template, and an admin uploads it.

**Scope:**

- **Admins only**, on the Deals page or Settings.
- **Upload** a CSV or Excel file with columns: Deal, Billback customer, %, Effective from, Effective to (blank = open-ended).
- **Template download** with the right columns and an example row.
- **Preview before saving**, flagging: deals not found; customers not found (with the same name matching as invoice links); periods whose open rows don't total 100%; overlapping periods; bad dates or percentages.
- **Save on confirm:** each deal in the file has its splits replaced, and each change goes to the audit log.

**Status:** not started; wait for the go-ahead.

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

### Billing back time

Bill back time (not just expenses) to deals and billback customers.

**Scope:** to be defined.

**Status:** not started.

## Asks of Campfire

Platform limits Rekindle works around today, to raise with Campfire's team.

| Ask | Workaround today |
| --- | --- |
| Let the app's Tags permission reach the tags API (`/coa/api/tag`) | Rekindle uses `CAMPFIRE_API_KEY` for that call |
| Include the user's email in `cf_ctx` | Users link their account once (Link my account, or an admin assigns them) |
| Allow apps the openid, email and profile scopes | Sign in with Campfire is hidden; people sign in to Rekindle directly |
| Custom app icons, including in the page header | Campfire's default icon shows |
| Use the app's name in the browser tab title (it says "App \| Campfire") | None |

## To verify in a live workspace

Built and tested against a stand-in Campfire, not yet confirmed against the real one.

- [ ] Reclass: the journal entry posts, and the source lines are marked Expensed
- [ ] New deal: creates the Deals tag, and for a new company the Campfire customer and its Billback Customer tag
- [ ] Invoice and journal entry links open the record from inside Campfire
- [ ] Payment Information box: Rekindle can read the entity's Invoice Message
