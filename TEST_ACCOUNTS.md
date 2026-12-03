# Test accounts (local development only)

Each password is the same as the username. Choose the matching role in
"Sign in as" on the login page.

| Sign in as | Username | Password | Lands on |
|---|---|---|---|
| Admin | `admintest` | `admintest` | `/admin` (BAC Secretariat) |
| End User | `endusertest` | `endusertest` | `/enduser` |
| Supplier | `suppliertest` | `suppliertest` | `/supplier` |
| Supplier | `expiredtest` | `expiredtest` | `/supplier` (Expired Permit Demo Supplies: Mayor's Permit expired, excluded from new RFQs) |
| Supplier | `expiringtest` | `expiringtest` | `/supplier` (Expiring Soon Demo Trading: Tax Clearance expires within 30 days) |

The supplier account was called `emailtest` before. Running the seed command
renames an existing `emailtest` account to `suppliertest`, keeping its linked
supplier, and sets its password to `suppliertest`.

Create the accounts, or reset their passwords, with:

```
cd backend
python manage.py seed_test_accounts
```

`admintest` has no email address, so it receives no BAC activity emails
(new PRs, supplier registrations, quotations, completed RFQs). To test them,
sign in as `admintest` and add an address under **My profile**. Use a
different address from the one eProcure sends from: Gmail files a message an
account sends to itself under Sent, not the Inbox.

The command is safe to re-run. It only resets these accounts' passwords and
reactivates them; the two expiry demo suppliers also get their document dates
reset (counted from today), so the expired and expiring states hold. If no supplier is linked to `suppliertest`, it
creates an approved demo supplier with verified documents. It refuses to run
when `DEBUG` is off.

Do not create these accounts on the deployed (Render) database: anyone who
reads this file could sign in.

## Demo suppliers for the Suppliers list

The bulk demo suppliers (email ending in `@demo-vendors.test`, name ending in
`(Demo)`) get realistic verified documents, and a few of them one attention
state each, from a separate command that creates no accounts or passwords:

    python manage.py seed_demo_suppliers --dry-run   # list what it would change
    python manage.py seed_demo_suppliers

It never touches any other supplier, is safe to re-run (no duplicates; dates
are counted from today) and, unlike `seed_test_accounts`, may be run on the
deployed database.
