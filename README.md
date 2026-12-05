# eProcure

eProcure is an intelligent decision-support and procurement system built for
a state university's Bids and Awards Committee (BAC). It digitizes the
Purchase Request (PR) workflow - from PR upload and data extraction, through
category-based supplier matching, to Request for Quotation (RFQ) generation
and supplier response - replacing a mostly paper-and-email process with a
single system BAC staff, requesting offices, and vendors all use.

**Stack:** Django + MySQL (backend/API), React + Vite (frontend).

**Roles.** The system has three user roles, matching the use case diagram in
the capstone proposal:

- **Admin (BAC Secretariat)** - reviews and manages Purchase Requests,
  verifies and approves suppliers, generates and sends RFQs, and configures
  system-wide settings (PR numbering format, email notifications).
- **Supplier / Vendor** - registers with eligibility documents, sees
  procurement opportunities matched to their registered categories, and
  submits quotations against RFQs.
- **End User / Buyer** - staff in a requesting office who upload Purchase
  Requests and track their status through review, matching, and approval.

Admin and End User accounts manage their own name, email, unit/office and
password under **My profile**; suppliers manage their company details under
**Profile** in the supplier portal.

## Local setup - backend

> **There are two `requirements.txt` files in this repo.** The one at the
> project root is an orphaned stub left over from early setup and is
> missing most of what the app actually needs. The real one is
> **`backend/requirements.txt`** - always `cd backend` first, or you'll
> install the wrong dependency set and nothing will work.

1. Create and activate a virtual environment **at the repo root** (this
   matches where the `npm run start-backend*` scripts in `package.json`
   expect to find it), then `cd` into `backend/` before installing so you
   install from the right `requirements.txt`:

   ```bash
   python -m venv .venv

   # Windows
   .venv\Scripts\activate
   # macOS/Linux
   source .venv/bin/activate

   cd backend
   pip install -r requirements.txt
   ```

