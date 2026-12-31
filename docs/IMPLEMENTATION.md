<img src="images/rekindle-icon.png" alt="Rekindle logo" width="96">

# Rekindle Implementation Guide

December 29, 2026 · David Silver · See also the [Roadmap](ROADMAP.md)

## Overview

Rekindle bills reimbursable deal expenses back to the funds and portfolio companies that owe them, inside Campfire. A firm books deal costs (legal, diligence, travel) to **13190 Unbilled Receivable**; Rekindle works out who owes each line, gets each deal signed off, then creates the invoices in Campfire with a branded PDF and marks the source bills Billed.

This guide is for the **Campfire implementer** setting Rekindle up for a new private equity or real estate customer. Work through Steps 1 to 4 in order; budget about half a day plus the customer's time to confirm deal ownership. The user guide and troubleshooting sections are written so you can hand them to the customer's finance team after go-live.

| You'll need | Why |
| --- | --- |
| Admin access to the customer's Campfire workspace | Tags, custom field, product, webhook, OAuth app |
| A Render account (or the firm's hosting) | Rekindle runs there with a Postgres database |
| The Rekindle GitHub repo | Render deploys from it |
| The customer's deal list and who owns each deal | Drives billing type and allocations |
| A Google Workspace admin (optional) | Google sign-in for users |

## How it works

Every reimbursable expense moves through four stages, and its **Billback Status** tag in Campfire shows where it is: Pending, then Allocated Pending Invoice for a split line part-way invoiced, then Billed. Paying the vendor doesn't change that: a line on a paid bill stays in Rekindle until it's billed back or expensed. Voided bills are left out.

![Every line is stamped, allocated and approved, then invoiced](images/billback-flow.png)

A line sent back goes to AP to fix the bill, then returns for approval; Expense lines leave the flow at allocation.

1. **Stamp.** A bill line on 13190 with status Pending is read from its **Deals** tag. Rekindle fills a blank **Billing Type** and adds the **Billback Customer** tag from the deal's setup. Anything AP set by hand is left as entered. Stamping runs on every bill save (webhook) or from the Billback Queue.
2. **Allocate.** Deal and Fund lines go 100% to one billback customer. Allocation lines split across the deal's owners by their percentages on the bill date. Amounts are worked in cents and any leftover cent goes to the largest share, so a split always adds back to the line. Expense lines are not billed back.
3. **Approve.** Each deal has one approver, who approves or sends back that deal's open lines: all of them, or only those in a range of bill dates. To approve or send back just some lines, the approver ticks them under **Choose lines** on Approvals; a note is kept on each line ticked. A line sent back isn't approved with the rest of its deal: the approver ticks it once it's fixed, or it goes back to waiting when its amount or split changes. Lines can also be approved from the Billback Queue. Approval is kept line by line. If a line's amount or split changes after approval, that line shows Changed since approval and needs approving again; a new line waits on its own without undoing the rest. Only approved lines are invoiced; the rest wait.
4. **Invoice.** An admin creates each billback customer's invoice from its **approved** lines: all of them, or only the ones they pick. Approved lines left off stay approved for a later invoice. Lines not yet approved are shown as pending and stay for a later invoice. Rekindle creates the invoice in Campfire, attaches the PDF, copies department and tags onto each invoice line, and marks the source lines Billed.

| Billing type | Who is invoiced | Typical use |
| --- | --- | --- |
| Deal | The deal's own billback customer, 100% | A portfolio company reimbursing its deal costs |
| Fund | One fund, 100% | Deals in diligence charged to the fund |
| Allocation | Several owners by %, effective-dated | Co-invest vehicles sharing a deal |
| Expense | No one | Firm cost: marked To be expensed, then moved off 13190 by a reclass journal entry |

**What posts where.** Each invoice uses the Reimbursable Item product, whose income account is 13190. The invoice posts Dr Accounts Receivable / Cr 13190 Unbilled Receivable, clearing the unbilled balance the bills built up. Expense lines are cleared by a **reclass** journal entry instead: Dr the Recharge Category's expense account / Cr 13190, one pair per line with its deal, department and tags, posted from the Reclass screen in a reviewed batch on a date you choose; the lines then show Expensed.

**Expensed customers (for example the management company).** A share billed to a customer with the **Expensed** box ticked isn't invoiced; it's reclassed. Example: a $10,000 legal bill split 30 / 30 / 30 / 10 across Funds I, II, III and the management company invoices $3,000 to each fund, and the management company's $1,000 goes straight to Reclass: no approval, Dr the Legal expense account / Cr 13190 for $1,000, with the line's tags and **Billback Customer = the management company**. Billback statuses stay the same: the line stays Pending or Allocated Pending Invoice until both its invoices and its reclass are done, then becomes **Billed**. A line billed 100% to the management company (a Deal or Fund deal) is treated like an Expense line: To be expensed, then Expensed.

**Time.** Rekindle also bills back staff time, **at cost**. Hours come in from any source: a CSV export from whatever timesheet tool the firm uses (or none), or the time API (`POST /api/time`) for tools and agents that can send them directly. Each entry is valued at the employee's **Hourly Cost Rate**, a custom field on their Campfire Employee payee record; the rate is saved on the entry, so a later raise doesn't change time already imported. An admin posts the entries in one journal entry: Dr 13190 Unbilled Receivable / Cr the **time recovery account** (a contra account under salaries), each line tagged with its deal, the **Professional Time** Recharge Category and any other tags from the file. From then on time is a line like any expense: split by the deal's owners on the day the work was done, approved with the deal, and invoiced (or reclassed, for an Expense deal). Net effect: comp on the P&L drops by what's recovered, and the receivable clears when the invoice posts.

**What Rekindle never does.** It never changes amounts, accounts or a Billing Type someone set, never bills a share twice (each line share is reserved in its database before an invoice is created), and writes nothing to Campfire until writing is switched on.

## Before you start

Collect these from the customer before touching Campfire; the deal list is what most often holds up go-live.

| Collect | Example | Used for |
| --- | --- | --- |
| The unbilled receivable account | 13190 Unbilled Receivable | Which bill lines Rekindle reads |
| Every active deal and its billing type | Deal XYZ: Deal; Fund II: Allocation | Deal setup |
| Who each deal bills | Deal XYZ bills Deal XYZ (the portfolio company) | Billback Customer tags |
| Owners and % for allocation deals, with start dates | Fund II: Main 80%, Co-Invest 15%, Employees Only 5% | Allocations |
| An approver per deal | the deal team lead's email | Approvals |
| Recharge categories | Legal, Travel, Diligence | Invoice grouping and the PDF |
| Invoice branding | from name, address, remit-to, terms, footer | The PDF |
| Payment instructions | bank name, account name, routing and account numbers | The PDF's Payment Information box |
| Who uses Rekindle, and who are admins | finance team emails | Sign-in and permissions |
| If billing back time: each employee's hourly cost rate, and the account comp recoveries credit | Jordan Smith $185/hr; 6090 Salary Recoveries | Time (cost rates, the time journal entry) |

Also confirm two decisions with the controller:

- [ ] Invoices post on creation (Accounting: Invoices = Write), not as drafts
- [ ] Rekindle may fill blank Billing Types and add Billback Customer tags on Pending lines automatically

## Step 1 — Configure Campfire

Set up the account, tags, fields and product Rekindle reads. You don't need to note their IDs: once Rekindle is connected (Step 3), **Settings → Workspace setup → Find in Campfire** finds them by name. Use these names exactly, or enter the IDs there by hand.

**Everything Rekindle needs in Campfire**

| Kind | Name | Needed for | Notes |
| --- | --- | --- | --- |
| Account | 13190 Unbilled Receivable | Everything | Reimbursable bill lines are coded to it |
| Tag group | **Deals** | Everything | One tag per deal |
| Tag group | **Billback Status** | Everything | Tags: Pending, Allocated Pending Invoice, Billed, To be expensed, Expensed (also Bill Back, Allocated, Historical, Reserved, Transferred if the firm uses them) |
| Tag group | **Billback Customer** | Everything | One tag per party invoiced, linked to its Campfire customer |
| Tag group | **Recharge Category** | Everything | Legal, Travel, Diligence, …; plus **Professional Time** if billing back time |
| Tag group | **Billing Group** | Optional | Invoice one group of deals at a time |
| Custom field | **Default Billing Type** on bill lines (`defaultbillingtype`) | Everything | Single select: Deal, Fund, Allocation, Expense |
| Custom field | **Expensed** on customers (`expensed`) | Optional | Checkbox: reclass this customer's shares instead of invoicing |
| Product | **Reimbursable Item** | Invoices | Invoice Credit Account = 13190; Recognize Revenue and MRR item unticked |
| Accounts | An expense account per Recharge Category | Reclass | Where costs not billed back go |
| Entity | Invoice Message | Optional | Payment instructions on the PDF |
| Custom field | **Hourly Cost Rate** on payees (`hourly_cost_rate`) | Time | Number: each employee's loaded hourly cost |
| Payees | An **Employee** payee (EMP-…) for each person whose time is billed | Time | With their **email** and **Hourly Cost Rate** |
| Account | A time recovery account, e.g. 6090 Salary Recoveries | Time | Contra account under salaries; name it with "Recover" and Find in Campfire picks it |

The steps below set these up in order.

1. **Account.** Confirm the unbilled receivable account exists (number 13190 by default). Reimbursable bill lines must be coded to it.
2. **Tag groups.** Create these tag groups (Settings → Tags), or reuse the customer's own names:

   | Tag group | Tags | Notes |
   | --- | --- | --- |
   | Deals | one per deal | AP puts this on every reimbursable bill line |
   | Billback Customer | one per party invoiced | Link each tag to its Campfire customer, or Rekindle can't invoice it. Set the customer's payment terms too (Settings → Payees): Rekindle's invoices take their terms and due date from it, and with none are due the day they're dated. Customers Rekindle creates start on Net 30 |
   | Billback Status | Pending, Bill Back, Allocated, Allocated Pending Invoice, Billed, Historical, To be expensed, Expensed, Reserved, Transferred | Rekindle reads Pending and Allocated Pending Invoice, and writes Billed |
   | Recharge Category | Legal, Travel, Diligence, ... | Groups lines on the PDF |
   | Class (optional) | the customer's classes | Copied onto invoice lines |
3. **Custom fields.**
   - On bill lines, **Default Billing Type** (`custom_field_defaultbillingtype`) with options Deal, Fund, Allocation, Expense. AP can set it by hand; Rekindle fills it when blank.
   - On customers, a checkbox named **`expensed`** (label "Expensed (reclass, don't invoice)"). Tick it on any customer whose share is a cost to the firm rather than something to bill, typically the **management company**. Every line or allocated share that would bill that customer is reclassed to the P&L instead of invoiced (see How it works). Rekindle reads it within 5 minutes of a change.
4. **Product.** Create **Reimbursable Item** (Products and Services). Set **Invoice Credit Account** = 13190 Unbilled Receivable, and untick **Recognize Revenue** and **MRR item**. Note its number (for example 699767), not its long ID.
5. **Expense accounts.** Decide which expense account each Recharge Category's unbilled costs move to when a deal cost isn't billed back (for example Legal → 6100 Legal expense). You'll set these in Rekindle on Settings → Reclass accounts, where **Fill by name** sets every unset category to the expense account tagged with it or named the same (review them after).
6. **Payment instructions.** For each entity that invoices (Settings → Entities → the entity → **Invoice**), enter the payment instructions in **Invoice Message**, one item per line. Rekindle prints it, line breaks and all, in a **Payment Information** box on the PDF between the invoice summary and the supporting detail, and puts it on the Campfire invoice's message. Leave it blank and the box is left off.
7. **Time (if billing back time).**
   - On payees, a **Number** custom field named **`hourly_cost_rate`** (label "Hourly Cost Rate", object Payee).
   - **Every person whose time is billed needs an Employee payee** (Settings → Payees, type Employee, EMP-…) with their **email** and their **Hourly Cost Rate** (loaded hourly cost). Rekindle matches time to the person by email, or by exactly the same name, and puts this payee on the time journal entry lines. No Vendor payee is needed for time. (If a firm keeps someone only as a Vendor payee, Rekindle reads that instead; if a person has both, the Employee payee is used.)
   - A **Professional Time** tag in the Recharge Category tag group (note its ID). It labels time on the invoice and the PDF, and in Reclass it maps to the account time on an Expense deal moves to (usually the salaries account the recovery account sits under).
   - A **time recovery account**: a contra-expense account under salaries, for example 6090 Salary Recoveries. Posting time credits it. Note its ID, and the ID of 13190.
8. **AP process.** Make sure AP codes reimbursable lines to 13190 with a Deals tag, a Recharge Category, and Billback Status = Pending. If the firm has already tagged older bills Pending, change the lines it billed back before Rekindle to **Historical**: Rekindle reads every Pending line, including those on bills already paid.
9. **Card charges (Ramp, Brex).** In Ramp or Brex, code each reimbursable charge to 13190 with a Deals tag and a Recharge Category. No Billback Status is needed: Rekindle treats a card charge on 13190 with no status as Pending. Before go-live, tag card charges on 13190 that the firm already billed back as **Historical**, or they'll show as Pending. Refunds coded the same way net off the customer's next invoice. Any other journal entry on 13190 is read only if its line is tagged Pending.

The IDs go into Rekindle on **Settings → Workspace setup** after Step 3, not into the repo. Invoice branding (from name, address, terms, accent color) is still in `config/rekindle.json` for now.

## Step 2 — Deploy Rekindle on Render

Render runs Rekindle from the GitHub repo; the `render.yaml` blueprint sets up the web service, and a Render Postgres database keeps approvals, deal setup and the record of what has been invoiced.

1. **Service.** Render → **New → Blueprint** → pick the Rekindle repo. Render creates the web service and generates `REKINDLE_ADMIN_TOKEN` and `SESSION_SECRET`.
2. **Database.** Render → **New → Postgres**, in the **same region** as the service. Copy its **Internal Database URL** into the service's `DATABASE_URL`. Tables are created on start. Invoices can't be created without it.
3. **Settings.** In the service's **Environment** tab, set:

   | Variable | Set to |
   | --- | --- |
   | `REKINDLE_INVOICE_PRODUCT_ID` | optional: the Reimbursable Item product's number (or set it on Settings → Workspace setup, which wins) |
   | `REKINDLE_ADMINS` | admin emails, comma-separated |
   | `REKINDLE_ALLOWED_DOMAIN` | the firm's email domain |
   | `REKINDLE_WRITE` | leave unset (off) until Step 4 |
   | `CAMPFIRE_API_KEY` | optional fallback; see Step 3 |
4. **Check it.** Open `https://<service>.onrender.com/health`. Expect `"ok": true`, `"database": true` and `"write": false`.

Never paste keys, secrets or the database URL into chat, email or the repo. They go only into Render's Environment tab.

The free Render plan sleeps when idle, so the first page after a quiet spell takes up to a minute. Use a paid instance for a customer in production.

## Step 3 — Connect Rekindle to Campfire

Rekindle connects as a Campfire OAuth app, so the customer approves its access once and sees it under Settings → Connections. Replace `<host>` below with the service's address, for example `rekindle-zrfn.onrender.com`.

### 3a. Create the app

In Campfire, **Settings → Apps → New app**. Apps are switched on per workspace; if Settings → Apps is missing, ask Campfire to enable it.

| Field | Value |
| --- | --- |
| Name | Rekindle |
| Tagline | Automated billback of reimbursable deal expenses |
| Icon | the Rekindle flame (rekindle-icon.png) |
| Redirect URI | `https://<host>/auth/campfire/callback` |
| Connect URL | `https://<host>/connect/campfire` |
| Manage URL | `https://<host>/campfire/manage` |
| Allowed domains | `<host>` |

The **Client Secret** shows once. Put it straight into Render as `CAMPFIRE_CLIENT_SECRET`, and the Client ID as `CAMPFIRE_CLIENT_ID`.

### 3b. Permissions

Give the app only what Rekindle uses; everything else stays No access.

| Section | Item | Level |
| --- | --- | --- |
| Accounting | Bills | Write |
| Accounting | Invoices | Write (not Draft); also lets the Dashboard read invoices and payments |
| Accounting | Journal Entries | Write (reclass entries; reading and tagging card charges) |
| Organization | Tags (Write, to create deals and billback customers), Custom Fields, Departments, Entities, Products and Services, Chart of Accounts, Vendors and Payees | Read |
| Identity | openid, email, profile | On |

### 3c. Signing secret

On the app, **Signing secret → Rotate Secret**, and put the value in Render as `CAMPFIRE_CONTEXT_SECRET`. It lets Rekindle trust Campfire's signed `cf_ctx`, so people opening Rekindle inside Campfire are signed in automatically.

### 3d. Connect

Sign in to Rekindle as an admin (Google or the access token), open **Settings → Connect Campfire**, approve, and pick the workspace. Settings should then show **Connected to Campfire**. Settings also lists any call the app was refused and that fell back to `CAMPFIRE_API_KEY`; keep the key until that list stays empty.

### 3e. Inside Campfire: navigation, panels, buttons

Add these on the app. Space the **Order** values by 10 so they appear in workflow order rather than alphabetically.

| Kind | Label | Where | URL template | Order |
| --- | --- | --- | --- | --- |
| Navigation | Rekindle | Top level, URL blank (a section) | — | — |
| Navigation | Dashboard | Under Rekindle | `https://<host>/dashboard` | 10 |
| Navigation | Billback Queue | Under Rekindle | `https://<host>/` | 20 |
| Navigation | Deals | Under Rekindle | `https://<host>/deals` | 30 |
| Navigation | Allocations | Under Rekindle | `https://<host>/allocations` | 40 |
| Navigation | Time | Under Rekindle (admins only; shows cost rates) | `https://<host>/time` | 45 |
| Navigation | Reclass | Under Rekindle | `https://<host>/reclass` | 50 |
| Navigation | Approvals | Under Rekindle | `https://<host>/approvals` | 60 |
| Navigation | Invoices | Under Rekindle | `https://<host>/invoices` | 70 |
| Navigation | Settings | Under Rekindle | `https://<host>/settings` | 80 |
| Panel | Rekindle billback | Bills, Detail page | `https://<host>/campfire/panel/bill/{{record.id}}` | — |
| Panel | Rekindle | Invoices, Detail page | `https://<host>/campfire/panel/invoice/{{record.id}}` | — |
| Button | Open in Rekindle | Bills, Detail page header, Menu, Open link | `https://<host>/?bill={{record.number}}` | — |
| Button | Rekindle PDF | Invoices, Detail page header, Menu, Open link | `https://<host>/campfire/invoice/{{record.id}}/pdf` | — |

Inside Campfire, Rekindle uses Campfire's colors, follows light or dark (with a Light · Dark · Auto switch), and hides its own page titles because Campfire shows them.

### 3f. Workspace setup

In Rekindle, **Settings → Workspace setup → Find in Campfire**. Rekindle finds every tag group, Billback Status tag, the Professional Time tag, 13190's ID, the time recovery account (an account named "…Recover…") and the entity (from its bills) by name, and saves them. Anything it can't find is listed; create it in Campfire and press Find again, or type the ID in and **Save**. Values saved here win over Render variables and the starter file, and the card shows where each one comes from. Enter the **invoice product number** here too. When the card says **Everything Rekindle needs is set**, move on.

Rekindle can't check the custom fields themselves (Billing Type on bill lines, Expensed on customers, Hourly Cost Rate on payees) or the product's credit account; the card reminds you.

### 3g. Webhook

In Campfire, **Settings → Developer → Webhooks → New Webhook**: URL `https://<host>/webhooks/campfire`, topics **Bill.created** and **Bill.updated**, plus **JournalEntry.created** and **JournalEntry.updated** if the firm bills back card charges. Put its signing token in Render as `CAMPFIRE_WEBHOOK_SECRET`. From then on, lines are stamped as soon as a bill is saved or a card charge syncs.

## Step 4 — Set up deals, test, go live

Run one real bill end to end with writing switched on before handing over; it catches tag, permission and posting problems while you're still on the project.

**New deals.** On **Deals**, admins press **New deal**: the deal name, billing type, who it bills, and the approver. For who it bills, pick an existing Billback Customer or **New company**, which creates the Campfire customer (on **Net 30** payment terms) and its linked Billback Customer tag. Rekindle creates the Deals tag in Campfire and sets the deal up in one step; an Allocation deal then needs its owners. Records that already exist are found by name and reused, so trying again never duplicates. Deals tags created directly in Campfire still work: they show **Needs setup**.

**Set up each deal.** Open **Deals**. Every Deals tag in Campfire is listed; new ones show **Needs setup** and their lines are held as exceptions until set up. For each deal choose the billing type, then the billback customer (Deal or Fund), or for an Allocation deal its **Allocation**: **Own split** (owners entered on the deal) or a **saved allocation** from the Allocations tab. Set the deal's **approver**.

**Rename or delete a deal.** On a deal's page, admins open **Rename or delete** under its name. **Rename** changes the deal's name here and renames its Deals tag in Campfire; its setup, owners, approver and approvals carry over (they follow the tag, not the name). It doesn't rename the billback customer or its Billback Customer tag. **Delete deal…** first checks for transactions booked to the deal: open lines on the Billback Queue, bills or invoices in Campfire with a line tagged to it (any status), and Rekindle invoices or reclass entries that included it. If any exist it lists them and won't delete. If none do, you confirm, and Rekindle **retires** the Deals tag in Campfire (inactive, so AP can't pick it; the way Campfire itself removes projects) and removes the deal's setup, owners and approver here. Manual journal entries aren't checked; if one used the tag, it keeps its tagging because the tag is retired rather than erased.

**Owners by $ amount or %.** The owners table has a **$ amount** column and a **Share %** column. Enter a $ amount for every owner (for example each investor's dollars in the deal) and Rekindle works out each share %: the owner's amount over the total of the owners in force on the same date. The % fills in as you type and is read-only, and $ amounts are shown as currency (60000000 becomes $60,000,000) when you leave the field. **When a deal already has dated owners, give each new owner an Effective from date:** a blank date means "from the start", so a new owner's % stays blank (with a note under the table) until its date is entered, and it isn't counted in the other owners' shares until then. For a new split from a date, **Change the split** fills the dates in for you. Or leave $ blank and type the % (owners in force must total 100% on every date). Owners in force together are all $ or all %; an older period can be % and a newer one $. Rekindle saves both the $ and the worked-out %, shows % to 2 decimals and splits each line with the exact figure, so the shares always add up to the line.

**Saved allocations (the Allocations tab).** When several deals split across the same owners, set the split up once: on **Allocations**, press **New allocation**, give it a name (for example "Fund II Investors") and its owners by $ or %. Then on each Allocation deal choose it in **Allocation**. The deal page shows which saved allocation it uses; its owners and splits are changed on the Allocations tab, and every deal using it follows. **Change the split** on an allocation works as on a deal (new owners from a date; earlier bills keep the old split). An allocation can be deleted only when no deal uses it.

**Billing group.** Each deal can be given a **Billing group** (the Campfire tag group *Billing Group*, e.g. Deal or Fund) from the dropdown at the top of its page; admins only. Create the tag group and its tags in Campfire first and add its ID to `config/rekindle.json` (`tagGroups.billingGroup`). The Invoices screen filters by it.

**Allocation splits over time.** An Allocation deal's page shows **Splits over time**: each period's owners and shares, with the one in force today highlighted and any period not totalling 100% flagged. Each bill line uses the split in force on its **bill date** (the bill header's date), not the date it's stamped or invoiced, and lines already invoiced keep the split they were billed on. To change ownership, use **Change the split**: pick the date the new split starts and the new owners and shares (pre-filled with the current split). Rekindle ends the current owners the day before and starts the new ones on that date.

**Import deals and splits from a CSV file.** To set up many deals at once, or load a firm's allocation schedule, admins press **Import** on **Deals**. **Download template** gives the columns, with example rows using the workspace's own names: **Deal**, **Billing type**, **Billback customer**, **%**, **$ amount**, **Effective from**, **Effective to**, **Approver** and **Customer email**. Put one row per owner. A Deal or Fund deal takes one row with its billback customer (% blank or 100). An Allocation deal takes one row per owner and period, with a % or a $ amount and the dates it's in force (blank = from the start, or open-ended); Billing type can be left blank on its rows. An Expense deal takes one row with no customer. Approver is optional; blank leaves the deal's approver as it is. Upload the CSV, or copy the cells from Excel and paste them. Dates can be YYYY-MM-DD or M/D/YYYY. Deals and billback customers are matched by name, ignoring case and spacing. **A deal or billback customer not found is new:** on save Rekindle creates its Deals tag, or for a new company its Campfire customer and linked Billback Customer tag (with **Customer email** as its billing email, if given), just as **New deal** does. Anything that already exists in Campfire under the same name is reused, so nothing is duplicated. **Preview** shows each deal's setup now, what the file sets, and whether it's **New deal**, **New setup**, **Changed** or **No change**. It lists everything that will be created in Campfire, and warns when a new name looks like a misspelling of an existing deal or customer. It lists every problem by row: missing or bad billing types, customers, dates or percentages, a Deal or Fund with more than one row, and periods that don't total 100% (which catches overlapping periods). These are the same checks as the Deals screen. Nothing is saved unless the whole file checks out. Creating records in Campfire needs writing on (`REKINDLE_WRITE`), and you tick a box to confirm it. **Save** re-checks the file, creates the new deals and companies in Campfire, then saves the setup in one go: each deal in the file has its setup and owners replaced (a deal using a saved allocation switches to its own split), deals not in the file are left alone, and every change goes to the audit log. Excel files (.xlsx) aren't read directly yet: save as CSV first.

**Billing back time.** On **Time**, admins press **Import time**. **Download template** gives the columns: **entry_date**, **employee_email** (or **employee_name**), **hours**, **deal**, **description**, optional **external_id** (the entry's ID in the tool it came from), and one optional column per tag group in the workspace (Class, Location, …; not Deals, Billback Status, Billback Customer, Recharge Category or Billing Group, which Rekindle sets). Column names are matched loosely, so most timesheet exports work after renaming a column or two. One row per person, day and deal; hours up to two decimals. Deals are matched by name and must already exist and be set up (time never creates a deal). **Preview** values every row at the employee's rate and lists every problem by row: unknown deal or person (no Employee payee), no Hourly Cost Rate, a tag not in its group, bad dates or hours. Nothing is saved unless the whole file checks out. Rows already imported are skipped (by external_id, or by the row's own date, employee, deal, hours and description), so uploading a longer export again only adds what's new. Then tick entries, pick the journal entry date and **Post selected**; the confirmation shows the entry by deal before anything is posted. Entries imported by mistake can be deleted until they're posted.

**API keys.** On **Settings → API keys**, admins make a key for one person: **Log and see own time** (logs and lists that person's hours only, no costs), **Shared connector** (for a tool where everyone shares one token, like Ember: logs anyone's time but must be told whose every time, sees hours only, and each entry shows "Logged via <key name>"), or **Admin** (anyone's time, costs and unbilled amounts). The key is shown once; Rekindle keeps only a fingerprint, lists keys by their first characters with when each was last used, and **Revoke** stops one at once. Time logged with a key is recorded as that person's in the audit log. Make one key per person and per tool, so each can be revoked on its own.

**The MCP connector (Ember, Claude and other AI tools).** Rekindle is an MCP server at `https://<host>/mcp`. Connect with the header `Authorization: Bearer <key>`, or, for tools that only take a URL, use the **MCP connector URL** shown with the new key (`https://<host>/mcp/<key>`; treat it like a password). Its tools: **log_time** (one entry or several; checked like an import; logs the key owner's own time unless it's an admin key), **list_time**, **list_deals**, and for admin keys **unbilled_by_deal**. Nothing logged this way is posted: it waits on **Time** for an admin to post, like an import. So "log 2.5 hours yesterday on Falcon, lender call" in Ember becomes a time entry ready to post.

**Connecting Ember.** Ember's custom connectors send one workspace-wide token, so make a **Shared connector** key named "Ember" (with the email of whoever looks after it), and add a custom connector in Ember set to **static bearer** with that key and the URL `https://<host>/mcp`. Anyone using Ember can then log time for anyone (an EA for the partners they support, say); Rekindle can't tell who in Ember is asking, so it always asks whose time it is. Ember is told to say who it's talking to, so each entry shows "Logged via Ember by Jane Doe <jane@firm.com>" (the name of the key, then who Ember says asked; Rekindle can't check the second part). Name the key **Ember**. The time API takes the same `logged_by` field. Entries are only lines in Rekindle until an admin posts them, and the deal's approver approves them before they're invoiced.

**The time API.** Other tools can send time to `POST /api/time` with `Authorization: Bearer <key>` and a JSON body: `{"source": "harvest", "entries": [{"entry_date": "2026-12-09", "employee_email": "pat@firm.com", "hours": 1.5, "deal": "Project Falcon", "description": "Lender call", "external_id": "H-123", "Class": "Private Equity"}]}`. It runs the same checks as the CSV import and answers with what was saved, what was skipped as already imported, and every problem. With a time key, `employee_email` can be left out (it's the key's owner) and can't be anyone else. Entries arrive ready to post; a person still posts them.

**Test with one bill.** Enter a test bill with a few 13190 lines across a Deal, a Fund and an Allocation deal, then:

- [ ] Billback Queue shows the lines, with no exceptions
- [ ] Set `REKINDLE_WRITE=true` in Render; **Stamp** fills Billing Type and Billback Customer on the bill; a line set by hand is untouched
- [ ] Approvals: each deal's approver approves; Invoices shows the customers as **Approved · ready** (a customer with some lines not yet approved shows **Approved lines ready** and the amount waiting, linked to their deals)
- [ ] Approvals by date: with lines on two bill dates, set **Bill date from** and **to** to one of them and approve; clear the dates and the deal shows **Partly approved**, with only the other date left to approve
- [ ] Dashboard: invoiced and collected match Campfire's invoices for one deal; no red "Couldn't read invoices" banner
- [ ] Download a draft PDF; the **Payment Information** box shows the entity's Invoice Message
- [ ] Create one invoice; it appears in Campfire with the PDF attached and one line per source line
- [ ] Invoice lines carry department, Deals, Recharge Category, Class, Billback Customer and Billback Status = Billed
- [ ] Source bill lines show Billed (a split line shows Allocated Pending Invoice until every owner is invoiced)
- [ ] The invoice's journal entry is Dr Accounts Receivable / Cr 13190
- [ ] Set every Recharge Category's account on Settings → Reclass accounts; reclass a test Expense line and check the JE (Dr expense / Cr 13190, with tags) and that the line shows Expensed
- [ ] Tick **Expensed** on the management company; on a split that includes it, check its share is on Reclass (not Invoices) and that the JE carries Billback Customer = the management company
- [ ] The bill and invoice panels show inside Campfire, and the navigation opens Rekindle already signed in
- [ ] Time (if used): import the template with two employees on a Deal and an Allocation deal; post it; the JE is Dr 13190 / Cr the recovery account with deal, Professional Time and the file's tags; the entries show on the Billback Queue as TIME-…; after approval the invoice carries them at cost and Time shows them **Billed**

**Go live.**

- [ ] Void the test invoice in Campfire and reverse the test bill
- [ ] Settings shows Connected to Campfire with nothing under "Still using the API key" (then delete `CAMPFIRE_API_KEY`)
- [ ] `REKINDLE_CAMPFIRE_WORKSPACES` set to the customer's workspace ID (shown on Settings)
- [ ] Admins added on **Settings → Admins** (or `REKINDLE_ADMINS`); each person opens Rekindle inside Campfire once and presses **Link my account** (approvers before their first approval)
- [ ] Walk the finance team through the Day-to-day guide below

## Day-to-day user guide

The finance team's routine is: clear exceptions on the Billback Queue, get deals approved, then create invoices. Invoices carry only approved lines; anything pending approval waits for a later invoice. Rekindle is under **Rekindle** in Campfire's left menu, or at its own address.

| Screen | What it shows | What you do there |
| --- | --- | --- |
| Dashboard | The firm at a glance: **Unbilled** (with line count and oldest age), **Unbilled over 90 days**, **Invoiced**, **Collected** and **Outstanding** (with the past-due part); unbilled by age (0–30, 31–60, 61–90, over 90 days since the bill date); where unbilled stands (needs setup, waiting for approval, approved, awaiting reclass); invoiced vs collected by deal; tables **By deal** and **By billback customer**. Click a deal to open its page on **Deals** | Spot old unbilled amounts and past-due invoices; filter any table and **Export CSV**; click a deal for its own dashboard |
| Billback Queue | Every line on 13190 still to be billed back or expensed, whether or not the vendor has been paid: deal, billing type, who it bills, status; a **Docs** link on each bill (**No backup** when nothing is attached) | Click a line to see its bill's documents beside its lines; fix exceptions; tick lines and **Approve selected** to approve just those; select lines and **Stamp** any the webhook missed; filter by **Bill date from** and **to**; **Review for approval** |
| Deals | Every Deals tag with its open amount, and a red count of deals needing setup. Each set-up deal opens on its dashboard: where its money stands, open lines, who pays and splits over time, unbilled by age and by category, invoices and recent activity; its setup is under **Setup & split** | Check a deal's progress and past-due invoices; click a line for its bill's documents; **Export CSV** of its open lines or invoices; set up new deals; pick each Allocation deal's own split ($ or %) or saved allocation; set approvers; **Rename or delete** a deal; **Import** deal setup and splits from a CSV file (admins) |
| Allocations | Saved allocations: owners with $ and %, splits over time, the deals using each | Create one, change its split from a date, edit, or delete one that no deal uses and that has never split an invoiced or reclassed line (admins) |
| Approvals | The run grouped by deal, with each deal's total and status, for all open lines or only the bill dates you pick | Set **Bill date from** and **to**; **Approve** or **Send back** each deal with a note, or **Approve all** the deals waiting for you; click a line count to see those lines and decide there |
| Invoices | What each billback customer owes, and its approval status: **Approved · ready**, **Approved lines ready** (some lines still pending; the amount waiting is shown and each deal links to Approvals) or **Waiting for approval** (nothing approved yet, can't be invoiced). Click a customer for the **preview**: every line, with unapproved lines marked **Pending approval**; **Total due** counts only the approved lines ticked, and **Amount pending approval** shows what isn't approved | Untick lines in the preview to leave them for a later invoice; filter by **Billing group** to invoice one group's deals at a time; download a draft PDF; tick customers, set the **Invoice date** (today by default; can be backdated) and **Create selected**; Invoice history, Retry, Re-apply tags |
| Time | Hours imported, posted and billed, with each entry's cost rate and journal entry (admins only) | **Import time** from a CSV; tick entries and **Post selected**; delete entries imported by mistake; resolve a post Rekindle couldn't confirm |
| Reclass | Expense lines, and expensed customers' shares (for example "5% for Management Co of $12,000"), waiting to move off 13190, and Reclass history | Tick lines, pick the JE date, **Reclass selected**, confirm; Retry or resolve a run that didn't finish |
| Settings | The Campfire connection, admins, reclass accounts, people linked from Campfire | Connect or disconnect; add or remove admins; unlink people (admins) |

**Seeing a bill's documents**

Click any line on the Billback Queue (anywhere except its checkbox and links) to open a pop-up: the bill's lines on the left, with the one you clicked highlighted, and the files attached to the bill in Campfire on the right (the vendor invoice, or a card receipt synced from Ramp or Brex). PDFs and images show in place; a bill with several files has a tab for each, and **Download** and **Open in a new tab** are always there. **‹ ›** (or the ← → keys) move to the previous or next bill on the queue as filtered, and Esc closes it.

A bill with nothing attached shows **No backup**, on its Docs link and in the pop-up. That's a warning only: the lines can still be approved and invoiced. Attach the receipt to the bill in Campfire and it shows the next time the pop-up opens. Rekindle reads the files from Campfire each time and doesn't keep copies (it holds recently viewed files in memory for speed); it only shows files attached to bills with a 13190 line, and only PDFs and images are displayed in place. Anything else, such as a Word or HTML file, can only be downloaded.

**Approving by bill date**

On **Approvals**, set **Bill date from** and **Bill date to** and press **Apply** (use the same day in both for a single date). The deals, line counts and totals then cover only lines with those bill dates, and so does anything you approve or send back.

- **Approve all** approves every deal shown that's waiting for you, with the total on the button. It appears when two or more are waiting. A deal whose lines changed while you were looking is skipped, and a message says how many.
- **Click a deal's line count** to see its lines on the Billback Queue, still filtered to those dates, and approve or send back from the box at the top. Afterwards you return to Approvals with the dates still set. Changing the filters on that page closes the box; click the line count again to reopen it.
- **To approve only some of a deal's lines,** tick them on the Billback Queue and press **Approve selected**.
- **Partly approved** means some of the deal's lines are approved and some aren't. The approved ones can be invoiced now.
- With no dates set, **Approve** covers all of the deal's lines that aren't approved yet.

To invoice only those dates, set the same bill dates on **Invoices**.

**A deal's dashboard**

Click a deal on the Dashboard or on **Deals** to see how its billback is going. Every amount comes from its open lines and the Campfire invoices that carry its Deals tag.

- **Where it stands:** a bar and five tiles: **Waiting for approval** (with the oldest line's age; click it for those lines on the queue), **Approved · ready** (click for Invoices), **Invoiced**, **Collected** (as a share of invoiced) and **Outstanding**, with any amount past due in red. Amounts that need setup or are waiting to be reclassed are noted under the tiles.
- **Open lines:** each line still to invoice, with its age, whether its bill has backup attached, and its stage. Click one for the bill's documents; **Export CSV** downloads them.
- **Unbilled by age** and **Unbilled by category**, side by side: what's unbilled 0–30, 31–60, 61–90 and 90+ days since the bill date (90+ in red), and the unbilled total for each recharge category.
- **Who pays:** each owner's share, and what they have unbilled, invoiced and still due. **Splits over time** lists every split with its dates, the one in force marked. **Change the split** and **Edit owners** open the setup.
- **Invoices:** every invoice carrying the deal, with Open, Paid or Past due and what's still due. **Export CSV** downloads them.
- **Recent activity:** bills on the queue, invoices created, and the latest approval or send-back with its note.
- **Setup & split**, at the bottom: who pays, owners and dates, the approver. It opens by itself for a deal that needs setup and after a save. A deal that isn't set up yet shows only its setup.

If Campfire refuses the invoice read, the dashboard says so and shows Invoiced, Collected and Outstanding as $0; the rest still works.

Inside Campfire's own records:

- **A bill** shows a **Rekindle billback** panel: each 13190 line's deal, billing type, status, who it's billed to and its invoice number. **Open in Rekindle** (header menu) opens the queue filtered to that bill.
- **An invoice** shows a **Rekindle** panel: the source bill lines behind it, the PDF, and Re-apply tags. **Rekindle PDF** (header menu) opens the PDF.

**Month-end routine**

1. Billback Queue: check Exceptions is 0. A deal tag that **needs setup** links straight to its setup. Click any bill marked **No backup** to check whether its receipt should be attached in Campfire before it's invoiced.
2. Time: import the period's hours and **Post** them, so they're approved and invoiced with the deals' expenses.
3. Click **Review for approval**; each approver approves their deals, by bill date if you prefer.
4. Invoices: create invoices for the customers you're ready to bill (each invoice carries only approved lines, and you can untick any in the preview; the confirmation page lists what's left off) and check the totals against the queue. To invoice one Billing group at a time (for example Fund deals separately from Deal deals), pick it in the **Billing group** filter first: amounts and invoices then include only that group's deals, and the rest wait for their own invoices. Set the **Invoice date** first if they should be dated earlier (for example month-end); the due date follows the customer's payment terms from that date, and the confirmation page flags a backdated date so you can check the period isn't locked.
5. Reclass: post the month's Expense lines and expensed shares (date it month-end if you close that way).
6. Check Invoice history and Reclass history are all **Complete**.
7. Dashboard: review **Unbilled over 90 days** and past-due invoices, and export the By deal table if the controller wants it for the close file.

**Fixing exceptions**

| Exception | Fix |
| --- | --- |
| No Deals tag on line | Add the Deals tag on the bill line in Campfire |
| "X" needs setup on the Deals screen | Set up the deal on Deals |
| Owners table: a new owner's **Share %** stays blank after entering its $ amount | The deal already has dated owners and the new row has no **Effective from** date, so it counts as "from the start". Enter its Effective from date (or use **Change the split**, which dates the new owners for you) |
| Deal setup: **Enter a $ amount for every owner…** | Some owners in force on the same date have $ and others only %. Give every one a $ amount, or clear the $ column to type % |
| Can't delete a saved allocation | A deal still uses it: switch those deals to Own split or another allocation first (the allocation's page lists them). Or it has split lines that were invoiced or reclassed: it's kept for the record and can't be deleted |
| **Delete deal**: "can't be deleted: transactions are booked to it" | Bills, invoices, open queue lines or Rekindle entries use the deal (the page lists them). A deal with history stays; leave it set up |
| **Delete deal**: "Rekindle couldn't check Campfire for transactions" | Campfire refused or failed the bill/invoice lookup, so Rekindle won't delete without checking. Check the app's Bills and Invoices permissions (Step 3b) and try again |
| Renamed a deal but the invoice still shows the old company name | Rename only renames the Deals tag. Rename the customer in Campfire **and** its Billback Customer tag (Tags): the PDF's "Bill to" uses the tag's name, the Campfire invoice uses the customer's |
| **Rename** fails: "Campfire didn't rename the Deals tag" | The app can't edit tags (Tags permission, Step 3b), or writing is off (REKINDLE_WRITE) |
| Owners total N%, not 100% | Correct the deal's owners or dates so they total 100% |
| Not linked to a Campfire customer (Invoices) | Link the Billback Customer tag to its customer in Campfire |
| **Import** lists a deal or company as new when it isn't | Its name doesn't match the existing one (case and spacing are ignored, other differences aren't). Fix the spelling in the file; the preview's warnings point out likely misspellings |
| **Import**: "Campfire refused part of this" | Nothing was saved in Rekindle. Whatever was already created in Campfire is listed, kept, and reused when you upload the file again. Check the app's Tags and Customers permissions (Step 3b) |
| **Import** says creating needs writing on | The file has new deals or companies. Turn writing on (`REKINDLE_WRITE`), or remove those rows |
| Time import: "no Campfire Employee or Vendor payee for …" | The person has no Employee payee, or it has no email and a different name. Add the Employee payee (or its email) in Campfire; Rekindle re-reads payees on every preview |
| Time import: "… has no Hourly Cost Rate" | The Hourly Cost Rate is blank on their Employee payee. Enter it on the Employee payee record |
| Time import: "no Class tag called …" | The value isn't a tag in that group (case and spacing are ignored). Fix the spelling, or create the tag in Campfire |
| Time import: no tag group columns in the template | Rekindle couldn't list the tag groups (Render's Logs show `tag_groups_failed`). Check the app's Tags permission; the import still works without them |
| Time: "Before time can be posted" | The recovery account, 13190's ID, the entity or the Professional Time tag isn't set. Settings → Workspace setup → Find in Campfire, or enter them there |
| Workspace setup: **Find in Campfire** finds nothing, or says it couldn't read Campfire | The app can't list tag groups or accounts (Tags, Chart of Accounts permissions), or Campfire's tag group list is somewhere Rekindle doesn't look. Check Step 3b; enter the IDs by hand meanwhile |
| MCP or time API: 401 "Unknown or revoked Rekindle API key" | Wrong key, or revoked. Make a new key on Settings → API keys |
| MCP log_time: "This key logs time for … only" | A time key tried to log someone else's hours. Log it with that person's key, or an admin key |
| Time history: **Check Campfire** | Rekindle couldn't tell whether the time JE posted. Search Campfire for the `RK-TM-…` reference; **It was posted** (with its ID) or **It wasn't posted** |
| **Import**: "That looks like an Excel file" | In Excel, use **File › Save As › CSV**, or copy the cells and paste them on the Import page |

## Troubleshooting

Most problems show as a red banner in Rekindle or a line in Render's **Logs**; match the message below. Every one of these came up during the first build.

| Symptom | Cause | Fix |
| --- | --- | --- |
| Screens say **Demo data** | Not connected and no API key | Settings → Connect Campfire, or set `CAMPFIRE_API_KEY` |
| `Can't reach the database at "dpg-…"` | Database in another region, or a partial URL | Use the database's full **Internal Database URL**, same region as the service |
| Campfire 400 "bill\_number/bill\_date… required" on stamping | Bill update sent without its header | Fixed in Rekindle (PATCH, then PUT with header); redeploy |
| Invoice product banner: **isn't a number** | The product's long ID was used | Use the product's number (for example 699767) |
| Invoice posts to deferred revenue | Product's Invoice Credit Account not set | Set it to 13190; untick Recognize Revenue and MRR |
| Campfire sign-in: "didn't say who signed in" | App lacks openid/email/profile | Add them to the app; or sign in to Rekindle first, then Connect |
| Campfire 403 on `/coa/api/v1/bill` after connecting | App has no Accounting permissions | Step 3b, then Reconnect |
| Campfire 403 on `/coa/api/tag` | The app's Tags permission doesn't reach the tags API yet (open with Campfire) | Keep `CAMPFIRE_API_KEY`; Rekindle uses it for that call |
| `url_template: … is not one of the app's allowed domains` | Host not on the app | Add `<host>` to the app's allowed domains |
| Inside Campfire it keeps asking to sign in; log `cf_ctx_rejected` | Signing secret missing or rotated | Rotate the app's signing secret into `CAMPFIRE_CONTEXT_SECRET` |
| Can't edit deals or create invoices inside Campfire after linking | Linking says who you are; it doesn't make you an admin | An admin adds your email on **Settings → Admins** |
| Inside Campfire: no Approve/Send back, no invoice checkboxes, no Stamp | The Campfire user isn't linked to a Rekindle email, so it isn't an admin or approver | Press **Link my account** and sign in once; or an admin adds `<user id>=their@email` to `REKINDLE_CAMPFIRE_USERS` |
| Link my account: "This app may not request: openid email profile" or "didn't say who you are" | Campfire isn't giving the app identity scopes | An admin opens the person's link signed in with the access token and enters their email; or `REKINDLE_CAMPFIRE_USERS` |
| Link my account: new tab shows a Firefox security error (NS_ERROR_DOM_COOP_FAILED) | The tab inherited Campfire's frame restrictions | **New tab shows a security error? → Copy link**, paste into a tab you open yourself |
| "Refused: this form was sent from another site" | A form posted from outside Rekindle | Expected for other sites; if it's Rekindle's own form, report it |
| A panel says "refused to connect" | Campfire's address isn't allowed to frame Rekindle | Add it to `REKINDLE_FRAME_ANCESTORS` |
| Invoice history: **Check Campfire** | Rekindle couldn't tell whether the invoice was created | Search Campfire for the `RK-…` reference; press **It was created** (with its ID) or **It wasn't created** |
| Invoice history: **Created · PDF not attached** | A later step failed | **Retry**; it never creates a second invoice |
| Dashboard: red banner **Couldn't read invoices from Campfire**; Invoiced and Collected show $0 | The app can't read invoices (Render's Logs show `dashboard_invoices_failed`) | Give the app Accounting → Invoices (Step 3b), then Reconnect; the unbilled side still works meanwhile |
| Dashboard: an invoice made by hand isn't counted | Its lines have no Deals tag | Add the Deals tag to the invoice lines in Campfire; the dashboard refreshes within 2 minutes |
| No **Payment Information** box on the PDF | The entity's Invoice Message is blank, or Campfire refused Rekindle's read of the entity (Render's Logs show `entity_message_failed`) | Fill in Invoice Message on the entity; for a refusal, check the app's permissions (Step 3b) and Settings → fallbacks. The invoice is created either way |
| An invoice is due the day it's dated, with no terms | Its Campfire customer has no payment terms | Set **Terms** on the customer in Campfire (Settings → Payees → Edit → Show Additional Information). Later invoices follow them; for one already issued, change the terms and due date on the invoice in Campfire |
| Invoice lines missing tags | Invoice made before tags were sent, or Campfire dropped them | **Re-apply tags** on the run or the invoice panel |
| New bills don't stamp on their own | Webhook missing, or writing off | Step 3g; `REKINDLE_WRITE=true`; or Stamp from the queue |
| New deal: "Campfire refused part of this" | The app can't create tags or customers yet | Keep `CAMPFIRE_API_KEY` (Rekindle uses it for refused calls); try again: anything already created is reused |
| The management company shows on Invoices | Its Campfire customer doesn't have the **Expensed** box ticked, or its Billback Customer tag isn't linked to that customer. Tick the box (Rekindle picks it up within 5 minutes); in the owners dropdown expensed customers show "(expensed)" |
| A split line stays Allocated Pending Invoice after its invoices | Its expensed share hasn't been reclassed yet. Post it on Reclass; the line then becomes Billed |
| Reclass: "No expense account for <category>" | That Recharge Category has no account | Settings → Reclass accounts |
| Reclass: Campfire 403 on `/coa/api/journal_entry` | The app lacks Journal Entries: Write | Step 3b, then Reconnect (the API key covers it meanwhile) |
| Invoice or journal entry links open the wrong site or a "not found" page | The customer's Campfire isn't at app.meetcampfire.com | Set `CAMPFIRE_APP_URL` on Render to the address in their browser bar when they're in Campfire (e.g. `https://app.meetcampfire.com`) |
| Inside Campfire, clicking an invoice or journal entry number does nothing | Campfire's frame blocks links that change the Campfire page | Open the same screen on Rekindle's own site (links open in a new tab there), and report it so the links can be switched to open a new tab |
| Invoices: **Not linked to a Campfire customer** | The Billback Customer tag has no customer attached, and no Campfire customer has exactly the same name (Rekindle matches by name when the link is missing) | Rename the customer or the tag so the names match, or attach the customer to the tag in Campfire's tag settings |
| Document pop-up: **Couldn't load the documents**, or Render's Logs show `review_file_failed` with a Campfire 401 or 403 on `/ca/api/file/…` | The app's token isn't allowed to download files | Check the app's Bills and Journal Entries permissions (Step 3b) and Reconnect; keep `CAMPFIRE_API_KEY` meanwhile. Campfire's file download endpoint isn't yet confirmed as supported for apps |
| Docs links never say **No backup**; the pop-up shows **📎 Checking…** | Campfire's bill list doesn't include each bill's attachments, so Rekindle only finds out when the pop-up opens | Expected; the pop-up still shows the files and the warning |
| Document pop-up: **Couldn't show this PDF here** | Rekindle draws PDFs itself (Chrome won't run its own PDF viewer inside Campfire's frame), and this file is damaged, password-protected or unusual | **Open in a new tab** or **Download** it |
| Inside Campfire on Firefox, Rekindle keeps asking you to sign in (the admin token page) | Firefox keeps Rekindle's sign-in cookie out of Campfire's frame, so Rekindle forgets you once Campfire's short-lived sign-in expires | Use Chrome or Edge for Campfire, or allow cookies for Rekindle's address in Firefox's settings |
| Document pop-up: "can't be shown here" | The file isn't a PDF or image (for example a Word or HTML file) | **Download** it, or open the bill in Campfire |
| Document pop-up: "too large to preview" | The file is over 25 MB | **Download** it |
| First page takes a minute | Free Render plan was asleep | Normal on free; use a paid instance |

## Reference

**Environment variables** (Render → the service → Environment). Secrets go only here.

| Variable | Required | What it does |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Postgres Internal Database URL |
| `SESSION_SECRET` | Yes (generated) | Signs sign-in cookies; also encrypts the stored Campfire tokens, so changing it means reconnecting |
| `REKINDLE_ADMIN_TOKEN` | Yes (generated) | Admin sign-in and machine endpoints |
| `CAMPFIRE_CLIENT_ID`, `CAMPFIRE_CLIENT_SECRET` | Yes | The Campfire app |
| `CAMPFIRE_CONTEXT_SECRET` | Yes | The app's signing secret; signs people in from inside Campfire |
| `CAMPFIRE_WEBHOOK_SECRET` | Yes | The bill webhook's signing token |
| `REKINDLE_INVOICE_PRODUCT_ID` | Yes | The Reimbursable Item product's number |
| `REKINDLE_WRITE` | To go live | `true` lets Rekindle write to Campfire |
| `REKINDLE_ADMINS` | First admin | Admin emails and `campfire:<user id>` entries |
| `REKINDLE_ALLOWED_DOMAIN`, `REKINDLE_ALLOWED_EMAILS` | Yes | Who may sign in with Google or Campfire |
| `REKINDLE_CAMPFIRE_USERS` | Optional | Pre-links Campfire user IDs to emails (`1234=jane@firm.com, …`); people can also link themselves with **Link my account** |
| `REKINDLE_CAMPFIRE_WORKSPACES` | Recommended | Campfire workspace IDs allowed to sign in from inside Campfire |
| `CAMPFIRE_API_KEY` | Fallback | Used only for calls the app is refused; delete once Settings lists none |
| `CAMPFIRE_OAUTH_SCOPES` | Optional | Scopes to request; blank = the app's allowed scopes |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional | Google sign-in |
| `REKINDLE_CAMPFIRE_SIGNIN` | Optional | `true` shows **Sign in with Campfire**; leave off until Campfire lets apps request openid, email, profile |
| `REKINDLE_FRAME_ANCESTORS` | Optional | Sites allowed to show Rekindle in a frame (default: Campfire) |
| `CAMPFIRE_APP_URL` | Optional | Campfire's web address for links to invoices and journal entries; default `https://app.meetcampfire.com` |
| `REKINDLE_DEMO` | Optional | `true` shows the test bill instead of live data |
| `REKINDLE_TIME_RECOVERY_ACCOUNT_ID`, `REKINDLE_TIME_CATEGORY_TAG_ID`, `REKINDLE_UNBILLED_ACCOUNT_ID`, `REKINDLE_TIME_ENTITY_ID` | Optional | Time settings as Render variables; Settings → Workspace setup is the usual place and wins |

**Addresses on the Rekindle service**

| Path | What it is |
| --- | --- |
| `/health` | Is it up, is the database connected, is writing on |
| `/connect/campfire` | The app's Connect URL |
| `/auth/campfire/callback` | The app's Redirect URI |
| `/campfire/manage` | The app's Manage URL |
| `/campfire/panel/bill/<id>`, `/campfire/panel/invoice/<id>` | Panels inside Campfire |
| `/webhooks/campfire` | Bill webhook |
| `/review`, `/review/attachments`, `/review/file` | A bill's documents: the pop-up's no-script page, its file list, and the files themselves (signed-in users; only files on bills and journal entries with a 13190 line) |
| `/deals/import`, `/deals/import/template.csv` | Import deal setup and splits from a CSV file, and its template (admins) |
| `/time`, `/time/import`, `/time/import/template.csv` | Time entries, the time import and its template (admins) |
| `POST /api/time` | Time entries as JSON from other tools (personal API key) |
| `POST /mcp`, `POST /mcp/<key>` | The MCP connector (personal API key) |

**Test workspace IDs** (David Silver - Rekindle, entity 57560), as a worked example for `config/rekindle.json`: tag groups Deals 46588, Recharge Category 46589, Billback Status 46610, Billback Customer 46612, Class 47704; Billback Status Pending 1027943, Allocated Pending Invoice 1027946, Billed 1027947; account 13190 = 1484989; Reimbursable Item product 699767. A new customer's IDs will differ.
