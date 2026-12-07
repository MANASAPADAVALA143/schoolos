# Gnanova School OS — Complete Application Architecture, Role Flows & Client Guide

**System:** Gnanova School OS — School Fee Management & Governance ERP  
**Stack:** React 18 + TypeScript + Tailwind CSS + Supabase Direct (Auth, PostgreSQL, RLS, `pg_net`, Realtime) + n8n Workflows (`WF01`–`WF07`)  
**Default Workspace:** `Gnanova International Academy` (`00000000-0000-0000-0000-000000000001`, Academic Year `2026-27`)

---

## 1. Core Architecture & Security Principles

1. **Zero Direct Browser-to-n8n Calls:** Browser code never calls `n8n` webhook URLs or stores secret API keys. Every workflow trigger inserts a `PENDING` row into `public.workflow_runs`. PostgreSQL resolves the caller's verified role server-side (`resolve_actor_role`), stamps `_verified_role`, enforces DB rules (`trg_enforce_workflow_rbac`), and triggers n8n via `pg_net`.
2. **Realistic 4-Role Indian School Separation of Duties:**
   - **`PRINCIPAL`** *(Management Head)*: Executive dashboards, financial/operational reports, high-value approvals (`≥ ₹25,000`), fee waivers/refunds/adjustments, escalated reminder campaigns, and full read-only audit trail. Cannot routinely import CSVs/bank statements or dispatch routine reminders.
   - **`FINANCE_MANAGER`** *(Chief Accountant / Fee Head)*: Fee & bank CSV imports (`WF01`, `WF02`), ledger reconciliation & ordinary payment posting (`WF05`), **owns routine fee reminder approvals & dispatch (`WF04`)**, financial reports (`WF06`), and financial audit inspection. Submits high-value exceptions/waivers to the Principal dual-approval queue; cannot delete audit logs or manage system credentials.
   - **`SCHOOL_ADMIN`** *(Office & Admissions Coordinator)*: Student admission onboarding, class/section records, parent contact maintenance, consent management (`consent.manage`), `WF01` onboarding CSV, and staging `WF04` reminder previews. Blocked from banking (`WF02`), reconciliation (`WF05`), financial approvals, independent reminder dispatch, workflow retries, and audit logs.
   - **`SYSTEM_ADMIN`** *(ERP / IT Administrator)*: Technical health, workflow monitoring (`WF01`–`WF07`), investigating failures, retrying `FAILED` runs (`workflows.retry` with `_system_retry`), technical execution audit logs, and integration settings. Strictly blocked from student/parent PII, financial dashboards, payment posting, and reminder dispatch.
3. **Human-in-the-Loop Financial & Communication Safety:**
   - Uncertain bank credits (`POSSIBLE_MATCH` / `UNMATCHED`) never auto-post; Finance Manager (or Principal for `≥ ₹25,000` / dual approvals) explicitly allocates the student via `WF05`.
   - Parent reminders (`WF04`) validate consent (`GRANTED` only) and Indian mobile format before Finance Manager approves & dispatches routine campaigns.
4. **Immutable Compliance Audit & Maker-Checker Dual Approval:**
   - `public.financial_approval_requests` + `trg_dual_approval_maker_checker` prevents makers from approving their own exceptional requests.
   - `trg_immutable_audit_logs` blocks any `UPDATE` or `DELETE` on `public.audit_logs`.

---

## 2. Granular RBAC Matrix (27 Permissions)

| Domain | Permissions | `PRINCIPAL` | `FINANCE_MANAGER` | `SCHOOL_ADMIN` | `SYSTEM_ADMIN` |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Students & Admissions** | `students.read` | Yes | Yes | Yes | No |
| | `students.create`, `students.update`, `admissions.manage` | No | No | **Yes** | No |
| **Parents & Consent** | `parents.read` | Yes | Yes | Yes | No |
| | `parents.create`, `parents.update`, `consent.manage` | No | No | **Yes** | No |
| **Fees & Banking** | `fees.read` | Yes | Yes | Yes | No |
| | `fees.import` (`WF01`) | No | **Yes** | **Yes** | No |
| | `bank_statement.import` (`WF02`) | No | **Yes** | No | No |
| **Payments** | `payments.reconcile` | Summary + Escalation | **Yes** | No | No |
| | `payments.post` (`WF05`) | `≥ ₹25,000` / Dual Approval | **Ordinary (`< ₹25k`) & Approved** | No | No |
| | `payments.adjust`, `payments.refund` | **Yes (Approve)** | Request Only | No | No |
| **Reminders (`WF04`)** | `reminders.prepare` | No | **Yes** | **Yes** | No |
| | `reminders.preview` | Yes | **Yes** | **Yes** | No |
| | `reminders.approve`, `reminders.dispatch` | **Escalated Only** | **Routine Owner** | No | No |
| **Reports & Audit** | `reports.financial.read` (`WF06`) | **Yes** | **Yes** | No | No |
| | `reports.operational.read` | Yes | Yes | Yes (View Only) | No |
| | `audit.read` | **Full Read-Only** | Via `audit.financial.read` | No | **Technical Logs Only** |
| | `audit.financial.read` | **Yes** | **Yes** | No | No |
| **System & Recovery** | `workflows.monitor` | Yes | Yes | No | **Yes** |
| | `workflows.retry` | No | No | No | **Yes (`FAILED` only)** |
| | `system.configure`, `credentials.manage` | No | No | No | **Yes** |

