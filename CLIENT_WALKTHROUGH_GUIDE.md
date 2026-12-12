# Gnanova School OS — Complete Client Walkthrough Guide
*(Every Screen, Every KPI, Every Button, Role Permissions & Automated Workflows)*

---

## 1. Platform Overview

**Gnanova School OS** is an end-to-end **School Finance, Operations & Governance ERP** designed for school principals, finance teams, admissions/admin staff, transport managers, and IT/system administrators.

- **Architecture:** React + TypeScript web application backed by **Supabase** (PostgreSQL live ledger, Row/Role-based permissions, Supabase Storage bucket `schoolos-imports`, and Realtime updates) and **n8n Automation Workflows (`WF01`–`WF07`)** triggered via a secure Workflow Bridge.
- **Currency & Academic Year:** All financial values are tracked in **INR (`₹`)** using exact paise-level arithmetic (`NUMERIC(14,2)`) to prevent rounding drift, scoped per school and academic year (e.g., `AY 2026-27`).
- **Human-in-the-Loop Governance:** Automation (`WF01`–`WF07`) never silently alters approved financial records—uncertain bank matches, over-budget expenses, high-value approvals, vendor invoices, and fleet maintenance approvals require explicit human review and are recorded in an **immutable, append-only `audit_logs` ledger**.

---

## 2. User Roles & Access Control (RBAC)

| Role | Demo User | Primary Responsibilities | Approval Thresholds & Restrictions |
|---|---|---|---|
| **Principal** (`PRINCIPAL`) | Dr. R. K. Verma | Executive oversight across fees, budgets, payables, procurement, transport, reports, and full audit trail. | **Approves high-risk items:** `>= ₹25,000` payment reconciliations, over-budget expenses, high-priority / `>= ₹10,000` maintenance requests, and escalated reminder campaigns. View-only on student CSV imports. |
| **Finance Manager** (`FINANCE_MANAGER`) | Anjali Mehta | Owns fee imports, bank statement ingestion, reconciliation, routine reminders, vendor payables, budgets, and financial reports. | Approves `< ₹25,000` bank matches, routine maintenance (`< ₹10,000` & normal priority), within-budget expenses, and routine vendor invoices. Blocked from self-service system config or high-value Principal overrides. |
| **School Admin** (`SCHOOL_ADMIN`) | Suresh Nair | Owns student admissions, guardian contacts, WhatsApp consent management, fee onboarding, and operational reports. | Can create/edit students & toggle WhatsApp consent, prepare reminder drafts, and view operational screens. **Blocked** from bank reconciliation, vendor payables, budgets, and workflow monitor. |
| **Transport Manager** (`TRANSPORT_MANAGER`) | Vikram Rathore | Owns vehicle fleet register, compliance docs, fuel logs, preventive maintenance schedules, and maintenance execution. | Can raise issues (`WF05`), `Start Work`, and `Complete` maintenance. **Cannot approve/reject** maintenance requests (strict Maker-Checker separation). Financial & student PII hidden. |
| **System Admin** (`SYSTEM_ADMIN`) | Technical Admin | Monitors automated workflow runs (`WF01`–`WF07`), runs watchdog sweeps (`WF07`), retries failed runs, and reads technical audit logs. | **Zero access** to student PII, fee figures, bank statements, budgets, or vendor payables. |

---

## 3. Global Shell (Top Bar & Left Sidebar)

### Top Bar Controls (Visible Across All Authenticated Pages)
| Element / Button | What It Does | Who Sees It |
|---|---|---|
| **Search Bar** (`Search student, admission no., or guardian...`) | Navigates straight to `/students?search=<query>` to locate any student or guardian. | Roles with `students.read` (hidden for Transport & System Admin, who see *"Technical Operations Console"*). |
| **Run Daily Sweep (WF06)** | Triggers `WF06` across fee ageing, fleet document/service expiry, and generates the Executive Digest. Shows live elapsed timer (`Sweeping (Xs)`). | Principal, Finance Manager, System Admin. |
| **School Switcher** | Dropdown to switch the active school & academic year context across all dashboards and ledgers. | All roles. |
| **Live Alerts Bell** (with critical/warning count badge) | Opens live `system_alerts` grouped by **Critical** and **Warnings**. Clicking an alert navigates to its module (`/transport`, `/procurement-inventory`, `/vendor-payables`, etc.). | All roles. |
| **Resolve** (inside Alerts dropdown) | Marks an operational alert resolved and writes an immutable entry to `audit_logs`. | All roles with alert access. |
| **User & Role Pill** | Displays active user name, email, and color-coded role badge. | All roles. |
| **Switch Role** | Logs out cleanly and returns to `/login` to switch to another role/account. | All roles. |

