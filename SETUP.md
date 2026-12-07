# Gnanova School OS — Client Setup Guide

Follow these steps to download, connect, and run **Gnanova School OS** cleanly in under 5 minutes.

---

## Prerequisites

- **Node.js** `v18+` (recommended `v20 LTS`) and **npm**
- **Git** (`git --version`)
- Connection credentials provided by your administrator (or your own Supabase project)

---

## Step 1: Clone the Repository & Install Dependencies

```bash
git clone https://github.com/MANASAPADAVALA143/schoolos.git
cd schoolos
npm install
```

---

## Step 2: Configure Environment Variables (`.env`)

Create a `.env` file in the root project folder (copy `.env.example` and fill in the values shared with you):

```env
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-publishable-or-anon-key
VITE_DEFAULT_SCHOOL_ID=00000000-0000-0000-0000-000000000001
VITE_DEMO_EMAIL=your-login-email@school.edu.in
VITE_DEMO_PASSWORD=your-assigned-password
VITE_WORKFLOW_DISPATCH_MODE=trigger
VITE_USE_MOCKS=false
```

> **Security Note:** Never add service-role or database secret keys (`sb_secret_*`) to frontend `.env` files. Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` belong in the web client.

---

## Step 3: Start & Use the Application

### Local Run (Development)

```bash
npm run dev
```

Open **[http://localhost:5173](http://localhost:5173)** in Chrome or Edge.

### Production Hosting (Vercel / Netlify / Cloudflare Pages)

- **Build Command:** `npm run build`
- **Publish Directory:** `dist`
- **Environment Variables:** Add all `VITE_*` variables from Step 2 in your hosting provider's dashboard.

---

## Step 4: Database Setup (Only If Using Your Own New Supabase Project)

*Skip this step if your administrator already gave you live workspace credentials.*

If setting up a brand-new Supabase database from scratch:

1. Open **Supabase Dashboard → SQL Editor** and execute the migrations in order:
   1. `supabase/migrations/20261206_production_scalability_hardening.sql`
   2. `supabase/migrations/20261207_4role_erp_rbac_hardening.sql`
   3. `supabase/migrations/20261207_n8n_webhook_dispatcher_setup.sql` *(replace placeholder webhook base URL & secret before running)*
2. In **Authentication → Users**, create staff login accounts and link their `user_id` + `role` in `public.school_members`:
   - `PRINCIPAL`
   - `FINANCE_MANAGER`
   - `SCHOOL_ADMIN`
   - `SYSTEM_ADMIN`
3. Enable **Database Replication / Realtime** on: `workflow_runs`, `audit_logs`, `reconciliations`, `fee_invoices`, `payments`, and `reminders`.

---

## Step 5: Signing In & Role Capabilities

Sign in on `/login` using your assigned email and password:

| Role | Primary Workspace | What They Can Do |
| :--- | :--- | :--- |
| **`PRINCIPAL`** | `/dashboard` | Executive KPIs, Financial Reports (`WF06`), High-Value (`≥ ₹25,000`) & Dual Approvals, Escalated `WF04` Campaigns, Full Read-Only Audit Trail |
| **`FINANCE_MANAGER`** | `/dashboard` | Fee CSV Import (`WF01`), Bank Statement Import (`WF02`), Payment Reconciliation & Posting (`WF05`), Routine `WF04` Reminders (`Approve` & `Dispatch`), Financial Reports (`WF06`), Financial Audit Trail |
| **`SCHOOL_ADMIN`** | `/dashboard` | Admissions, Student/Parent Records & Consent (`students.*`, `consent.manage`), Onboarding Fee CSV (`WF01`), Prepare & Preview `WF04` Reminders |
| **`SYSTEM_ADMIN`** | `/workflows` | Monitor `WF01`–`WF07` executions, Retry `FAILED` workflow runs, Run Exception Scan (`WF07`), View Technical Execution Logs |

### Built-In Sample CSV Files (For Testing)

- Fee & Student Import (`WF01`): `public/samples/demo-fee-import.csv`
- Bank Statement Import (`WF02`): `public/samples/demo-bank-statement.csv`

---

## Troubleshooting

| Issue | Quick Fix |
| :--- | :--- |
| **Blank screen or Supabase config error** | Verify `.env` exists in the project root with valid `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then restart `npm run dev`. |
| **Workflow stays `PENDING`** | Confirm `VITE_WORKFLOW_DISPATCH_MODE=trigger` and `VITE_USE_MOCKS=false` in `.env`, and ensure your backend n8n/Supabase trigger is active. |
| **`Access Denied` toast when opening a page** | Your active role does not permit that module (e.g. `PRINCIPAL` / `SCHOOL_ADMIN` cannot access Bank Import; `SYSTEM_ADMIN` cannot view student/financial pages). |