---

## 3. WF04 Parent Reminder Lifecycle

1. **School Admin** creates/updates students, guardian phone/email, and `consent_status` (`GRANTED`, `PENDING`, `REVOKED`) in **Student & Consent Register** (`/students`).
2. **Finance Manager** (or **School Admin** for preview prep) selects overdue accounts on **Collection Intelligence** (`/intelligence`) or **Reminder Centre** (`/reminders`) and triggers `WF04` `mode: 'preview'`.
3. Paid, settled, unconsented (`BLOCKED_NO_CONSENT`), or malformed contact rows (`BLOCKED_INVALID_CONTACT`) are automatically blocked.
4. **Finance Manager** reviews eligible drafts, approves/rejects them, and clicks **Send Approved Reminders** (`WF04` `mode: 'dispatch'`).
5. **Principal** views campaign summaries and can enable **Escalated Mode** (`isEscalation: true`) for exceptional/overdue follow-up campaigns.
6. Failed deliveries are surfaced for **Finance Manager** review while technical webhook failures are recovered cleanly by **System Admin** on `/workflows`.

---

## 4. Screen Reference

| Screen | Route | Authorized Roles |
| :--- | :--- | :--- |
| **Login & Role Selector** | `/login` | Public (4 demo role cards + Supabase Auth) |
| **Dashboard** | `/dashboard` | `PRINCIPAL`, `FINANCE_MANAGER`, `SCHOOL_ADMIN` |
| **Fee Overview** | `/fee-overview` | `PRINCIPAL`, `FINANCE_MANAGER`, `SCHOOL_ADMIN` |
| **Student & Consent Register** | `/students`, `/students/:id` | `PRINCIPAL`, `FINANCE_MANAGER`, `SCHOOL_ADMIN` *(Add Student & Consent = `SCHOOL_ADMIN` only)* |
| **Bank Statement Import** | `/bank-import` | `FINANCE_MANAGER` only |
| **Reconciliation Centre** | `/reconciliation` | `FINANCE_MANAGER` (ordinary + request dual approval), `PRINCIPAL` (summary + `≥ ₹25k` / dual-approval queue) |
| **Collection Intelligence** | `/intelligence` | `PRINCIPAL`, `FINANCE_MANAGER`, `SCHOOL_ADMIN` |
| **Reminder Centre** | `/reminders` | `FINANCE_MANAGER` (routine approve/dispatch), `SCHOOL_ADMIN` (prepare/preview), `PRINCIPAL` (summary + escalated mode) |
| **Workflow & System Console** | `/workflows` | `SYSTEM_ADMIN` (landing page + `FAILED` retry + integration health), `PRINCIPAL` & `FINANCE_MANAGER` (monitor only) |
| **Financial / Ops Reports** | `/reports` | `PRINCIPAL` & `FINANCE_MANAGER` (`WF06` generate + export), `SCHOOL_ADMIN` (operational view) |
| **Audit Trail** | `/audit-trail` | `PRINCIPAL` (full), `FINANCE_MANAGER` (financial scope), `SYSTEM_ADMIN` (technical/error scope) |

---

## 5. Production Deployment Checklist for Client

1. Apply all SQL migrations in **Supabase → SQL Editor** (in order):
   - `supabase/migrations/20261206_production_scalability_hardening.sql`
   - `supabase/migrations/20261207_4role_erp_rbac_hardening.sql`
   - `supabase/migrations/20261207_n8n_webhook_dispatcher_setup.sql` *(replace placeholder n8n base URL & webhook Header Auth secret first)*
2. Connect your private n8n automation backend (`WF01`–`WF07`) via Supabase `pg_net` (workflow definitions remain private on your n8n server and are not bundled in this repository).
3. Configure `.env` (see `.env.example`) and run `npm run build` to deploy `dist/` to Vercel, Netlify, or static hosting.
4. For production multi-user rollouts, create real Supabase Auth users for each staff member and bind their `user_id` rows in `public.school_members`. `resolve_actor_role()` automatically binds authenticated `user_id` accounts so client payloads can never escalate roles.

---

## 6. Verification Commands

```powershell
npm run typecheck
node scripts/verify-rbac-matrix.mjs
npm run build
node scripts/e2e-verify.mjs
```

- Verified **108/108** permission assertions + **32** contextual RBAC checks (`scripts/verify-rbac-matrix.mjs`)
- Verified **21/21** live Supabase + n8n + RBAC E2E cases (`scripts/e2e-verify.mjs`)
