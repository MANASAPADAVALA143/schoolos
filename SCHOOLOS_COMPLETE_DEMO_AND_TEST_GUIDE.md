# Gnanova School OS — Complete Architecture, Testing & Client Demo Guide

> **Platform:** Gnanova School OS (Operations & Financial Control ERP)  
> **Stack:** React 18 + Vite + TypeScript + Tailwind CSS + Supabase (PostgreSQL, Storage, Realtime, RPC) + Server-Side Webhook Bridge (`POST /api/workflows/trigger`) + 7 n8n Cloud Workflows (`WF01`–`WF07`)  
> **Scope:** Five integrated operational modules for school leadership and operations teams — designed as a human-in-the-loop command center (no live WhatsApp/SMS delivery or real bank transfers in demo mode).

---

## 1. Quick Start & Verification Commands

Run inside the `schoolos/` directory:

```powershell
# 1. Start local Vite dev server (includes /api/workflows/trigger proxy)
npm run dev

# 2. Verify TypeScript, RBAC matrix, and production build
npm run typecheck
node scripts/verify-rbac-matrix.mjs
npm run build
```

- **App URL:** `http://localhost:5173`
- **Webhook Bridge Endpoint:** `POST /api/workflows/trigger` (`server/workflowBridge.ts`, also mirrored in `api/workflows/trigger.ts` for Vercel serverless deployment).
- **Environment Configuration:** Configure `.env` from `.env.example` using variable names such as `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_STORAGE_BUCKET` (`schoolos-imports`), `VITE_DEFAULT_SCHOOL_ID`, `N8N_BASE_URL`, `N8N_WEBHOOK_SECRET`, `VITE_DEMO_EMAIL`, `VITE_DEMO_PASSWORD`, and `VITE_USE_MOCKS=false` (never commit `.env`).

---

## 2. System Architecture (How Everything Connects)

```text
Browser UI (React + React Query)
   │
   ├── Read Queries & Human-in-the-Loop Mutations/RPCs ──▶ Supabase PostgreSQL & Storage
   │                                                          └── Realtime (`workflow_runs`) ──▶ `useWorkflowRunTracker` (Toast + Query Invalidation)
   │
   └── Automation Triggers (NEVER direct to n8n) ───────▶ POST /api/workflows/trigger
                                                              ├── Injects `run_id`, `batch_id`, `school_id`, `idempotency_key`
                                                              └── Forwards POST ──▶ n8n Cloud (`WF01`–`WF07`) ──▶ Writes results back to Supabase
```

### Key Architectural Guarantees (Great Talking Points for Clients)
1. **No Direct Browser-to-n8n Calls:** All workflow triggers pass through `POST /api/workflows/trigger`, avoiding CORS issues, protecting webhook URLs/secrets, and guaranteeing deterministic `run_id`, `batch_id`, and `idempotency_key` metadata.
2. **Real-Time Async Execution Tracking (`useWorkflowRunTracker`):** Workflows return immediately (`202 Accepted`), and the hook subscribes to `public.workflow_runs` via Supabase Realtime (with polling fallback) to show live progress, display output metrics in toasts, and auto-refresh page tables.
3. **Human-in-the-Loop Governance:** n8n prepares, classifies, and flags records (`possible` bank matches, vendor OCR 3-way match variances, budget overruns), **but never auto-approves uncertain financial items**. Authorised human approvers must click Approve/Reject with audit logging.
4. **Rupee Precision & Immutable Audit Trail:** Currency renders in Indian Rupees (`₹` / `en-IN`, 2 decimal places) with paise integer math helpers (`toPaise`, `fromPaise`, `addMoney`, `subtractMoney`) and `audit_logs` records across all critical actions.

---

## 3. Roles & Permissions (5 Strict RBAC Roles)

Configured in `src/lib/rbac.ts` and available via **1-Click Demo Role Access** on `/login`:

| Role | Demo Persona & Email | Default Landing Route | What They Can Do | Strictly Blocked From |
| :--- | :--- | :--- | :--- | :--- |
| **`PRINCIPAL`** | Dr. R. K. Verma (`principal@gnanovademo.edu.in`) | `/dashboard` | Executive Command, all financial/ops dashboards, `WF06` daily sweep, high-value approvals (`>= ₹25,000` recon/payments), Vendor Invoice approvals, high-priority/high-cost (`>= ₹10,000` or `high`/`critical`) vehicle maintenance approvals, full read-only `Audit Trail`, escalate `WF03` reminders | Routine CSV/bank imports, editing student/consent masters, retrying failed workflows |
| **`FINANCE_MANAGER`** | Anjali Mehta (`finance@gnanovademo.edu.in`) | `/dashboard` | Fee & Student Ledger, `WF01` CSV/Excel import, Bank Reconciliation (`WF02` single/multi-file/folder upload, approve/reject, bulk approve exact matches), Reminder Centre (`WF03`), Vendor Payables (`WF04` submit/approve/pay), Budget Control (`budgets`, expense approval/pay), `WF06` sweep, Financial Reports | Editing student/parent admission master (`SCHOOL_ADMIN` only), `≥ ₹25,000` Principal-only escalations, `SYSTEM_ADMIN` retry/config |
| **`SCHOOL_ADMIN`** | Suresh Nair (`schooladmin@gnanovademo.edu.in`) | `/dashboard` | Student Admissions & Consent (`students.create/update`, `consent.manage`), `WF01` onboarding import, stage reminder previews, Procurement & Stock, Transport viewing, Operational Reports | Bank statement import, bank reconciliation, Vendor Payables, Budget Control, dispatching reminders, Audit Trail, Workflow Monitor |
| **`TRANSPORT_MANAGER`** | Vikram Rathore (`transport@gnanovademo.edu.in`) | `/transport` | **Transport & Fleet Operations:** Register/Edit vehicles (with campus, type, capacity), Add/Renew Compliance Docs (`insurance`, `fitness`, `permit`, `pollution`), Report Vehicle Issue (`WF05`), Start/Complete maintenance, Record Fuel Logs, Schedule/Mark Done preventive service, Operational Reports, Audit Trail | Executive Command (`/dashboard`), Fee/Student PII, Bank Reconciliation, Vendor Payables, Procurement & Stock, Budget Control, approving `high`/`critical` or `>= ₹10,000` maintenance requests |
| **`SYSTEM_ADMIN`** | Karthik Rao (`sysadmin@gnanovademo.edu.in`) | `/workflow-monitor` | Monitor all `WF01`–`WF07` runs (`workflow_runs`), trigger **Watchdog Sweep (`WF07`)**, inspect JSON `output_summary` & error messages, retry failed runs, technical Audit Trail | All Student/Parent PII, Fee Ledgers, Bank Reconciliation, Vendor Payables, Budgets, Procurement, Transport |

---

## 4. Module-by-Module Functional Reference

### Global Shell (`TopBar.tsx`, `Sidebar.tsx`)
- **Live Open Alerts Bell:** Reads `system_alerts` where `status = 'open'`, separated by `critical` (red) vs `warning` (amber), with one-click routing to `target_route` and a **Resolve** action (`status = 'resolved'` + `audit_logs` entry).
- **Run Daily Sweep (`WF06`) Button:** Header shortcut for `PRINCIPAL` and `FINANCE_MANAGER` to refresh ageing buckets, fleet document expiry counts, and Today's Executive Digest.
- **Role Switcher & School Switcher:** Topbar displays the active persona, role badge, and school selector (`DEFAULT_SCHOOL_ID`).

---

### Executive Command Dashboard (`/`, `/dashboard`)
- **KPI Cards (from Supabase + latest `WF06` run):**
  1. **Total Fee Demand**
  2. **Collected Amount** (with realization %)
  3. **Overdue Balance** (with `1-30`, `31-60`, `61-90`, `90+` ageing breakdown bar)
  4. **Open Vendor Payables**
  5. **Low-Stock Items Count**
  6. **Fleet Readiness** (`available / total`)
- **Today's Executive Digest (`WF06`):** Shows the 3 summary bullets and timestamp from the latest `WF06` run, plus a **Run WF06 Sweep** button.
- **Charts & Action Cards:** Monthly Collection Trend, Outstanding Ageing Buckets, Grade-wise Fee Summary, and Low Stock alert link.

---

### Module 1 — Fee Collection, Student Consent & Bank Reconciliation

#### A. Fee & Student Ledger (`/fees`), Fee Analytics (`/fee-overview`), Student & Consent (`/students`, `/students/:id`)
- **Import Student & Fee Data (`WF01`):**
  - **Upload CSV / Excel tab:** Uploads `.csv` or `.xlsx` to public Supabase Storage bucket `schoolos-imports` -> gets public URL -> triggers `WF01`.
  - **Quick Paste CSV tab:** Sends `csv_text` directly to `WF01`.
  - Live `WF01 Status` progress tracker inside the modal updates from `queued` -> `running` -> `succeeded` / `failed`.
