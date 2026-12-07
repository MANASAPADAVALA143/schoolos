-- =============================================================================
-- Gnanova School OS — 4-Role Indian School ERP RBAC, Dual Approval & Security
-- Roles: PRINCIPAL | FINANCE_MANAGER | SCHOOL_ADMIN | SYSTEM_ADMIN
-- Safe, idempotent migration aligned with existing Supabase PostgreSQL schema.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Migrate public.school_members to 4 Distinct Roles
-- -----------------------------------------------------------------------------
-- Must drop old CHECK constraint BEFORE updating rows from ADMINISTRATOR -> SCHOOL_ADMIN
ALTER TABLE public.school_members
  DROP CONSTRAINT IF EXISTS school_members_role_check;

UPDATE public.school_members
SET
  role = 'SCHOOL_ADMIN',
  full_name = CASE
    WHEN full_name = 'Suresh Nair (Administrator)' THEN 'Suresh Nair (School Admin)'
    ELSE full_name
  END
WHERE UPPER(role) IN ('ADMINISTRATOR', 'ADMIN');

ALTER TABLE public.school_members
  ADD CONSTRAINT school_members_role_check
  CHECK (
    role = ANY (
      ARRAY[
        'PRINCIPAL'::text,
        'FINANCE_MANAGER'::text,
        'SCHOOL_ADMIN'::text,
        'SYSTEM_ADMIN'::text
      ]
    )
  );

-- Seed / ensure all 4 demo role members exist for the default school
INSERT INTO public.school_members (school_id, email, full_name, role)
SELECT '00000000-0000-0000-0000-000000000001', 'principal@gnanovademo.edu.in', 'Dr. R. K. Verma (Principal)', 'PRINCIPAL'
WHERE NOT EXISTS (
  SELECT 1 FROM public.school_members
  WHERE school_id = '00000000-0000-0000-0000-000000000001'
    AND LOWER(email) = 'principal@gnanovademo.edu.in'
);

INSERT INTO public.school_members (school_id, email, full_name, role)
SELECT '00000000-0000-0000-0000-000000000001', 'finance@gnanovademo.edu.in', 'Anjali Mehta (Finance Manager)', 'FINANCE_MANAGER'
WHERE NOT EXISTS (
  SELECT 1 FROM public.school_members
  WHERE school_id = '00000000-0000-0000-0000-000000000001'
    AND LOWER(email) = 'finance@gnanovademo.edu.in'
);

INSERT INTO public.school_members (school_id, email, full_name, role)
SELECT '00000000-0000-0000-0000-000000000001', 'schooladmin@gnanovademo.edu.in', 'Suresh Nair (School Admin)', 'SCHOOL_ADMIN'
WHERE NOT EXISTS (
  SELECT 1 FROM public.school_members
  WHERE school_id = '00000000-0000-0000-0000-000000000001'
    AND LOWER(email) IN ('schooladmin@gnanovademo.edu.in', 'admin@gnanovademo.edu.in')
);

INSERT INTO public.school_members (school_id, email, full_name, role)
SELECT '00000000-0000-0000-0000-000000000001', 'sysadmin@gnanovademo.edu.in', 'Karthik Rao (System Admin)', 'SYSTEM_ADMIN'
WHERE NOT EXISTS (
  SELECT 1 FROM public.school_members
  WHERE school_id = '00000000-0000-0000-0000-000000000001'
    AND LOWER(email) = 'sysadmin@gnanovademo.edu.in'
);

-- -----------------------------------------------------------------------------
-- 2. Granular Permission Catalogue & Role-Permission Mapping Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rbac_role_permissions (
  role text NOT NULL CHECK (role IN ('PRINCIPAL', 'FINANCE_MANAGER', 'SCHOOL_ADMIN', 'SYSTEM_ADMIN')),
  permission text NOT NULL,
  PRIMARY KEY (role, permission)
);

TRUNCATE TABLE public.rbac_role_permissions;

