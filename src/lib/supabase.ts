import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { hasPermission, type Capability, type UserRole } from './rbac';

export type ConsentStatusDb = 'GRANTED' | 'PENDING' | 'REVOKED';
export type InvoiceStatusDb = 'UNPAID' | 'PARTIAL' | 'PAID' | 'OVERDUE';
export type MatchStatusDb = 'MATCHED' | 'POSSIBLE_MATCH' | 'UNMATCHED' | 'DUPLICATE';
export type ReminderStatusDb =
  | 'PENDING_APPROVAL'
  | 'BLOCKED_NO_CONSENT'
  | 'BLOCKED_INVALID_CONTACT'
  | 'APPROVED'
  | 'REJECTED'
  | 'SENT';
export type WorkflowStatusDb = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';

export type WorkflowName =
  | 'WF01_FEE_IMPORT'
  | 'WF02_PAYMENT_RECONCILIATION'
  | 'WF03_OUTSTANDING_ANALYSIS'
  | 'WF04_COLLECTION_REMINDER'
  | 'WF05_PAYMENT_UPDATE'
  | 'WF06_DAILY_REPORT'
  | 'WF07_GLOBAL_ERROR_HANDLER';

export type ApprovalRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type ApprovalRequestType =
  | 'HIGH_VALUE_PAYMENT'
  | 'FEE_WAIVER'
  | 'PAYMENT_REFUND'
  | 'FEE_ADJUSTMENT'
  | 'ESCALATED_REMINDER';

export type FinancialApprovalRequestRow = {
  id: string;
  school_id: string;
  request_type: ApprovalRequestType;
  student_id: string | null;
  transaction_id: string | null;
  amount: number;
  reason: string;
  status: ApprovalRequestStatus;
  requested_by: string | null;
  requested_by_role: UserRole;
  approved_by: string | null;
  approved_by_role: UserRole | null;
  decision_note: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  decided_at: string | null;
};