2. Copy `backend/.env.example` to `backend/.env` and fill in the values you
   need (see [Environment variables](#environment-variables) below - for a
   quick start you can leave most of it at its defaults).

3. Apply database migrations:

   ```bash
   python manage.py migrate
   ```

   By default the app runs on **SQLite** with no extra setup - `manage.py
   migrate` creates `backend/db.sqlite3` automatically. This is controlled
   by `DJANGO_USE_SQLITE` in `backend/eprocure/settings.py`, which defaults
   to `1` (true). You do **not** need MySQL or Railway installed just to run
   the app locally; MySQL is only used in `DJANGO_USE_SQLITE=0` mode
   (typically for a closer-to-production setup, or deployment).

4. Start the backend:

   ```bash
   python manage.py runserver 8000
   ```

   (The project's `package.json` also exposes this as `npm run
   start-backend` from the repo root, if you'd rather not activate the venv
   manually - see `start-backend:win` / `start-backend:unix` for the exact
   commands it runs.)

5. **Get an admin account.** A fresh database has no users at all, and the
   `/api/register/` endpoint itself requires an admin session to call (it's
   how an admin creates other accounts) - so the very first admin has to be
   created directly, once, via the Django shell. The `admin`/`buyer`/
   `supplier` roles themselves are seeded automatically by migration
   `0012_seed_default_roles`, so once you've run `migrate`, this will work:

   ```bash
   python manage.py shell
   ```

   ```python
   from api.models import Role, User
   from api.views import hash_password

   User.objects.create(
       username='admin',
       password_hash=hash_password('changeme'),
       full_name='BAC Secretariat',
       email='bac@example.edu',  # where BAC activity emails go
       role=Role.objects.get(name='admin'),
       is_active=True,
   )
   ```

   Log in with that username/password from the frontend's login screen
   (selecting the Admin role). From there, that account can create further
   admin/buyer/supplier accounts normally through the UI, and change its own
   email and password under **My profile**.

   For local testing you can instead create the three test accounts with
   `python manage.py seed_test_accounts` - see
   [`TEST_ACCOUNTS.md`](TEST_ACCOUNTS.md).

## Local setup - frontend

From the repo root (not `backend/`):

```bash
npm install
npm run dev
```

This starts the Vite dev server at `http://localhost:5173`. Check
`package.json` for the full script list (`build`, `preview`, `lint`, plus
the `start-backend*` helpers mentioned above).

The frontend needs the backend running to do anything useful. Out of the
box, the two are already configured to talk to each other: the frontend
defaults to calling the backend at `http://127.0.0.1:8000`, and the
backend's default `FRONTEND_ORIGIN` (see below) already allows
`http://localhost:5173`. If you run the backend on a different port or
host, set `VITE_API_BASE_URL` in a `.env` file at the repo root to match,
and add your frontend's origin to `FRONTEND_ORIGIN` in `backend/.env` - a
mismatch here is the most common cause of login/session requests silently
failing in the browser.

## Environment variables

All backend variables are documented with inline comments in
[`backend/.env.example`](backend/.env.example) - copy it to `backend/.env`
to get started. Summary:

| Variable | Purpose | If left unset |
|---|---|---|
| `DJANGO_SECRET_KEY` | Session/crypto signing key | Falls back to an insecure default - fine for local dev only |
| `DJANGO_DEBUG` | Enables Django's debug error pages | Defaults to `True` (on) |
| `DJANGO_ALLOWED_HOSTS` | Hostnames Django will serve | Defaults to `127.0.0.1,localhost` |
| `DJANGO_USE_SQLITE` | Use SQLite instead of MySQL | Defaults to `1` (SQLite, no DB setup needed) |
| `DB_NAME` / `DB_USER` / `DB_PASSWORD` / `DB_HOST` / `DB_PORT` | MySQL connection details | Ignored entirely unless `DJANGO_USE_SQLITE=0` |
| `EMAIL_BACKEND` / `EMAIL_HOST` / `EMAIL_HOST_USER` / `EMAIL_HOST_PASSWORD` / `EMAIL_PORT` / `EMAIL_USE_TLS` / `DEFAULT_FROM_EMAIL` | SMTP settings for every email: RFQ dispatch, PR status updates, BAC activity alerts, supplier approval, and account setup / password reset | Defaults to Django's console backend - emails print to the terminal instead of actually sending, nothing breaks |
| `FRONTEND_ORIGIN` | Origin(s) allowed to make credentialed (cookie) requests | Defaults to `http://localhost:5173,http://127.0.0.1:5173` |
| `SESSION_COOKIE_SAMESITE` / `SESSION_COOKIE_SECURE` | Cross-site session cookie behavior | Default to `None` / `true`, which is required for the frontend and backend on different hostnames (true even for `localhost` vs `127.0.0.1` locally) |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_REGION` | Credentials for AWS Textract, which powers PR upload OCR extraction | **PR upload will fail without these.** Worse, on the main upload endpoint this currently surfaces as an unhandled server error rather than a clean message - see Known limitations |

## Key features

- **Vendor registration & eligibility verification.** Suppliers register
  with their business details, the categories of goods/services they
  offer, and required compliance documents. BAC Secretariat reviews each
  registration and its documents before the supplier is marked eligible to
  receive RFQs. After approval, **any change a supplier makes to their
  profile** (a field, their categories, or a resubmitted document) sends
  the account back to Pending Review until the BAC approves it again; every
  change is kept in the supplier's Change Log. Suppliers waiting on the BAC
  are listed first under Suppliers and counted on its tab.
- **PR upload with OCR extraction.** Requesting-office staff upload a scanned
  or digital Purchase Request; the system extracts the header details, line
  items, and signatories automatically instead of requiring manual
  re-typing. PR numbers are generated using an **admin-configurable
  format** (prefix, date segments, running-sequence digits, and reset
  schedule) rather than a hardcoded scheme.
- **Category-based supplier matching.** Once a PR's line items are
  categorized, the system automatically groups them and matches each group
  against suppliers who are registered for that category, approved, and
  have every required compliance document verified - no manual searching
  required.
- **RFQ generation & email dispatch.** BAC can generate a Request for
  Quotation per matched supplier group directly from a PR and send it by
  email; suppliers respond with quotations through their own portal, where
  the RFQs tab counts the RFQs still waiting for their response.
- **Mode of procurement checks.** Issuing an RFQ under Small Value
  Procurement is blocked when the PR's ABC is above the ₱2M ceiling, and
  flagged as **possible contract splitting** when other PRs from the same
  office, for the same category, already issued under SVP in the same
  calendar year bring the combined amount over the ceiling. A flagged RFQ
  can still be issued with a written BAC justification. Under RFQs and
  responses, flagged RFQs (and the earlier PRs counted in the flag) are
  marked, can be filtered with **Possible Splitting**, and are listed in the
  CSV export.
- **PR status email notifications.** Buyers are notified by email as their
  PR moves through review, matching, approval, or rejection. This is
  **admin-configurable per status** - each transition's email can be
  toggled independently, and there's a separate switch to mute the
  automatic status-change emails that fire while BAC is actively
  re-categorizing a PR's items (an explicit status change always still
  notifies, regardless of that switch).
- **BAC activity email notifications.** Every active admin account with an
  email address is emailed when an End User submits a PR, a supplier
  registers, a supplier changes their profile, a supplier submits a
  quotation, or a supplier uploads a completed RFQ. Each alert can be
  turned off separately.
- **Admin reporting dashboard.** A summary view of PR and RFQ activity -
  status breakdowns, monthly PR volume, RFQ response rates - with CSV
  export of suppliers and Purchase Requests, filterable by status,
  category, and date range.

## Admin settings

Two configuration pages live under **Settings** in the admin navigation:

- **PR numbering** - controls the PR number format described above
  (prefix, date granularity, digit count, reset schedule).
- **Email notifications** - two panels:
  - **End User Status Emails** - which PR status changes email the End
    User, the master on/off switch, and the "mute automatic transitions"
    option described above.
  - **BAC Secretariat Emails** - which activities email the BAC, with a
    master switch. It warns when no active admin account has an email
    address; add one under **My profile**.

Both exist so BAC Secretariat can adjust these behaviors themselves without
a code change - worth knowing about before testing the system, since they
change how the PR/RFQ flow behaves.

## Deployment notes

The live setup is a Vercel frontend, a Render backend (free plan) and a
Railway MySQL database. The dashboard settings below are configured by hand;
only `vercel.json` and `backend/Procfile` are committed.

- **Frontend - Vercel.** A standard Vite project (`npm run build`, output
  `dist/`). `vercel.json` sends every path to `index.html` so refreshing a
  page or following an emailed link does not 404. It also forwards `/api/*`
  to the Render backend, so set `VITE_API_BASE_URL` to the **Vercel URL
  itself** (e.g. `https://e-procurement-opal.vercel.app`, no trailing slash),
  not the Render URL. The browser then sees the session cookie as the
  frontend's own; a cookie set straight by `onrender.com` is a third-party
  cookie, which Safari (every iPhone browser), Firefox, Brave and private
  windows block, so login would not stick there. Vite bakes the value in at
  build time, so redeploy after changing it. If the backend URL changes,
  update it in `vercel.json` too. Local development is unaffected.
- **Backend - Render.** Root directory `backend/`, build command
  `pip install -r requirements.txt`, start command
  `python manage.py migrate && gunicorn eprocure.wsgi --bind 0.0.0.0:$PORT`
  (Render ignores the Procfile). Set the variables from
  `backend/.env.example`, with `DJANGO_DEBUG=False`, `DJANGO_USE_SQLITE=0`,
  `DJANGO_ALLOWED_HOSTS` set to the Render hostname and `FRONTEND_ORIGIN` set
  to the Vercel URL with no trailing slash.
- **Database - Railway MySQL.** Use the public TCP proxy host and port (from
  `MYSQL_PUBLIC_URL`), not `mysql.railway.internal`, and keep the database in
  the same region as the backend: across continents the proxy was slow
  enough to drop connections mid-handshake.
- **Uploads - S3.** Render's free plan wipes the disk on redeploy and sleep.
  Set `AWS_STORAGE_BUCKET_NAME` (and `AWS_S3_REGION` if the bucket is not in
  `AWS_REGION`) to keep every upload in S3 as well; see
  `backend/api/file_store.py`.
- **Email.** Render's free plan is understood to block outgoing SMTP (not yet
  tested here), so Gmail sending likely needs a
  paid instance; until then `EMAIL_BACKEND` stays on the console backend and
  emails appear in Render's log.

## Known limitations

- **No CSRF token protection beyond the session cookie.** State-changing
  API endpoints are decorated `@csrf_exempt` throughout `backend/api/views.py`;
  authentication and authorization rely on the session cookie and
  server-side role checks alone, not a CSRF token.
- **Supplier matching is rule-based, not machine learning.** A supplier is
  "matched" to a PR category when it's registered for that category,
  approved, and has its required documents verified - deliberately, not as
  a placeholder for a future ML model.
- **No mobile app.** eProcure is a responsive web application only.
- **No payment or financial transaction processing.** The system covers
  the procurement workflow (PR → matching → RFQ → quotation); it does not
  handle actual payment or disbursement.
- **No evaluation, award or purchase order.** eProcure ends once suppliers'
  quotations are in. The BAC evaluates them, awards the contract and issues
  the purchase order outside the system.