### Left Sidebar Navigation
Grouped into three sections (automatically filtered by RBAC):
1. **Executive & Fees:** `Executive Command` (`/dashboard`), `Fee & Student Ledger` (`/fees`), `Fee Analytics` (`/fee-overview`), `Student & Consent` (`/students`)
2. **Finance & Campus Ops:** `Bank Reconciliation` (`/reconciliation`), `Vendor Payables` (`/vendor-payables`), `Procurement & Stock` (`/procurement-inventory`), `Budget Control` (`/budget-control`), `Transport & Fleet` (`/transport`), `Reminder Centre` (`/reminders`)
3. **Automation & Governance:** `Automation & Audit` (`/workflow-monitor`), `Financial Reports` / `Operational Reports` (`/reports`), `Audit Trail` (`/audit-trail`)

---

## 4. Screen-by-Screen Guide (Every KPI & Every Button)

---

### 4.1 Login & Role Access (`/login`)

- **1-Click Demo Role Access Cards:** Instant sign-in buttons for **Principal**, **Finance Manager**, **School Admin**, **Transport Manager**, and **System Admin** using configured demo credentials.
- **Email & Password Form + `Sign In with Supabase` Button:** Standard authenticated login via Supabase Auth.

---

### 4.2 Executive Command Dashboard (`/dashboard`)

**Purpose:** Single-screen executive pulse across Fee Collection, Overdue Ageing, Vendor Payables, Inventory Stock, and Fleet Readiness.

#### KPI Cards (6 Enterprise Cards)
1. **Total Fee Demand:** Total billed fees across the active academic year. Includes **`Open Fee Ledger →`** link (`/fees`).
2. **Collected Amount:** Total verified receipts collected + realization percentage (`X.X% realization against demand`).
3. **Overdue Balance:** Total unpaid balance + visual **4-segment Ageing Breakdown Bar** (`1–30d` teal, `31–60d` gold, `61–90d` amber, `90+d` rose).
4. **Open Vendor Payables:** Total INR value and count of pending/approved vendor bills. Includes **`3-Way Match →`** link (`/vendor-payables`).
5. **Low-Stock Items Count:** Number of inventory items at or below reorder threshold. Includes **`Procurement & Stock →`** link (`/procurement-inventory`).
6. **Fleet Readiness:** `Available / Total` vehicles ready for route dispatch. Includes **`Fleet Compliance →`** link (`/transport`).

#### Executive Digest & Charts
- **Today's Executive Digest (WF06):** Dark navy banner summarizing the latest `WF06` operational digest bullets.
  - **Button — `Run WF06 Sweep`:** Triggers a fresh `WF06` run and updates digest bullets & timestamp.
- **Monthly Collection Trend Chart:** Area/Bar chart comparing **Collected** receipts vs **Monthly Target** across the academic year timeline (`Apr`–current month; falls back to Bar chart if only 1 month exists). Includes **`Fee Analytics →`** link.
- **Outstanding Ageing Buckets (Donut Chart):** Visual breakdown + student count & INR totals across `0–30 Days`, `31–60 Days`, `61–90 Days`, `90+ Days`.
- **Collection by Grade (Bar Chart):** Grade-wise comparison of `Collected` vs `Outstanding` fee balances.
- **Exceptions & Attention Queue (4 Clickable Cards):**
  - `Possible Matches` → `/reconciliation?tab=possible`
  - `Unmatched Bank Txns` → `/reconciliation?tab=unmatched`
  - `Open Vendor Payables` → `/vendor-payables`
  - `Low Stock Items` → `/procurement-inventory`

#### Header Button
- **`Refresh`:** Re-fetches live dashboard & command center metrics.

---

### 4.3 Fee & Student Ledger (`/fees`)

**Purpose:** Invoice-level fee register, bulk fee CSV/Excel onboarding (`WF01`), and direct WhatsApp fee reminder dispatch (`WF03`).

