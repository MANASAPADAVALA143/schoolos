-- =============================================================================
-- Gnanova School OS — Production Scalability & Reliability Hardening Migration
-- Aligned directly with current Supabase schema (public.audit_logs.entity_id uuid, etc.)
-- =============================================================================

-- 1. Allow native 'REJECTED' status on public.reminders (eliminates fallback to BLOCKED_NO_CONSENT)
ALTER TABLE public.reminders
  DROP CONSTRAINT IF EXISTS reminders_status_check;

ALTER TABLE public.reminders
  ADD CONSTRAINT reminders_status_check
  CHECK (
    status = ANY (
      ARRAY[
        'PENDING_APPROVAL'::text,
        'BLOCKED_NO_CONSENT'::text,
        'BLOCKED_INVALID_CONTACT'::text,
        'APPROVED'::text,
        'REJECTED'::text,
        'SENT'::text,
        'FAILED'::text
      ]
    )
  );

-- 2. High-Selectivity Composite Indexes for Multi-Tenant School Queries
CREATE INDEX IF NOT EXISTS idx_students_school_adm
  ON public.students (school_id, admission_number);

CREATE INDEX IF NOT EXISTS idx_guardians_student_id
  ON public.guardians (student_id);

CREATE INDEX IF NOT EXISTS idx_fee_invoices_student_status_due
  ON public.fee_invoices (student_id, status, due_date);

CREATE INDEX IF NOT EXISTS idx_payments_school_date_ref
  ON public.payments (school_id, payment_date DESC, transaction_reference);

CREATE INDEX IF NOT EXISTS idx_payment_allocations_payment_invoice
  ON public.payment_allocations (payment_id, invoice_id);

CREATE INDEX IF NOT EXISTS idx_bank_transactions_school_ref
  ON public.bank_transactions (school_id, bank_reference);

CREATE INDEX IF NOT EXISTS idx_reconciliations_school_status
  ON public.reconciliations (school_id, match_status);

CREATE INDEX IF NOT EXISTS idx_reminders_school_status_student
  ON public.reminders (school_id, status, student_id);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_school_executed
  ON public.workflow_runs (school_id, executed_at DESC);

-- Partial index keeps active-job monitoring & stale run sweeping O(1)
CREATE INDEX IF NOT EXISTS idx_workflow_runs_active_status
  ON public.workflow_runs (status, executed_at)
  WHERE status IN ('PENDING', 'RUNNING');

CREATE INDEX IF NOT EXISTS idx_audit_logs_school_action_ts
  ON public.audit_logs (school_id, action, "timestamp" DESC);

CREATE INDEX IF NOT EXISTS idx_school_members_school_email
  ON public.school_members (school_id, LOWER(email));

-- 3. Stale Workflow Run Timeout Sweeper (Prevents runs staying PENDING/RUNNING forever)
CREATE OR REPLACE FUNCTION public.sweep_stale_workflow_runs(
  p_max_age interval DEFAULT interval '2 minutes'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_swept integer := 0;
  v_rec record;
BEGIN
  FOR v_rec IN
    UPDATE public.workflow_runs wr
       SET status = 'FAILED',
           executed_at = now(),
           result_payload = jsonb_build_object(
             'error', 'STALE_RUN_TIMEOUT: Workflow did not finish within allowed window.',
             'failed_node', 'pg_cron_stale_sweeper',
             'previous_status', wr.status
           )
     WHERE wr.status IN ('PENDING', 'RUNNING')
       AND wr.executed_at < (now() - p_max_age)
     RETURNING wr.id, wr.school_id, wr.workflow_name
  LOOP
    v_swept := v_swept + 1;
    INSERT INTO public.audit_logs (
      school_id,
      action,
      entity_type,
      entity_id,
      metadata
    ) VALUES (
      v_rec.school_id,
      'WORKFLOW_EXCEPTION',
      'WORKFLOW_RUN',
      v_rec.id,
      jsonb_build_object(
        'workflow_name', v_rec.workflow_name,
        'error_message', 'Marked FAILED by sweep_stale_workflow_runs()',
        'swept_at', now()
      )
    );
  END LOOP;

  RETURN v_swept;
END;
$$;

-- Optional (enable pg_cron extension in Supabase first):
-- SELECT cron.schedule(
--   'gnanova-sweep-stale-workflows',
--   '* * * * *',
--   $$SELECT public.sweep_stale_workflow_runs(interval '2 minutes');$$
-- );

-- 4. Production Go-Live Hardening Note (Per-User Auth -> school_members RBAC):
-- When switching from the shared Demo Login to individual staff Auth accounts,
-- resolve role from `auth.uid()` inside `public.school_members` rather than
-- reading `payload._actor_role`:
--   SELECT sm.role INTO v_actor_role
--   FROM public.school_members sm
--   WHERE sm.school_id = NEW.school_id
--     AND sm.user_id = auth.uid()
--   LIMIT 1;