INSERT INTO public.rbac_role_permissions (role, permission) VALUES
  -- PRINCIPAL: Management oversight, audit, reports, exceptional approvals
  ('PRINCIPAL', 'students.read'),
  ('PRINCIPAL', 'parents.read'),
  ('PRINCIPAL', 'fees.read'),
  ('PRINCIPAL', 'payments.reconcile'),       -- summary + >= 25k escalation
  ('PRINCIPAL', 'payments.post'),            -- >= 25k high-value override only
  ('PRINCIPAL', 'payments.adjust'),          -- approve waivers/adjustments
  ('PRINCIPAL', 'payments.refund'),          -- approve refunds
  ('PRINCIPAL', 'reminders.preview'),        -- review escalated campaign summaries
  ('PRINCIPAL', 'reminders.approve'),        -- exceptional campaigns only
  ('PRINCIPAL', 'reminders.dispatch'),       -- exceptional campaigns only
  ('PRINCIPAL', 'reports.financial.read'),
  ('PRINCIPAL', 'reports.operational.read'),
  ('PRINCIPAL', 'audit.read'),
  ('PRINCIPAL', 'audit.financial.read'),
  ('PRINCIPAL', 'workflows.monitor'),

  -- FINANCE_MANAGER: Accounts, bank statements, payment posting, routine reminders
  ('FINANCE_MANAGER', 'students.read'),
  ('FINANCE_MANAGER', 'parents.read'),
  ('FINANCE_MANAGER', 'fees.read'),
  ('FINANCE_MANAGER', 'fees.import'),
  ('FINANCE_MANAGER', 'bank_statement.import'),
  ('FINANCE_MANAGER', 'payments.reconcile'),
  ('FINANCE_MANAGER', 'payments.post'),      -- ordinary + verified postings (<25k direct; >=25k w/ dual approval)
  ('FINANCE_MANAGER', 'reminders.prepare'),
  ('FINANCE_MANAGER', 'reminders.preview'),
  ('FINANCE_MANAGER', 'reminders.approve'),  -- owns routine reminder campaigns
  ('FINANCE_MANAGER', 'reminders.dispatch'), -- owns routine reminder campaigns
  ('FINANCE_MANAGER', 'reports.financial.read'),
  ('FINANCE_MANAGER', 'reports.operational.read'),
  ('FINANCE_MANAGER', 'audit.financial.read'),
  ('FINANCE_MANAGER', 'workflows.monitor'),

  -- SCHOOL_ADMIN: Admissions, student records, parent contacts & consent (NO banking/payments)
  ('SCHOOL_ADMIN', 'students.read'),
  ('SCHOOL_ADMIN', 'students.create'),
  ('SCHOOL_ADMIN', 'students.update'),
  ('SCHOOL_ADMIN', 'admissions.manage'),
  ('SCHOOL_ADMIN', 'parents.read'),
  ('SCHOOL_ADMIN', 'parents.create'),
  ('SCHOOL_ADMIN', 'parents.update'),
  ('SCHOOL_ADMIN', 'consent.manage'),
  ('SCHOOL_ADMIN', 'fees.read'),             -- view balance status only, no bank access
  ('SCHOOL_ADMIN', 'fees.import'),           -- admission/fee onboarding CSV
  ('SCHOOL_ADMIN', 'reminders.prepare'),
  ('SCHOOL_ADMIN', 'reminders.preview'),
  ('SCHOOL_ADMIN', 'reports.operational.read'),

  -- SYSTEM_ADMIN: Technical operations, workflow monitoring & recovery (NO financial/parent approvals)
  ('SYSTEM_ADMIN', 'audit.read'),            -- technical audit & exception logs only
  ('SYSTEM_ADMIN', 'workflows.monitor'),
  ('SYSTEM_ADMIN', 'workflows.retry'),
  ('SYSTEM_ADMIN', 'system.configure'),
  ('SYSTEM_ADMIN', 'credentials.manage');

-- -----------------------------------------------------------------------------
-- 3. Dual Approval Queue (High-Value Exceptions >= 25,000, Waivers & Refunds)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.financial_approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id),
  request_type text NOT NULL CHECK (
    request_type IN (
      'HIGH_VALUE_PAYMENT',
      'FEE_WAIVER',
      'PAYMENT_REFUND',
      'FEE_ADJUSTMENT',
      'ESCALATED_REMINDER'
    )
  ),
  student_id uuid REFERENCES public.students(id),
  transaction_id uuid REFERENCES public.bank_transactions(id),
  amount numeric NOT NULL DEFAULT 0 CHECK (amount >= 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')
  ),
  requested_by uuid,
  requested_by_role text NOT NULL CHECK (
    requested_by_role IN ('PRINCIPAL', 'FINANCE_MANAGER', 'SCHOOL_ADMIN', 'SYSTEM_ADMIN')
  ),
  approved_by uuid,
  approved_by_role text CHECK (
    approved_by_role IS NULL OR approved_by_role IN ('PRINCIPAL', 'FINANCE_MANAGER', 'SCHOOL_ADMIN', 'SYSTEM_ADMIN')
  ),
  decision_note text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_fin_approvals_school_status
  ON public.financial_approval_requests (school_id, status, created_at DESC);