#### KPI Cards (3 Totals Strip)
1. **Filtered Net Demand:** Sum of net invoice amounts for currently filtered rows.
2. **Filtered Collected:** Sum of paid amounts for currently filtered rows.
3. **Filtered Balance Due:** Remaining unpaid balance across filtered invoices.

#### Filters & Table
- **Search Box:** Filter by invoice number, student name, or admission number.
- **Ageing Filter:** `All Ageing Buckets`, `Current (Not Overdue)`, `1–30`, `31–60`, `61–90`, `90+`.
- **Consent Filter:** `All WhatsApp Consent`, `Consent Granted`, `Consent Pending`, `Consent Revoked`.
- **Table Columns:** Checkbox, `Invoice` (+ due date), `Student & Guardian`, `Net Amount`, `Paid`, `Balance`, `Overdue` (days), `Ageing` badge, `WhatsApp Consent` badge.

#### Buttons & Modals
- **`Import Fees (CSV / Excel)`** *(Finance Manager / School Admin)*: Opens the **Import Student & Fee Data (WF01)** modal with two tabs:
  - **`Upload CSV / Excel`:** Drag-and-drop or browse `.csv`, `.xlsx`, `.xls` → uploads to Supabase Storage (`schoolos-imports`) and triggers `WF01`.
  - **`Quick Paste CSV`:** Paste raw CSV text directly → triggers `WF01`.
  - **Modal Buttons:** `Cancel`, `Import via Storage (WF01)`.
- **Multi-Select Action Bar (appears when invoices are checked):**
  - **`Clear Selection`:** Unchecks all selected invoices.
  - **`Send WhatsApp Reminders (WF03)`:** Dispatches `WF03` for the selected students' admission numbers and displays a live result badge strip (`sent_mock`, `skipped_no_consent`, `skipped_cooldown`, `skipped_zero_balance`).

---

### 4.4 Fee Analytics / Fee Overview (`/fee-overview`)

**Purpose:** Visual comparison of fee demand, verified collections, and pending dues grouped by **Fee Category** or **Grade**.

#### Controls & KPIs
- **Header Tabs:** **`By Fee Category`** | **`By Grade`** — switches both the chart and the table below.
- **3 KPI Cards:** `Total Demand`, `Total Collected`, `Total Outstanding`.
- **Grouped Bar Chart:** Side-by-side bars for `Total Demand`, `Collected`, and `Outstanding`.
- **Detailed Breakdown Table:** Shows `Fee Category` or `Grade`, `Demand`, `Collected`, `Outstanding`, and color-coded `Collection %` badge (`>=80%` teal, `>=70%` gold, `<70%` rose).

---

### 4.5 Student & Guardian Consent Directory (`/students`) & Profile (`/students/:id`)

**Purpose:** Dedicated student directory for guardian contact hygiene, WhatsApp communication consent management, and drilling down into individual student fee/payment timelines.

#### KPI Cards (4 Directory & Consent Strip)
1. **Enrolled Students:** Total students matching current search/grade/section scope.
2. **WhatsApp Consent Granted:** Count of guardians with active WhatsApp opt-in.
3. **Revoked / Pending Consent:** Count of students blocked or pending WhatsApp opt-in.
4. **Invalid / Missing Phone:** Count of guardians missing a valid Indian E.164 (`+91...`) phone number.

#### Filters & Table
- **Filters:** Search (`student, admission no., guardian, phone`), `Grade (1–12)`, `Section (A/B/C)`, `WhatsApp Consent` (`Granted` / `Pending` / `Revoked`), `Contact Health` (`Valid Phone (+91)` / `Invalid / Missing Phone`).
- **Sortable Columns:** `Adm No.`, `Student`, `Class` (plus `Guardian`, `Contact & Validity`, `WhatsApp Consent`, `Fee Balance`, `Last Reminder`, `Actions`).

#### Buttons & Modals
- **`Add Student & Consent`** *(School Admin)*: Opens modal to enroll a new student, link guardian phone/email, and set `GRANTED` / `PENDING` / `REVOKED` consent.
- **`Open Fee Ledger →`:** Quick link to `/fees` for invoice-level imports and reminder dispatch.
- **Row `Edit` Button** *(School Admin)*: Opens the same modal pre-filled to update student details, guardian contact, or WhatsApp consent status.
- **Row `Profile →` (or clicking any row):** Navigates to `/students/:id`.