- **Invoice Table & Filters:** Displays `invoice_number`, student details, `net_amount`, `paid_amount`, balance, `overdue_days`, `ageing_bucket` badge, and WhatsApp consent icon (`GRANTED`, `PENDING`, `REVOKED`).
- **Multi-Select WhatsApp Reminders (`WF03`):** Checkbox selection triggers `WF03` (`channel: "whatsapp_mock"`, `cooldown_hours: 72`) and renders exact result counters:
  - `sent_mock`
  - `skipped_no_consent`
  - `skipped_cooldown`
  - `skipped_zero_balance`
- **Student Register & Profile (`/students`, `/students/:id`):** Search/filter students, add new student admission + guardian consent (`SCHOOL_ADMIN`), open student detail profile with fee invoices and payment timeline.

#### B. Reminder Centre (`/reminders`)
- View all `reminders` rows with `status`, template key, message preview, `sent_at`, and trigger new `WF03` reminder batches via student selection modal.

#### C. Bank Statement Reconciliation (`/reconciliation` + `/bank-import`)
- **Bank Accounts Summary (`bank_accounts`):** Shows current/opening balances and masked account numbers.
- **Upload Bank Statement Modal (`WF02`) — Batch & Multi-Format Ready:**
  - Accepts **`.pdf`, `.xlsx`, `.xls`, and `.csv`** (`multiple` file selection supported).
  - Includes **Select Folder** (`webkitdirectory`) scanning recursively for supported files and deduplicating by `${file.name}-${file.size}`.
  - Runs a **throttled 3-worker concurrency queue** (`MAX_CONCURRENT_WF02_WORKERS = 3`): uploads each file to `schoolos-imports`, triggers `WF02`, waits for its `workflow_runs` completion, and tracks per-file status (`Queued`, `Uploading`, `Reconciling`, `Succeeded`, or `Failed` with single-file **Retry**).
  - Also supports **Paste CSV Text** for quick single-batch reconciliation.
- **Split-View Reconciliation Workbench (`reconciliations` + `bank_transactions` + `payments` + `fee_invoices`):**
  - Filter tabs: `All Pending`, `Exact Matches`, `Possible Matches (AI Flagged)`, `Unmatched Bank Txns`.
  - Displays `match_confidence`, `match_evidence`, and **`ai_explanation`** on AI-flagged `possible` matches.
  - **Approve Match / Reject Match:** Calls Supabase RPC `approve_wf02_reconciliation(p_reconciliation_id, 'approve' | 'reject')` atomically updating `reconciliations`, verifying `payments`, inserting `payment_allocations`, updating `fee_invoices.paid_amount`, and writing `audit_logs`.
  - **Bulk Approve Exact Matches (`N`):** Appears when `>= 2` pending `exact` matches exist; calls RPC `bulk_approve_wf02_exact_matches({ p_school_id })` while **strictly excluding `possible` matches** so uncertain items always get human verification.

---

### Module 2 — Vendor Payables & 3-Way Match (`/vendor-payables`)
- **AP KPIs & Register (`vendor_invoices` joined with `vendors`, `purchase_orders`, `goods_receipts`):**
  - Shows `three_way_match_status` pills (`matched`, `price_variance`, `quantity_variance`, `missing_grn`), `requires_human_review` badge, and expandable `validation_findings`.
- **New Vendor Bill / OCR Scan (`WF04`):**
  - **Manual Entry tab:** Sends `{ vendor_code, department_code, po_number, invoice_number, invoice_date, due_date, subtotal_amount, tax_amount, total_amount }` to `WF04`.
  - **Paste OCR Invoice Text tab:** Sends `{ raw_ocr_text }` to `WF04` for automated extraction & validation findings.
- **Human-in-the-Loop Approval & Payment Planning:**
  - **Approve Bill / Reject:** Calls RPC `approve_wf04_vendor_invoice(p_invoice_id, 'approve' | 'reject')`, updates `vendor_invoices.status`, clears `requires_human_review`, converts matching `budget_commitments` to `converted_to_actual`, and logs `audit_logs`.
  - **Mark Vendor Invoice as Paid (Demo):** Records simulated payment reference on approved unpaid invoices.

---