export interface Database {
  public: {
    Tables: {
      schools: {
        Row: {
          id: string;
          name: string;
          academic_year: string;
        };
        Insert: {
          id?: string;
          name: string;
          academic_year: string;
        };
        Update: {
          id?: string;
          name?: string;
          academic_year?: string;
        };
        Relationships: [];
      };
      school_members: {
        Row: {
          id: string;
          school_id: string;
          user_id: string | null;
          email: string;
          full_name: string;
          role: UserRole;
          created_at?: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          user_id?: string | null;
          email: string;
          full_name: string;
          role: UserRole;
        };
        Update: {
          id?: string;
          school_id?: string;
          user_id?: string | null;
          email?: string;
          full_name?: string;
          role?: UserRole;
        };
        Relationships: [
          {
            foreignKeyName: 'school_members_school_id_fkey';
            columns: ['school_id'];
            referencedRelation: 'schools';
            referencedColumns: ['id'];
          }
        ];
      };
      students: {
        Row: {
          id: string;
          school_id: string;
          admission_number: string;
          name: string;
          grade: number | string;
          section: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          admission_number: string;
          name: string;
          grade: number | string;
          section: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          admission_number?: string;
          name?: string;
          grade?: number | string;
          section?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'students_school_id_fkey';
            columns: ['school_id'];
            referencedRelation: 'schools';
            referencedColumns: ['id'];
          }
        ];
      };
      guardians: {
        Row: {
          id: string;
          student_id: string;
          name: string;
          contact: string;
          consent_status: ConsentStatusDb;
        };
        Insert: {
          id?: string;
          student_id: string;
          name: string;
          contact: string;
          consent_status?: ConsentStatusDb;
        };
        Update: {
          id?: string;
          student_id?: string;
          name?: string;
          contact?: string;
          consent_status?: ConsentStatusDb;
        };
        Relationships: [
          {
            foreignKeyName: 'guardians_student_id_fkey';
            columns: ['student_id'];
            referencedRelation: 'students';
            referencedColumns: ['id'];
          }
        ];
      };
      fee_categories: {
        Row: {
          id: string;
          name: string;
          description: string | null;
        };
        Insert: {
          id?: string;
          name: string;
          description?: string | null;
        };
        Update: {
          id?: string;
          name?: string;
          description?: string | null;
        };
        Relationships: [];
      };
      fee_invoices: {
        Row: {
          id: string;
          student_id: string;
          invoice_number: string;
          due_date: string;
          total_amount: number;
          paid_amount: number;
          status: InvoiceStatusDb;
        };
        Insert: {
          id?: string;
          student_id: string;
          invoice_number: string;
          due_date: string;
          total_amount: number;
          paid_amount?: number;
          status?: InvoiceStatusDb;
        };
        Update: {
          id?: string;
          student_id?: string;
          invoice_number?: string;
          due_date?: string;
          total_amount?: number;
          paid_amount?: number;
          status?: InvoiceStatusDb;
        };
        Relationships: [
          {
            foreignKeyName: 'fee_invoices_student_id_fkey';
            columns: ['student_id'];
            referencedRelation: 'students';
            referencedColumns: ['id'];
          }
        ];
      };
      fee_invoice_items: {
        Row: {
          id: string;
          invoice_id: string;
          category_id: string;
          amount: number;
        };
        Insert: {
          id?: string;
          invoice_id: string;
          category_id: string;
          amount: number;
        };
        Update: {
          id?: string;
          invoice_id?: string;
          category_id?: string;
          amount?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'fee_invoice_items_invoice_id_fkey';
            columns: ['invoice_id'];
            referencedRelation: 'fee_invoices';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'fee_invoice_items_category_id_fkey';
            columns: ['category_id'];
            referencedRelation: 'fee_categories';
            referencedColumns: ['id'];
          }
        ];
      };
      payments: {
        Row: {
          id: string;
          school_id: string;
          student_id: string;
          transaction_reference: string;
          amount: number;
          payment_date: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          student_id: string;
          transaction_reference: string;
          amount: number;
          payment_date: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          student_id?: string;
          transaction_reference?: string;
          amount?: number;
          payment_date?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'payments_student_id_fkey';
            columns: ['student_id'];
            referencedRelation: 'students';
            referencedColumns: ['id'];
          }
        ];
      };
      payment_allocations: {
        Row: {
          id: string;
          payment_id: string;
          invoice_id: string;
          allocated_amount: number;
        };
        Insert: {
          id?: string;
          payment_id: string;
          invoice_id: string;
          allocated_amount: number;
        };
        Update: {
          id?: string;
          payment_id?: string;
          invoice_id?: string;
          allocated_amount?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'payment_allocations_payment_id_fkey';
            columns: ['payment_id'];
            referencedRelation: 'payments';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'payment_allocations_invoice_id_fkey';
            columns: ['invoice_id'];
            referencedRelation: 'fee_invoices';
            referencedColumns: ['id'];
          }
        ];
      };
      bank_transactions: {
        Row: {
          id: string;
          school_id: string;
          bank_reference: string;
          date: string;
          amount: number;
          description: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          bank_reference: string;
          date: string;
          amount: number;
          description?: string | null;
        };
        Update: {
          id?: string;
          school_id?: string;
          bank_reference?: string;
          date?: string;
          amount?: number;
          description?: string | null;
        };
        Relationships: [];
      };
      reconciliations: {
        Row: {
          id: string;
          school_id: string;
          bank_transaction_id: string;
          payment_id: string | null;
          match_status: MatchStatusDb;
          reviewed_by: string | null;
          ai_notes: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          bank_transaction_id: string;
          payment_id?: string | null;
          match_status: MatchStatusDb;
          reviewed_by?: string | null;
          ai_notes?: string | null;
        };
        Update: {
          id?: string;
          school_id?: string;
          bank_transaction_id?: string;
          payment_id?: string | null;
          match_status?: MatchStatusDb;
          reviewed_by?: string | null;
          ai_notes?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'reconciliations_bank_transaction_id_fkey';
            columns: ['bank_transaction_id'];
            referencedRelation: 'bank_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reconciliations_payment_id_fkey';
            columns: ['payment_id'];
            referencedRelation: 'payments';
            referencedColumns: ['id'];
          }
        ];
      };
      reminders: {
        Row: {
          id: string;
          school_id: string;
          student_id: string;
          channel: string;
          status: ReminderStatusDb;
          message_preview: string;
          approved_by: string | null;
          sent_at: string | null;
          provider_message_id: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          student_id: string;
          channel: string;
          status?: ReminderStatusDb;
          message_preview: string;
          approved_by?: string | null;
          sent_at?: string | null;
          provider_message_id?: string | null;
        };
        Update: {
          id?: string;
          school_id?: string;
          student_id?: string;
          channel?: string;
          status?: ReminderStatusDb;
          message_preview?: string;
          approved_by?: string | null;
          sent_at?: string | null;
          provider_message_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'reminders_student_id_fkey';
            columns: ['student_id'];
            referencedRelation: 'students';
            referencedColumns: ['id'];
          }
        ];
      };
      workflow_runs: {
        Row: {
          id: string;
          school_id: string;
          workflow_name: string;
          status: WorkflowStatusDb;
          payload: Record<string, unknown>;
          result_payload: Record<string, unknown> | null;
          triggered_by: string | null;
          executed_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          workflow_name: string;
          status?: WorkflowStatusDb;
          payload: Record<string, unknown>;
          result_payload?: Record<string, unknown> | null;
          triggered_by?: string | null;
          executed_at?: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          workflow_name?: string;
          status?: WorkflowStatusDb;
          payload?: Record<string, unknown>;
          result_payload?: Record<string, unknown> | null;
          triggered_by?: string | null;
          executed_at?: string;
        };
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          school_id: string;
          user_id: string | null;
          action: string;
          entity_type: string;
          entity_id: string | null;
          metadata: Record<string, unknown> | null;
          timestamp: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          user_id?: string | null;
          action: string;
          entity_type: string;
          entity_id?: string | null;
          metadata?: Record<string, unknown> | null;
          timestamp?: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          user_id?: string | null;
          action?: string;
          entity_type?: string;
          entity_id?: string | null;
          metadata?: Record<string, unknown> | null;
          timestamp?: string;
        };
        Relationships: [];
      };
      financial_approval_requests: {
        Row: FinancialApprovalRequestRow;
        Insert: {
          id?: string;
          school_id: string;
          request_type: ApprovalRequestType;
          student_id?: string | null;
          transaction_id?: string | null;
          amount?: number;
          reason: string;
          status?: ApprovalRequestStatus;
          requested_by?: string | null;
          requested_by_role: UserRole;
          approved_by?: string | null;
          approved_by_role?: UserRole | null;
          decision_note?: string | null;
          metadata?: Record<string, unknown> | null;
          created_at?: string;
          decided_at?: string | null;
        };
        Update: {
          status?: ApprovalRequestStatus;
          approved_by?: string | null;
          approved_by_role?: UserRole | null;
          decision_note?: string | null;
          metadata?: Record<string, unknown> | null;
          decided_at?: string | null;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
  };
}