#### Student Profile Page (`/students/:id`)
- **`Back to Register`:** Returns to `/students`.
- **`Request Reminder` / `Dispatch Reminder (WF03)`:** Sends a fee reminder if balance > 0, consent is granted, contact is valid, and not recently sent.
- **4 Student KPIs:** `Total Demand`, `Total Paid`, `Outstanding Balance`, `Max Overdue` (days).
- **2 Detail Cards:** `Fee Invoices & Line Items` (category breakdown per invoice) and `Payment History Timeline` (verified status, mode, reference, invoice allocations).

---

### 4.6 Bank Statement Import (`/bank-import`) & Bank Reconciliation (`/reconciliation`)

**Purpose:** Ingest bank statements (`WF02`), inspect AI-matched bank credits against students/invoices, and perform atomic human-in-the-loop ledger posting.

#### Bank Statement Import (`/bank-import`)
- **4-Step Progress Bar:** Upload → Column Mapping → Validation & Preview → WF02 Triggered.
- **Header Buttons:** `Download Sample CSV`, `Load Demo Bank Statement CSV`.
- **Action Buttons:** `Trigger WF02 Reconciliation` (submits validated rows), `Reset`, and `Open Reconciliation Centre →` upon completion.

#### Bank Reconciliation Workbench (`/reconciliation`)
- **Bank Account Summary Cards:** Displays each school bank account (`Account Name`, `Bank`, `Masked Account No.`, `IFSC`, **`Current Balance`**, `Last Synced`).
- **Queue Filter Tabs:** `All Pending`, `Exact Matches`, `Possible Matches (AI Flagged)`, `Unmatched Bank Txns`.
- **Header Button — `Upload Bank Statement (WF02)`:** Opens multi-file / folder upload modal (`Upload Files / Folder` for `.pdf`, `.xlsx`, `.xls`, `.csv` with 3-worker parallel Storage queue, OR `Paste CSV Text`) with `Load Sample CSV` and `Upload & Run WF02`.
- **Toolbar Button — `Bulk Approve Exact Matches (N)`:** Appears when 2+ high-confidence exact matches are pending; atomically approves exact matches only (never possible/uncertain matches).
- **Detail Pane Buttons (per selected transaction):**
  - Student reassignment dropdown (allows manual student/invoice assignment for unmatched/possible txns).
  - **`Approve Match`:** Opens confirmation modal → atomically verifies payment, writes `payment_allocations`, updates `fee_invoices.paid_amount`, and logs audit trail.
  - **`Reject Match`:** Opens confirmation modal to record rejection reason in `audit_logs`.

---

### 4.7 Outstanding Fee Intelligence (`/intelligence`)

**Purpose:** AI-assisted risk ranking of overdue accounts (`WF03` collection analysis) and Grade × Ageing concentration heatmap.

#### KPI Cards (5 Ageing Cards)
- `Current (Not Overdue)`, `1–30 Days`, `31–60 Days`, `61–90 Days`, `90+ Days` (compact & exact INR).

#### Visualizations & Buttons
- **AI Collection Commentary (WF03):** Executive narrative card summarizing key delinquency trends.
- **Grade × Ageing Bucket Heatmap:** Matrix showing rupee concentration across every grade and overdue bucket.
- **Priority Follow-Up Accounts Table:** Multi-select table ranked by overdue days & balance; clicking student name opens `/students/:id`.
- **Header Buttons:**
  - **`Run Collection Analysis`:** Triggers `WF03` AI ageing analysis and updates commentary/heatmap.
  - **`Prepare Reminders (N)`:** Appears when students are checked; stages reminder drafts in `/reminders`.

---

### 4.8 Collection Reminder Dispatcher (`/reminders`)

**Purpose:** Audit and dispatch WhatsApp fee reminders (`WF03`) with automated compliance guardrails.

#### KPI Cards (4 Status Cards)
1. **Sent (whatsapp_mock):** Successfully dispatched reminders.
2. **Skipped: No Consent:** Blocked because guardian has not granted WhatsApp consent.
3. **Skipped: 72h Cooldown:** Prevented duplicate spamming within 72 hours.
4. **Skipped: Zero Balance:** Skipped because student has no pending dues.

#### Controls & Buttons
- **Filter Tabs:** `All`, `sent_mock`, `skipped_no_consent`, `skipped_cooldown`, `skipped_zero_balance` + Search box.
- **Header Button — `Send WhatsApp Reminders (WF03)`:** Opens modal listing students with `> ₹0` balance; shows consent & contact validity indicators; **`Dispatch Reminders`** triggers `WF03` using template `FEE_DUE_REMINDER_V1`.