### Module 3 — Procurement & Inventory (`/procurement-inventory`)
- **Purchase Requests (`purchase_requests` + `WF05` `PR_SUBMITTED`):**
  - **Submit Purchase Request (`WF05`)** modal fires `PR_SUBMITTED` (`{ reference_number, department_code, cost_category, amount }`) showing live Principal vs Finance approval routing feedback.
  - Supports **Approve** / **Reject** workflow on requests.
- **Quotation Comparison & Purchase Orders (`vendor_quotations`, `purchase_orders`):**
  - Compare vendor quotes, create PO from approved PR, and click **Approve PO (`WF05` `PO_APPROVED`)** with `{ po_number }` to lock `budget_commitments`.
- **Goods Receipt Note (`goods_receipts` + `WF05` `GRN_POSTED`):**
  - Two modes inside **Post Goods Receipt Note (GRN)**:
    1. **Itemized GRN:** Records received/accepted/rejected quantities per PO line (blocks over-receipt without exception, writes `stock_transactions`, updates `inventory_balances` only by accepted qty, enforces idempotency).
    2. **Quick `WF05` Alert Check:** Fires `GRN_POSTED` (`{ item_code }`) to evaluate low-stock thresholds.
- **Stock Ledger & Issue/Adjust Stock (`inventory_items`, `inventory_balances`, `stock_transactions`):** Tracks weighted avg cost, reorder levels, low-stock badges, and stock issues/adjustments.

---

### Module 4 — Budget vs Actual & Expense Control (`/budget-control`)
- **Budget Overview & Department Table (`budgets`, `budget_commitments`, `expense_requests`):**
  - Enforces formula: `Available = Approved Budget - Actual Spend - Open Commitments`.
  - Utilization progress bars with configurable `warning_threshold_pct` (e.g., 80%) and over-budget exception flags.
- **Create / Edit Budgets & Expense Workflow:**
  - Finance/Principal can create/adjust budgets (audited).
  - Users can **Submit Expense Request** (evaluates within-budget / near-limit / over-budget status), **Approve / Reject Expense** (creates commitment without double counting), and **Mark Expense as Paid (Demo)** (converts commitment to actual spend).

---

### Module 5 — Transport & Fleet Compliance (`/transport`)
- **KPI Strip:** Total Vehicles, Available, Under Maintenance, Service Due (`<= 30d`), Docs Expiring (`<= 30d`), Open Maintenance Requests.
- **Vehicle Register (`vehicles` + `campuses` + `vehicle_documents`):**
  - Displays synthetic registration numbers, vehicle type, capacity, **joined Campus name (`campuses.name`)**, assigned route, driver, odometer, last service date, status badge, and 30-day compliance document badges.
  - **Register / Edit Vehicle Modal:** Select `campus_id`, edit `vehicle_type`, `capacity`, route, driver, odometer, and status.
  - **Add / Renew Document Modal (`vehicle_documents`):** Accessible from each vehicle card (`Doc` button) and inside Vehicle Detail (`Add / Renew Document` / `Renew`); supports `insurance`, `fitness`, `permit`, and `pollution` with `reference_number` and `expiry_date`, logs `audit_logs`, and refreshes 30-day KPIs immediately.
  - **Vehicle History & Fuel Modal:** Shows vehicle compliance docs, maintenance history, and **Record Fuel Fill** (`fuel_logs`, automatically advancing vehicle odometer if higher).
- **Maintenance Requests (`maintenance_requests` + `WF05` `MAINTENANCE_SUBMITTED`):**
  - **Report Vehicle Issue (`WF05`):** Captures vehicle, issue category, priority (`low`, `normal`, `medium`, `high`, `critical`), **`Est. Downtime (Hours)`**, estimated cost, and description.
  - **Duplicate Unresolved Issue Guard:** Blocks submission in UI and API if an active (`submitted`, `approved`, `in_progress`, `open`) request already exists for the same `vehicle_id` and `issue_category`/description.
  - **WF05 Dispatch Payload:** `{ vehicle_id, registration_number, target_type: 'vehicle', issue_category, description, priority, estimated_cost, estimated_downtime_hours, reported_by }`.
  - **Role-Based Lifecycle Controls:** `submitted` -> `approved`/`rejected` -> `in_progress` (**Start Work**, sets vehicle to `maintenance`) -> `completed` (**Complete**, captures actual cost, completion odometer, completion date, updates `last_service_date`, returns vehicle to `available`). High/critical priority or `>= ₹10,000` approvals are restricted to `PRINCIPAL`.