export type WorkflowRunRow = Database['public']['Tables']['workflow_runs']['Row'];
export type SchoolMemberRow = Database['public']['Tables']['school_members']['Row'];

export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

if (!USE_MOCKS && (!supabaseUrl || !supabaseAnonKey)) {
  throw new Error(
    'Supabase configuration error: VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be defined when VITE_USE_MOCKS !== "true".'
  );
}

export const supabase: SupabaseClient<Database> =
  supabaseUrl && supabaseAnonKey
    ? createClient<Database>(supabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : (null as unknown as SupabaseClient<Database>);

export function getSupabaseClient(): SupabaseClient<Database> {
  if (!supabase) {
    throw new Error(
      'Supabase client is not initialized. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
    );
  }
  return supabase;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function toNullableUuid(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return UUID_REGEX.test(trimmed) ? trimmed : null;
}

function resolveCapabilityForWorkflow(
  workflowName: WorkflowName,
  payload: Record<string, unknown>
): { capability: Capability; amount?: number } {
  if (payload._system_retry === true) {
    return { capability: 'workflows.retry' };
  }
  switch (workflowName) {
    case 'WF01_FEE_IMPORT':
      return { capability: 'fees.import' };
    case 'WF02_PAYMENT_RECONCILIATION':
      return { capability: 'bank_statement.import' };
    case 'WF03_OUTSTANDING_ANALYSIS':
      return { capability: 'run_wf03_analysis' };
    case 'WF04_COLLECTION_REMINDER':
      return {
        capability: payload.mode === 'dispatch' ? 'reminders.dispatch' : 'reminders.preview',
      };
    case 'WF05_PAYMENT_UPDATE':
      return { capability: 'payments.post', amount: Number(payload.amount ?? 0) };
    case 'WF06_DAILY_REPORT':
      return { capability: 'reports.financial.read' };
    case 'WF07_GLOBAL_ERROR_HANDLER':
      return { capability: 'run_wf07_exceptions' };
  }
}

export async function triggerWorkflow(
  schoolId: string,
  workflowName: WorkflowName,
  payload: Record<string, unknown>,
  actor: { userId?: string | null; role: UserRole }
): Promise<{ id: string; status: WorkflowStatusDb }> {
  const { capability, amount } = resolveCapabilityForWorkflow(workflowName, payload);
  const isEscalation = Boolean(payload.is_escalation);
  const isDualApproval = Boolean(payload.is_dual_approval);
  const dualApprovalGranted = Boolean(payload.dual_approval_granted);
  const isSystemRetry = Boolean(payload._system_retry);

  if (
    !hasPermission(actor.role, capability, {
      amount,
      workflowName,
      isEscalation,
      isDualApproval,
      dualApprovalGranted,
      isSystemRetry,
    })
  ) {
    throw new Error(
      `Access Denied: Role ${actor.role} is not authorized to execute ${workflowName}${
        workflowName === 'WF05_PAYMENT_UPDATE' && actor.role === 'PRINCIPAL'
          ? ' for amounts below ₹25,000 without dual approval'
          : workflowName === 'WF04_COLLECTION_REMINDER' &&
              actor.role === 'PRINCIPAL' &&
              payload.mode === 'dispatch' &&
              !isEscalation
            ? ' (routine reminder dispatch belongs to Finance Manager)'
            : ''
      }.`
    );
  }

  const client = getSupabaseClient();
  const enrichedPayload: Record<string, unknown> = {
    ...payload,
    _actor_role: actor.role,
  };

  const { data, error } = await client
    .from('workflow_runs')
    .insert({
      school_id: schoolId,
      workflow_name: workflowName,
      status: 'PENDING',
      payload: enrichedPayload,
      triggered_by: toNullableUuid(actor.userId),
    })
    .select('id, status')
    .single();

  if (error) {
    throw new Error(`Failed to trigger ${workflowName}: ${error.message}`);
  }

  return { id: data.id, status: data.status };
}

export interface SupabasePageResult<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/**
 * Fetches every page from a PostgREST query using `.range(from, to)` so schools
 * with more than 1,000 rows bypass Supabase's default 1,000-row response cap.
 * Runs in a single round trip whenever row count <= pageSize.
 */
export async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<SupabasePageResult<T>>,
  pageSize = 1000,
  maxPages = 50
): Promise<T[]> {
  const safePageSize = Math.max(1, Math.min(1000, Math.floor(pageSize)));
  const allRows: T[] = [];

  for (let page = 0; page < maxPages; page++) {
    const from = page * safePageSize;
    const to = from + safePageSize - 1;
    const { data, error } = await fetchPage(from, to);

    if (error) {
      throw new Error(error.message);
    }

    const rows = data ?? [];
    allRows.push(...rows);

    if (rows.length < safePageSize) {
      break;
    }
  }

  return allRows;
}