---

### 4.9 Vendor Payables & 3-Way Match (`/vendor-payables`)

**Purpose:** Ingest vendor invoices (PDF, OCR text, or manual entry), run `WF04` PO/GRN 3-Way Match & duplicate detection, enforce human findings review before approval, and plan due-date payments.

#### KPI Cards (5 AP Overview Strip)
1. **Open Payables Exposure:** Total unpaid, non-rejected vendor invoices.
2. **Awaiting Human Review:** Count of `draft` and `pending_review` invoices.
3. **Approved Unpaid:** Total value of approved bills queued for payment.
4. **Overdue Payables:** Total value past `due_date`.
5. **Due Next 30d / Flags:** Count of bills due in 30 days + count of 3-way match variances/flags.

#### Tabs, Badges & Actions
- **Tabs:** `Invoice Register` | `Payment Planning`.
- **Filters (Register):** Search (`invoice, vendor, PO`) + Status (`All`, `Draft (Staged)`, `Pending Review`, `Approved Unpaid`, `Paid (Demo)`, `Rejected`).
- **Staged Draft Review Display:**
  - Every staged `draft` invoice displays: **`Draft`** badge, **`extraction_confidence` source tag** (e.g., `PDF Upload · 94%` + clickable PDF link), **`three_way_match_status` badge** (`Matched (3-Way OK)`, `Mismatch`, `Not Applicable`, `Price Variance`, `Quantity Variance`, `Missing GRN`), and **auto-expanded `validation_findings`** before approval.
  - **`Findings reviewed` Checkbox:** Must be checked before `Approve Bill` is enabled when `requires_human_review = true`.
- **Row Action Buttons:**
  - **`Approve Bill`:** Opens **Confirm Vendor Bill Approval** modal (showing 3-way match badge, source tag, and validation findings) → calls `approve_wf04_vendor_invoice` RPC and converts open PO budget commitments to actual spend.
  - **`X` (Reject):** Opens rejection reason modal and logs to `audit_logs`.
  - **`Mark as Paid (Demo)`** *(Payment Planning tab)*: Records simulated NEFT/payment reference without initiating real bank transfers.
- **Header Button — `Ingest Vendor Invoice (PDF / OCR)`:** Opens the **Ingest Vendor Invoice (WF04)** modal with **3 tabs**:
  1. **`Upload PDF`:** Drag-and-drop / browse `.pdf` (**Upload Vendor Invoice PDF**), optional `Vendor` and `PO Number`, uploads to Supabase Storage bucket `schoolos-imports` (`vendor-invoices/{schoolId}/{timestamp}-{file}`), and triggers `WF04` with `{ file_url, file_name, submitted_by }`. **`Upload PDF & Run WF04`**.
  2. **`OCR Text`:** Paste raw OCR invoice text → **`Submit to WF04`**.
  3. **`Manual Entry`:** Structured vendor, department, PO, invoice number, dates, subtotal, tax (with live exact-duplicate blocking & suspicious-combination warning) → **`Submit to WF04`**.

---

### 4.10 Procurement, Budgets & Inventory (`/procurement-inventory`)

**Purpose:** End-to-end Request-to-PO flow (`PR → Quotations → PO → GRN → Stock Ledger`) with automated `WF05` budget & low-stock alerts.

#### KPI Cards (5 Procurement Strip)
1. **Open Purchase Requests:** PRs awaiting approval or PO conversion.
2. **POs Pending Approval:** Draft/submitted POs awaiting approval.
3. **Approved / Active POs:** Active approved Purchase Orders.
4. **GRNs Posted:** Total Goods Receipt Notes recorded.
5. **Low-Stock Alerts:** Items at or below reorder threshold.

#### Header Buttons
- **`Issue / Adjust Stock`:** Records stock issuance or physical audit count adjustments in `stock_transactions`.
- **`Post Goods Receipt (GRN)`:** Modal with two tabs: `Itemized PO Receipt` (records accepted/rejected quantities and updates inventory) and `Quick WF05 Alert Check`.
- **`Submit Purchase Request`:** Triggers `WF05` (`PR_SUBMITTED`) to route PR for Principal vs Finance approval based on budget thresholds.

