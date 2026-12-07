# Gnanova School OS — Fee Collection & Governance ERP

AI-powered School Finance, Operations & Compliance Control Plane built with **React 18**, **TypeScript**, **Tailwind CSS**, **Supabase Direct (Auth, PostgreSQL, RLS, `pg_net`, Realtime)**, and **n8n Workflows (`WF01`–`WF07`)**.

---

## Architecture

```mermaid
flowchart LR
    UI["React + TypeScript SPA<br/>(4-Role RBAC + Realtime)"] -->|"Supabase Auth & RLS Reads/Writes"| SB["Supabase PostgreSQL<br/>(schools, students, invoices, reconciliations, approvals)"]
    UI -->|"Insert PENDING row<br/>(_actor_role in payload)"| WR["public.workflow_runs"]
    WR -->|"trg_enforce_workflow_rbac (_verified_role)<br/>+ pg_net DB Trigger"| N8N["n8n Workflows<br/>(WF01–WF07)"]
    N8N -->|"Postgres RPCs + AI Match<br/>+ Update status/result_payload"| SB
    SB -->|"postgres_changes<br/>Realtime WebSocket"| UI
```

- **Zero Direct Browser-to-n8n Calls:** The frontend never embeds `n8n` webhook URLs or API secrets. Actions insert into `public.workflow_runs`, where PostgreSQL (`trg_enforce_workflow_rbac`) resolves the user's verified role server-side (`resolve_actor_role`), stamps `_verified_role`, and dispatches asynchronously via `pg_net`.
- **Dual-Approval Governance (`>= ₹25,000` / Exceptions):** Maker-checker table `public.financial_approval_requests` enforces that `FINANCE_MANAGER` cannot self-approve high-value overrides, waivers, refunds, or adjustments (`PRINCIPAL` authorization required via `trg_dual_approval_maker_checker`).
- **Immutable Audit Trail:** `trg_immutable_audit_logs` prevents `UPDATE` and `DELETE` on `public.audit_logs`.

---

## Quick Start (Client Setup)

1. **Install dependencies:**

   ```powershell
   npm install
   ```

2. **Database Setup (Supabase SQL Editor):**
   Run the SQL migrations in chronological order inside your Supabase project's **SQL Editor**:
   - `supabase/migrations/20261206_production_scalability_hardening.sql`
   - `supabase/migrations/20261207_4role_erp_rbac_hardening.sql`

3. **Configure `.env` (copy from `.env.example`):**

   ```env
   VITE_SUPABASE_URL=https://your-project-ref.supabase.co
   VITE_SUPABASE_ANON_KEY=your-supabase-publishable-or-anon-key
   VITE_DEFAULT_SCHOOL_ID=00000000-0000-0000-0000-000000000001
   VITE_DEMO_EMAIL=principal@gnanovademo.edu.in
   VITE_DEMO_PASSWORD=replace-with-demo-password
   VITE_WORKFLOW_DISPATCH_MODE=trigger
   VITE_USE_MOCKS=false
   ```

4. **Managed Backend / n8n Engine:**
   Automation workflows (`WF01`–`WF07`) run privately on the managed n8n backend triggered securely by Supabase `pg_net` (`trg_dispatch_workflow_to_n8n`). Workflow templates are not shipped in this client frontend repository.

5. **Run development server & checks:**

   ```powershell
   npm run dev
   npm run typecheck
   node scripts/verify-rbac-matrix.mjs
   npm run build
   ```

6. **Run end-to-end verification (requires `.env` + applied SQL migrations):**

   ```powershell
   node scripts/e2e-verify.mjs
   ```

---

## 4-Role Indian School ERP RBAC Matrix

| Capability / Domain | `PRINCIPAL` | `FINANCE_MANAGER` | `SCHOOL_ADMIN` | `SYSTEM_ADMIN` |
| :--- | :---: | :---: | :---: | :---: |
| **Role Meaning** | Management Oversight & Exception Approval | Accounts, Reconciliation & Routine Reminders | Admissions, Students & Consent | IT Operations & Workflow Recovery |
| Landing Route | `/dashboard` | `/dashboard` | `/dashboard` | `/workflows` |
| Students, Parents & Consent CRUD | Read Only | Read Only | **Full (`students.*`, `consent.manage`)** | Hidden / Blocked |
| Fee & Student CSV (`WF01`) | View Only | **Allowed** | **Allowed** | Hidden / Blocked |
| Bank Statement Import (`WF02`) | Hidden / Blocked | **Allowed** | Hidden / Blocked | Hidden / Blocked |
| Reconciliation Centre & Posting (`WF05`) | Summary + `≥ ₹25,000` / Dual-Approval Override | **Full (`payments.reconcile`, `< ₹25k` post)** | Hidden / Blocked | Hidden / Blocked |
| Waivers, Refunds & Adjustments | **Approve (`payments.adjust`, `payments.refund`)** | Submit Dual-Approval Request | Blocked | Blocked |
| Reminders (`WF04` Preview/Prepare) | Preview Summary Only | **Prepare & Preview** | **Prepare & Preview** | Hidden / Blocked |
| Reminders (`WF04` Approve & Dispatch) | **Escalated Campaigns Only** | **Owns Routine Campaigns** | Hidden / Blocked | Hidden / Blocked |
| Financial / Operational Reports | **Financial + Operational** | **Financial + Operational** | Operational View Only | Hidden / Blocked |
| Audit Trail (`/audit-trail`) | **Full Read-Only** | Financial Events Only | Hidden / Blocked | Technical & Exception Logs Only |
| Workflow Monitor & Recovery | Monitor Only | Monitor Only | Hidden / Blocked | **Monitor + `workflows.retry` (`FAILED` only) + Config** |

---

## Key Repository Contents

- `src/` — React 18 + TypeScript ERP frontend (`src/lib/rbac.ts`, `src/api/endpoints.ts`, `src/pages/`)
- `supabase/migrations/` — Idempotent PostgreSQL hardening, 27-permission RBAC, dual-approval, immutability triggers & RLS
- `public/samples/` — Built-in demo CSV datasets (`demo-fee-import.csv`, `demo-bank-statement.csv`)
- `scripts/verify-rbac-matrix.mjs` & `scripts/e2e-verify.mjs` — Automated permission & E2E suites
- `CLIENT_APPLICATION_GUIDE.md` — Complete client onboarding, screen reference, and walkthrough guide