- **Scheduled Preventive Maintenance (`maintenance_schedules`):**
  - Table displays **Assigned Vendor** (`assigned_vendor`) and **Due Date / Odo** (`due_odometer` in km) plus **Raise Req** (pre-fills Report Issue modal) and **Mark Done** actions.

---

### Automation Monitor & Audit Trail (`/workflow-monitor`, `/audit-trail`, `/reports`)
- **Workflow Monitor (`/workflow-monitor`):** Lists `workflow_runs` (`started_at DESC`) with status pills (`succeeded`, `failed`, `running`, `queued`), duration, expandable JSON `output_summary`, `error_message`, and **Run Watchdog Sweep (`WF07`)** button (`stale_minutes: 15`).
- **Immutable Audit Feed (`/audit-trail` & Monitor bottom panel):** Displays `audit_logs` actor, action, entity type/ID, correlation/states, and timestamps.
- **Reports (`/reports`):** Financial and operational reporting summaries & CSV exports scoped by RBAC.

---

## 5. Step-by-Step Testing Checklist (Happy Paths + Negative / Exception Paths)

Test in order using `http://localhost:5173`:

| # | Area | Steps to Test | Expected Result |
| :---: | :--- | :--- | :--- |
| **1** | **RBAC & Auth** (`/login`) | 1. Click **Vikram Rathore (`TRANSPORT_MANAGER`)**. 2. Try navigating manually to `/fees` or `/vendor-payables`. 3. Switch back to **Principal**. | 1. Auto-redirects to `/transport`; financial & student links hidden. 2. Blocked with Access Denied toast and returned to `/transport`. 3. Full dashboard & alerts visible. |
| **2** | **WF06 Digest & Alerts** (`/dashboard`) | 1. Click **Run Daily Sweep (WF06)** in topbar. 2. Open Topbar **Alerts Bell** and click an alert / **Resolve**. | 1. `WF06` completes via `useWorkflowRunTracker`; Executive Digest and Fleet Readiness KPIs refresh. 2. Alert navigates to `target_route` or marks `resolved` + logs `audit_logs`. |
| **3** | **Fee Import (`WF01`) & Reminders (`WF03`)** (`/fees`) | 1. Switch to **Finance Manager** -> open **Import Fees** -> upload `.csv`/`.xlsx` or paste CSV -> click **Upload & Trigger WF01**. 2. Select 2+ students (include one with `REVOKED` consent or `₹0.00` balance + one overdue with `GRANTED`) -> click **Send WhatsApp Reminders (WF03)**. | 1. File uploads to `schoolos-imports`, `WF01` finishes `succeeded`, invoice table refreshes. 2. `WF03` summary bar shows exact `sent_mock` vs `skipped_no_consent` / `skipped_zero_balance` / `skipped_cooldown` counts; balances remain unchanged. |
| **4** | **Bank Recon (`WF02`) Batch + Approval** (`/reconciliation`) | 1. Click **Upload Bank Statement (WF02)** -> pick 2+ PDF/CSV files (or **Select Folder**) + select Bank Account -> click **Upload & Trigger WF02**. 2. Switch to **Possible Matches (AI Flagged)** tab -> click **Approve Match** or **Reject**. 3. If `>= 2` pending `exact` matches exist, click **Bulk Approve Exact Matches**. | 1. Up to 3 workers process concurrently; per-file progress finishes `Succeeded`; workbench reloads. 2. AI explanation displays on `possible` match; approval updates `payments` & `fee_invoices.paid_amount` atomically. 3. Bulk approve settles exact matches only and **leaves `possible` matches pending human review**. |
| **5** | **Vendor Payables (`WF04`)** (`/vendor-payables`) | 1. Click **New Vendor Bill / OCR Scan** -> submit either Structured Bill or Paste OCR Invoice Text. 2. Inspect `three_way_match_status` & `validation_findings`. 3. Click **Approve Bill** (or **Reject**) -> then **Mark Paid (Demo)**. | 1. `WF04` runs and stages invoice with `requires_human_review = true`. 2. Variance/missing-GRN findings appear clearly; unapproved bills cannot be paid. 3. Approval converts commitment & writes `audit_logs`. |
| **6** | **Procurement (`WF05`) & Budgets** (`/procurement-inventory`, `/budget-control`) | 1. Click **Submit Purchase Request (`WF05`)** -> test normal vs high amount. 2. Approve PR -> compare quotes -> create PO -> click **Approve PO**. 3. Post **GRN** (itemized + duplicate check) -> check **Inventory** & **Budget Control** bars. | 1. `PR_SUBMITTED` shows routing banner. 2. `PO_APPROVED` locks `budget_commitments` (Available drops). 3. Accepted GRN qty updates stock balance; double GRN blocked by idempotency. |
| **7** | **Transport & Maintenance (`WF05`)** (`/transport`) | 1. Sign in as **Transport Manager** -> Edit a vehicle's Campus, Type, Capacity. 2. Click **Doc** -> add/renew `insurance` expiring within 15 days. 3. Open **Report Vehicle Issue** -> choose `KA-01-EF-2003` + `brake_system`. 4. Submit a new unique `normal` (`< ₹10k`) issue, then Approve (`TRANSPORT_MANAGER`), **Start Work**, and **Complete**. 5. Try approving a `high` or `>= ₹10k` request as Transport Manager vs **Principal**. | 1. Vehicle card reflects new campus/type/capacity after refresh. 2. 30-day expiry badge & KPI counter update immediately. 3. **Duplicate Unresolved Issue Blocked** alert disables submit! 4. Vehicle moves `available` -> `maintenance` -> `available` with updated `last_service_date` & odometer. 5. High-priority/`>= ₹10k` Approve button disabled for Transport Manager, enabled for Principal. |
| **8** | **Watchdog (`WF07`) & Audit** (`/workflow-monitor`) | 1. Switch to **System Admin** -> click **Run Watchdog Sweep (WF07)**. 2. Expand a `workflow_runs` JSON output and inspect **Audit Trail**. | 1. `WF07` logs run and surfaces any stale-run alerts. 2. JSON `output_summary` and immutable `audit_logs` render cleanly. |