#### Section Actions
- **Budget Utilization Snapshot:** Visual progress bars per department (`Approved` vs `Actual` vs `Open Commitments`).
- **Purchase Requests (PR):** `Approve PR`, `Reject PR`, **`Quotations & PO`** (compare vendor quotes, add quote, select winning quote, convert to PO).
- **Purchase Orders (PO):** **`Approve PO`** (triggers `WF05` `PO_APPROVED` to lock budget commitment).
- **Campus Inventory & Reorder Thresholds:** **`Post GRN`** button per item (triggers `WF05` `GRN_POSTED` to refresh stock & check low-stock alerts).
- **Stock Ledger & Movements:** Chronological audit of receipts, issues, and adjustments.

---

### 4.11 Budget Control & Expense Governance (`/budget-control`)

**Purpose:** Real-time department budget enforcement (`Available = Approved − Actual Spend − Open Commitments`) and expense approval governance.

#### KPI Cards (5 Summary Strip)
1. **Approved Budget:** Total approved budget across departments.
2. **Actual Spend:** Total realized/paid spend.
3. **Open Commitments:** Total locked by approved POs and approved unpaid expenses.
4. **Available Headroom:** Remaining budget (`Approved − Actual − Commitments`; turns rose if negative).
5. **Utilisation & Exceptions:** Overall utilization % + count of threshold/over-budget alerts.

#### Tabs, Exception Panel & Buttons
- **Budget Exceptions Banner:** Highlights departments near/over warning threshold (`>= 80%`) and over-budget expense requests (click any department pill to inspect detail modal).
- **Tabs:** `Department Budgets` | `Expense Approval & Register` | `Commitments Ledger`.
- **Header Buttons:**
  - **`Add Budget`:** Create a new department budget allocation and warning threshold %.
  - **`Submit Expense Request`:** Evaluates real-time department budget headroom before routing.
- **Table Row Buttons:**
  - *Budgets Tab:* **`View`** (opens detail breakdown modal), **`Edit`** (adjust allocation/threshold).
  - *Expenses Tab:* **`Approve`** (Principal-only if over-budget; locks open commitment), **`X` (Reject)** (creates zero commitment), **`Mark Paid (Demo)`** (converts open commitment to actual spend without double-counting).

---

### 4.12 Transport & Fleet Compliance (`/transport`)

**Purpose:** Vehicle registry, 30-day statutory document expiry monitoring, preventive maintenance schedules, fuel logs, and Maker-Checker maintenance lifecycle.

#### KPI Cards (6 Transport Strip)
1. **Total Vehicles**
2. **Available** (ready for route dispatch)
3. **Under Maintenance** (locked from dispatch)
4. **Service Due (≤30d)**
5. **Docs Expiring (≤30d)** (Insurance, Fitness, Permit, Pollution)
6. **Open Maint. Reqs**

#### Header & Fleet Card Buttons
- **Header Buttons** *(Principal / Transport Manager)*: `Add Vehicle`, `Schedule Service`, `Report Vehicle Issue` (triggers `WF05` `MAINTENANCE_SUBMITTED`).
- **Per-Vehicle Card Buttons:**
  - **`Details & Fuel`:** Opens vehicle history drawer/modal (compliance docs, maintenance history, fuel logs, and **Add Fuel Log** form).
  - **`Doc`:** Opens modal to add or renew Insurance / Fitness / Permit / Pollution document.
  - **`Edit`:** Edit vehicle specs, route, driver, odometer, and status.
  - **`Wrench` (Report Issue):** Opens `WF05` issue modal pre-filled with that vehicle's registration.

#### Maintenance Lifecycle & Strict Role Separation (Maker-Checker)
- **Maintenance Requests & Approval Queue:**
  - **`Approve` / `Reject (X)`:**
    - Routine requests (`< ₹10,000` & low/normal/medium priority): Enabled only for **Principal** or **Finance Manager**.
    - High-priority (`high` / `critical`) or `>= ₹10,000` requests: Enabled **strictly for Principal**.
    - **Transport Manager** cannot approve/reject their own requests and sees an `Awaiting Principal / Finance` (or `Awaiting Principal Approval`) status badge.
  - **`Start Work`** *(Transport Manager / Principal, on `approved` requests)*: Moves request to `in_progress` and locks vehicle status to `maintenance`.
  - **`Complete`** *(Transport Manager / Principal, on `in_progress` requests)*: Captures actual cost, completion odometer, and completion date, then releases vehicle back to `available`.