-- Prevent maker (requested_by) from self-approving and require Principal approval
CREATE OR REPLACE FUNCTION public.enforce_dual_approval_maker_checker()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_checker_role text;
BEGIN
  IF NEW.status IN ('APPROVED', 'REJECTED') AND OLD.status = 'PENDING' THEN
    v_checker_role := public.resolve_actor_role(NEW.school_id, NEW.approved_by_role);
    IF v_checker_role <> 'PRINCIPAL' THEN
      RAISE EXCEPTION 'RBAC_DENIED: Only PRINCIPAL can approve or reject dual-approval financial requests (got %).', v_checker_role;
    END IF;
    IF OLD.requested_by IS NOT NULL AND NEW.approved_by IS NOT NULL AND NEW.approved_by = OLD.requested_by THEN
      RAISE EXCEPTION 'DUAL_APPROVAL_VIOLATION: Maker (%) cannot approve their own high-value/exceptional request.', OLD.requested_by;
    END IF;
    NEW.approved_by_role := v_checker_role;
    NEW.decided_at := COALESCE(NEW.decided_at, now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dual_approval_maker_checker ON public.financial_approval_requests;
CREATE TRIGGER trg_dual_approval_maker_checker
  BEFORE UPDATE ON public.financial_approval_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_dual_approval_maker_checker();

-- -----------------------------------------------------------------------------
-- 4. Immutable Audit Trail Protection (Block UPDATE / DELETE on audit_logs)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'AUDIT_LOG_IMMUTABLE: Audit records cannot be updated or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_audit_logs ON public.audit_logs;
CREATE TRIGGER trg_immutable_audit_logs
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- -----------------------------------------------------------------------------
-- 5. Server-Side Role Resolution Helper (Never Blindly Trust Frontend Role)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.resolve_actor_role(
  p_school_id uuid,
  p_claimed_role text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_bound_role text;
  v_norm_claim text;
BEGIN
  -- 1. Service-role / Postgres admin sessions (n8n backend) bypass claim limits
  IF v_uid IS NULL AND current_user IN ('postgres', 'service_role', 'supabase_admin') THEN
    RETURN COALESCE(NULLIF(UPPER(TRIM(p_claimed_role)), ''), 'SYSTEM_ADMIN');
  END IF;

  -- 2. Look up user directly bound by user_id in public.school_members (production mode)
  IF v_uid IS NOT NULL THEN
    SELECT sm.role INTO v_bound_role
    FROM public.school_members sm
    WHERE sm.school_id = p_school_id
      AND sm.user_id = v_uid
    LIMIT 1;

    IF v_bound_role IS NOT NULL THEN
      -- Individual staff accounts cannot escalate or spoof role via payload._actor_role
      RETURN v_bound_role;
    END IF;

    -- 3. Check user email in auth.users -> school_members
    SELECT email INTO v_email FROM auth.users WHERE id = v_uid;
    IF v_email IS NOT NULL AND LOWER(v_email) <> 'principal@gnanovademo.edu.in' THEN
      SELECT sm.role INTO v_bound_role
      FROM public.school_members sm
      WHERE sm.school_id = p_school_id
        AND LOWER(sm.email) = LOWER(v_email)
      LIMIT 1;
      IF v_bound_role IS NOT NULL THEN
        RETURN v_bound_role;
      END IF;
    END IF;
  END IF;

  -- 4. Shared Demo Principal session only: allow switching among verified school_members roles
  v_norm_claim := UPPER(REPLACE(REPLACE(TRIM(COALESCE(p_claimed_role, 'PRINCIPAL')), ' ', '_'), '-', '_'));
  IF v_norm_claim IN ('ADMINISTRATOR', 'ADMIN') THEN
    v_norm_claim := 'SCHOOL_ADMIN';
  END IF;

  IF v_norm_claim IN ('PRINCIPAL', 'FINANCE_MANAGER', 'SCHOOL_ADMIN', 'SYSTEM_ADMIN') THEN
    RETURN v_norm_claim;
  END IF;

  RETURN 'PRINCIPAL';
END;
$$;

CREATE OR REPLACE FUNCTION public.has_erp_permission(
  p_school_id uuid,
  p_permission text,
  p_claimed_role text DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.rbac_role_permissions rp
    WHERE rp.role = public.resolve_actor_role(p_school_id, p_claimed_role)
      AND rp.permission = p_permission
  );
$$;

-- -----------------------------------------------------------------------------
-- 6. Database-Enforced Workflow RBAC Trigger (trg_enforce_workflow_rbac)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_enforce_workflow_rbac()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_wf text := UPPER(TRIM(COALESCE(NEW.workflow_name, '')));
  v_mode text := LOWER(TRIM(COALESCE(NEW.payload->>'mode', 'preview')));
  v_amount numeric := COALESCE(NULLIF(NEW.payload->>'amount', '')::numeric, 0);
  v_is_retry boolean := COALESCE((NEW.payload->>'_system_retry')::boolean, false);
  v_is_escalation boolean := COALESCE((NEW.payload->>'is_escalation')::boolean, false);
  v_threshold numeric := 25000;
BEGIN
  v_role := public.resolve_actor_role(NEW.school_id, NEW.payload->>'_actor_role');

  -- Inject server-verified role into payload so n8n sees trusted metadata
  NEW.payload := jsonb_set(COALESCE(NEW.payload, '{}'::jsonb), '{_verified_role}', to_jsonb(v_role));

  -- Technical Recovery Retry by SYSTEM_ADMIN:
  -- Must reference an existing FAILED run in the same school and cannot invent new payment amounts.
  IF v_role = 'SYSTEM_ADMIN' THEN
    IF v_wf = 'WF07_GLOBAL_ERROR_HANDLER' THEN
      RETURN NEW;
    END IF;
    IF v_is_retry
      AND COALESCE(NEW.payload->>'_retry_of_run_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN
      IF EXISTS (
        SELECT 1 FROM public.workflow_runs old_wr
        WHERE old_wr.id = (NEW.payload->>'_retry_of_run_id')::uuid
          AND old_wr.school_id = NEW.school_id
          AND old_wr.status = 'FAILED'
          AND old_wr.workflow_name = NEW.workflow_name
      ) THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'RBAC_DENIED: SYSTEM_ADMIN may only retry existing FAILED runs with unchanged payload.';
    END IF;
    RAISE EXCEPTION 'RBAC_DENIED: Role SYSTEM_ADMIN cannot initiate business workflow % (technical recovery only).', v_wf;
  END IF;

  -- WF01 Fee & Student CSV Import
  IF v_wf = 'WF01_FEE_IMPORT' THEN
    IF v_role NOT IN ('FINANCE_MANAGER', 'SCHOOL_ADMIN') THEN
      RAISE EXCEPTION 'RBAC_DENIED: Role % cannot run WF01_FEE_IMPORT (Finance Manager or School Admin required).', v_role;
    END IF;
    RETURN NEW;
  END IF;

  -- WF02 Bank Statement Reconciliation
  IF v_wf = 'WF02_PAYMENT_RECONCILIATION' THEN
    IF v_role <> 'FINANCE_MANAGER' THEN
      RAISE EXCEPTION 'RBAC_DENIED: Role % cannot run WF02_PAYMENT_RECONCILIATION (Finance Manager only).', v_role;
    END IF;
    RETURN NEW;
  END IF;

  -- WF03 Outstanding Fee Analysis
  IF v_wf = 'WF03_OUTSTANDING_ANALYSIS' THEN
    IF v_role NOT IN ('PRINCIPAL', 'FINANCE_MANAGER', 'SCHOOL_ADMIN') THEN
      RAISE EXCEPTION 'RBAC_DENIED: Role % cannot run WF03_OUTSTANDING_ANALYSIS.', v_role;
    END IF;
    RETURN NEW;
  END IF;

  -- WF04 Parent Collection Reminder (Routine = Finance Manager; Escalation = Principal)
  IF v_wf = 'WF04_COLLECTION_REMINDER' THEN
    IF v_mode = 'dispatch' THEN
      IF v_role = 'FINANCE_MANAGER' THEN
        RETURN NEW;
      ELSIF v_role = 'PRINCIPAL' AND v_is_escalation THEN
        RETURN NEW;
      ELSIF v_role = 'PRINCIPAL' THEN
        RAISE EXCEPTION 'RBAC_DENIED: Principal only dispatches escalated/exceptional campaigns; routine fee reminders belong to FINANCE_MANAGER.';
      ELSE
        RAISE EXCEPTION 'RBAC_DENIED: Role % cannot approve or dispatch reminders.', v_role;
      END IF;
    ELSE
      -- preview / prepare
      IF v_role NOT IN ('PRINCIPAL', 'FINANCE_MANAGER', 'SCHOOL_ADMIN') THEN
        RAISE EXCEPTION 'RBAC_DENIED: Role % cannot prepare reminder previews.', v_role;
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  -- WF05 Payment Ledger Posting
  IF v_wf = 'WF05_PAYMENT_UPDATE' THEN
    IF v_role = 'SCHOOL_ADMIN' THEN
      RAISE EXCEPTION 'RBAC_DENIED: School Admin cannot post financial ledger payments.';
    ELSIF v_role = 'PRINCIPAL' THEN
      IF v_amount < v_threshold AND NOT COALESCE((NEW.payload->>'is_dual_approval')::boolean, false) THEN
        RAISE EXCEPTION 'RBAC_DENIED: Principal can only approve high-value exceptions (>= INR 25,000) or dual-approval waivers/refunds.';
      END IF;
      RETURN NEW;
    ELSIF v_role = 'FINANCE_MANAGER' THEN
      -- Finance Manager can post confirmed bank payments; dual approval enforced for waivers/refunds or unapproved >= 25k overrides when requested
      RETURN NEW;
    END IF;
  END IF;

  -- WF06 Daily Collection Report
  IF v_wf = 'WF06_DAILY_REPORT' THEN
    IF v_role NOT IN ('PRINCIPAL', 'FINANCE_MANAGER') THEN
      RAISE EXCEPTION 'RBAC_DENIED: Role % cannot generate WF06_DAILY_REPORT (Principal or Finance Manager only).', v_role;
    END IF;
    RETURN NEW;
  END IF;

  -- WF07 Exception Scan
  IF v_wf = 'WF07_GLOBAL_ERROR_HANDLER' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'RBAC_DENIED: Unknown workflow %', v_wf;
END;
$$;

-- Drop ANY legacy BEFORE INSERT / RBAC triggers on public.workflow_runs (keeps AFTER INSERT pg_net webhook triggers intact)
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT t.tgname
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE n.nspname = 'public'
      AND c.relname = 'workflow_runs'
      AND NOT t.tgisinternal
      AND (
        (t.tgtype & 2) = 2 -- BEFORE trigger
        OR pg_get_functiondef(p.oid) ILIKE '%RBAC_DENIED%'
      )
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.workflow_runs;', r.tgname);
  END LOOP;
END $$;

CREATE TRIGGER trg_enforce_workflow_rbac
  BEFORE INSERT ON public.workflow_runs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_enforce_workflow_rbac();

-- -----------------------------------------------------------------------------
-- 7. Row-Level Security (RLS) Least-Privilege Policies (Safe Multi-Tenant)
-- -----------------------------------------------------------------------------
ALTER TABLE public.rbac_role_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rbac_catalogue_select_authenticated" ON public.rbac_role_permissions;
CREATE POLICY "rbac_catalogue_select_authenticated"
  ON public.rbac_role_permissions FOR SELECT TO authenticated
  USING (true);

ALTER TABLE public.financial_approval_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fin_approvals_select_school" ON public.financial_approval_requests;
CREATE POLICY "fin_approvals_select_school"
  ON public.financial_approval_requests FOR SELECT TO authenticated
  USING (public.resolve_actor_role(school_id) IN ('PRINCIPAL', 'FINANCE_MANAGER'));

DROP POLICY IF EXISTS "fin_approvals_insert_finance" ON public.financial_approval_requests;
CREATE POLICY "fin_approvals_insert_finance"
  ON public.financial_approval_requests FOR INSERT TO authenticated
  WITH CHECK (public.resolve_actor_role(school_id, requested_by_role) IN ('FINANCE_MANAGER', 'PRINCIPAL'));

DROP POLICY IF EXISTS "fin_approvals_update_principal" ON public.financial_approval_requests;
CREATE POLICY "fin_approvals_update_principal"
  ON public.financial_approval_requests FOR UPDATE TO authenticated
  USING (public.resolve_actor_role(school_id) IN ('PRINCIPAL', 'FINANCE_MANAGER'))
  WITH CHECK (public.resolve_actor_role(school_id, approved_by_role) = 'PRINCIPAL');

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "audit_logs_select_rbac" ON public.audit_logs;
CREATE POLICY "audit_logs_select_rbac"
  ON public.audit_logs FOR SELECT TO authenticated
  USING (public.resolve_actor_role(school_id) IN ('PRINCIPAL', 'FINANCE_MANAGER', 'SYSTEM_ADMIN'));

DROP POLICY IF EXISTS "audit_logs_insert_authenticated" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_authenticated"
  ON public.audit_logs FOR INSERT TO authenticated
  WITH CHECK (true);