---

## 6. 5–8 Minute Client Demo Script (How to Present & Explain What We Built)

Use this narrative flow when presenting to school owners, trustees, or principals:

1. **Opening & RBAC Security (1 min — `/login` & `/dashboard`):**
   - *"School ERPs fail when everyone shares one login or n8n keys sit in the browser. Here we enforce 5 strict roles — Principal, Finance Manager, School Admin, Transport Manager, and System Admin — backed by Supabase and a server-side automation bridge."*
   - Click **Dr. R. K. Verma (Principal)** -> point out Today's Executive Digest (`WF06`), 6 live KPIs, and the Open Alerts Bell. Click **Run Daily Sweep (WF06)** to show real-time status tracking.

2. **Fee Recovery & AI Bank Reconciliation (2 min — `/fees` & `/reconciliation`):**
   - Switch to **Anjali Mehta (Finance Manager)**.
   - Show `/fees`: invoice ageing buckets (`1–30` to `90+`), guardian WhatsApp consent audit icons, and `WF03` reminder safeguards (automatically skipping revoked consent, zero balance, and 72h cooldowns — mock channel in demo).
   - Open `/reconciliation`: show multi-PDF/Excel/CSV batch upload (`WF02`), AI explanation on uncertain matches, **1-click Bulk Approve Exact Matches**, and explain why **`possible` matches never auto-approve** without human review.

3. **3-Way Match, Procurement & Real-Time Budget Control (2 min — `/vendor-payables`, `/procurement-inventory`, `/budget-control`):**
   - On `/vendor-payables`: demo **OCR Scan (`WF04`)** & 3-way match (`PO` + `GRN` + `Invoice`), showing how price/quantity variances force human review before payout.
   - On `/procurement-inventory` & `/budget-control`: show `PR -> PO -> GRN` locking `Approved - Actual - Commitments = Available` so departments cannot silently overspend.

4. **Campus Fleet Compliance & Maker-Checker Maintenance (1.5 min — `/transport`):**
   - Switch to **Vikram Rathore (Transport Manager)** -> point out how financial/student PII disappears from his sidebar immediately!
   - Show the 10 campus-tagged vehicles, 30-day Insurance/Fitness/Permit/PUC expiry tracking, duplicate maintenance blocker (show it blocking duplicate `brake_system`), Scheduled Preventive Maintenance with vendor & odometer thresholds, and Principal escalation for `high` priority / `>= ₹10,000` repairs.

5. **Full Auditability & Closing (30 sec — `/workflow-monitor`):**
   - Switch to **Karthik Rao (System Admin)** on `/workflow-monitor`: show live `WF01`–`WF07` execution history, `WF07` error watchdog, and the immutable audit trail.
   - **Key Takeaway for Client:** *"Every rupee, stock unit, compliance certificate, and AI recommendation has human accountability, automated exception sweeps, and an immutable audit trail."*