- **Scheduled Preventive Maintenance:** **`Raise Req`** (converts due schedule into a `WF05` maintenance request), **`Mark Done`** (marks service completed).

---

### 4.13 Automation & Audit Monitor (`/workflow-monitor`)

**Purpose:** Live technical observability across `WF01`–`WF07` executions, watchdog recovery (`WF07`), and append-only audit stream.

#### KPI Cards (3 Run Summary Strip)
1. **Succeeded Runs**
2. **Queued / Running**
3. **Failed Runs**

#### Tabs & Buttons
- **Header Buttons:** `Refresh`, **`Run Watchdog Sweep (WF07)`** (scans for stuck/timed-out runs and triggers recovery).
- **Tabs:** `Workflow Executions` (expandable rows showing `output_summary` JSON, step timings, and **`Retry`** button on failed runs) | `Immutable Audit Feed`.

---

### 4.14 Financial / Operational Reports (`/reports`)

**Purpose:** Management-ready Daily Collection and Ageing Reports with CSV/Print export and `WF06` report generation.

#### KPI Cards & Tabs
- **3 Summary KPIs:** `Total Amount`, `Collection Rate (%)`, `Report Date`.
- **Executive Brief Banner:** Latest `WF06` brief + structured payload KPIs.
- **Tabs:** `Daily Collection Report` (Grade-wise Collection vs Outstanding chart & table) | `Ageing Report` (Ageing Bucket breakdown).
- **Header Controls & Buttons:** Date Picker, **`Export CSV`**, **`Print / PDF`**, **`Generate Daily Report`** (`WF06`, Principal & Finance Manager).
- **Historical Daily Reports:** Clickable list of past generated reports to reload any historical snapshot.

---

### 4.15 Audit Trail (`/audit-trail`)

**Purpose:** Immutable, append-only compliance log of every approval, rejection, alert resolution, consent update, and workflow event.

- **Role Scoping Badge:** Principal sees full governance audit; Finance Manager sees financial audit scope; System Admin sees technical execution & error logs only.
- **Filters:** Search (`user, action, or entity`), `Role Filter` (`Principal`, `Finance Manager`, `School Admin`, `System Admin`, `Automation (n8n)`), `Workflow Event Filter` (`WF01`–`WF07`).
- **Expandable Rows:** Click any audit row to inspect before/after JSON payloads and metadata.

---

## 5. Automated Workflows Quick Reference (`WF01`–`WF07`)

| Code | Workflow Name | Triggered From | Core Function |
|---|---|---|---|
| **WF01** | Fee & Student Import | `/fees` (`Import Fees`) | Parses uploaded `.csv`/`.xlsx` from `schoolos-imports` to stage/update students, guardians & fee invoices. |
| **WF02** | Bank Statement Reconciliation | `/bank-import`, `/reconciliation` | Ingests PDF/Excel/CSV bank statements, computes deterministic + AI confidence scores, flags `possible`/`unmatched` items for human review. |
| **WF03** | Collection Analysis & Reminders | `/intelligence`, `/fees`, `/reminders`, `/students/:id` | Computes grade × ageing risk commentary and dispatches WhatsApp reminders (`whatsapp_mock`) honoring consent, 72h cooldown & non-zero balance. |
| **WF04** | Vendor Invoice & 3-Way Match | `/vendor-payables` (`Ingest Vendor Invoice`) | Extracts PDF/OCR/manual vendor bills, runs PO/GRN 3-way match (`matched`/`mismatch`/`not_applicable`), stages `draft` for Finance approval. |
| **WF05** | Cross-Module Approval Router | `/procurement-inventory`, `/transport` | Routes `PR_SUBMITTED`, `PO_APPROVED`, `GRN_POSTED`, and `MAINTENANCE_SUBMITTED` against budget thresholds & duplicate checks. |
| **WF06** | Daily Sweep & Executive Digest | TopBar (`Run Daily Sweep`), `/dashboard`, `/reports` | Refreshes overdue ageing, checks fleet doc/service expiries, and generates Executive Digest & Daily Reports. |
| **WF07** | Watchdog & Exception Recovery | `/workflow-monitor` (`Run Watchdog Sweep`) | Monitors stuck/timed-out workflow runs and logs operational exceptions. |
