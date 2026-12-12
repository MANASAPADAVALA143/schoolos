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
export type WorkflowStatusDb =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed';

export type WorkflowCode = 'WF01' | 'WF02' | 'WF03' | 'WF04' | 'WF05' | 'WF06' | 'WF07' | 'WF08';

export const DEFAULT_SUPABASE_URL = 'https://uwtopnqkgydwqmorenbu.supabase.co';
export const DEFAULT_SCHOOL_ID =
  import.meta.env.VITE_DEFAULT_SCHOOL_ID?.trim() || '8093153e-ab14-4768-a208-09722707e4e1';
export const STORAGE_BUCKET_IMPORTS =
  import.meta.env.VITE_STORAGE_BUCKET?.trim() || 'schoolos-imports';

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
          email?: string | null;
          consent_status: ConsentStatusDb;
          whatsapp_consent?: boolean | null;
        };
        Insert: {
          id?: string;
          student_id: string;
          name: string;
          contact: string;
          email?: string | null;
          consent_status?: ConsentStatusDb;
          whatsapp_consent?: boolean | null;
        };
        Update: {
          id?: string;
          student_id?: string;
          name?: string;
          contact?: string;
          email?: string | null;
          consent_status?: ConsentStatusDb;
          whatsapp_consent?: boolean | null;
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
          school_id?: string | null;
          student_id: string;
          invoice_number: string;
          term_label?: string | null;
          due_date: string;
          total_amount: number;
          net_amount?: number | null;
          paid_amount: number;
          balance?: number | null;
          overdue_days?: number | null;
          ageing_bucket?: string | null;
          status: InvoiceStatusDb;
        };
        Insert: {
          id?: string;
          school_id?: string | null;
          student_id: string;
          invoice_number: string;
          term_label?: string | null;
          due_date: string;
          total_amount: number;
          net_amount?: number | null;
          paid_amount?: number;
          balance?: number | null;
          overdue_days?: number | null;
          ageing_bucket?: string | null;
          status?: InvoiceStatusDb;
        };
        Update: {
          id?: string;
          school_id?: string | null;
          student_id?: string;
          invoice_number?: string;
          term_label?: string | null;
          due_date?: string;
          total_amount?: number;
          net_amount?: number | null;
          paid_amount?: number;
          balance?: number | null;
          overdue_days?: number | null;
          ageing_bucket?: string | null;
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
          mode?: string | null;
          verification_status?: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          student_id: string;
          transaction_reference: string;
          amount: number;
          payment_date: string;
          mode?: string | null;
          verification_status?: string | null;
        };
        Update: {
          id?: string;
          school_id?: string;
          student_id?: string;
          transaction_reference?: string;
          amount?: number;
          payment_date?: string;
          mode?: string | null;
          verification_status?: string | null;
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
          fee_invoice_id?: string | null;
          match_status: MatchStatusDb;
          status?: string | null;
          confidence_score?: number | null;
          reviewed_by: string | null;
          reviewed_at?: string | null;
          ai_notes: string | null;
          ai_explanation?: string | null;
          match_evidence?: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          bank_transaction_id: string;
          payment_id?: string | null;
          fee_invoice_id?: string | null;
          match_status: MatchStatusDb;
          status?: string | null;
          confidence_score?: number | null;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          ai_notes?: string | null;
          ai_explanation?: string | null;
          match_evidence?: Record<string, unknown> | null;
        };
        Update: {
          id?: string;
          school_id?: string;
          bank_transaction_id?: string;
          payment_id?: string | null;
          fee_invoice_id?: string | null;
          match_status?: MatchStatusDb;
          status?: string | null;
          confidence_score?: number | null;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          ai_notes?: string | null;
          ai_explanation?: string | null;
          match_evidence?: Record<string, unknown> | null;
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
          workflow_code?: string | null;
          batch_id?: string | null;
          trigger_entity_type?: string | null;
          trigger_entity_id?: string | null;
          idempotency_key?: string | null;
          status: WorkflowStatusDb;
          payload?: Record<string, unknown> | null;
          input_payload?: Record<string, unknown> | null;
          result_payload?: Record<string, unknown> | null;
          output_summary?: Record<string, unknown> | null;
          error_message?: string | null;
          triggered_by?: string | null;
          executed_at?: string;
          started_at?: string | null;
          finished_at?: string | null;
          completed_at?: string | null;
          duration_ms?: number | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          workflow_name: string;
          workflow_code?: string | null;
          batch_id?: string | null;
          status?: WorkflowStatusDb;
          payload: Record<string, unknown>;
          result_payload?: Record<string, unknown> | null;
          output_summary?: Record<string, unknown> | null;
          error_message?: string | null;
          triggered_by?: string | null;
          executed_at?: string;
          started_at?: string | null;
          completed_at?: string | null;
          duration_ms?: number | null;
        };
        Update: {
          id?: string;
          school_id?: string;
          workflow_name?: string;
          workflow_code?: string | null;
          batch_id?: string | null;
          status?: WorkflowStatusDb;
          payload?: Record<string, unknown>;
          result_payload?: Record<string, unknown> | null;
          output_summary?: Record<string, unknown> | null;
          error_message?: string | null;
          triggered_by?: string | null;
          executed_at?: string;
          started_at?: string | null;
          completed_at?: string | null;
          duration_ms?: number | null;
        };
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          school_id: string;
          user_id?: string | null;
          actor_user_id?: string | null;
          actor_type?: string | null;
          action: string;
          entity_type: string;
          entity_id: string | null;
          before_state?: Record<string, unknown> | null;
          after_state?: Record<string, unknown> | null;
          reason?: string | null;
          metadata?: Record<string, unknown> | null;
          timestamp?: string;
          created_at?: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          user_id?: string | null;
          actor_user_id?: string | null;
          actor_type?: string | null;
          action: string;
          entity_type: string;
          entity_id?: string | null;
          before_state?: Record<string, unknown> | null;
          after_state?: Record<string, unknown> | null;
          reason?: string | null;
          correlation_id?: string | null;
          metadata?: Record<string, unknown> | null;
          timestamp?: string;
          created_at?: string;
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
      system_alerts: {
        Row: {
          id: string;
          school_id: string;
          severity: 'critical' | 'warning' | 'info' | string;
          title: string;
          message?: string | null;
          details?: Record<string, unknown> | null;
          dedup_key?: string | null;
          module: string | null;
          target_route: string | null;
          status: 'open' | 'resolved' | string;
          metadata?: Record<string, unknown> | null;
          created_at: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          severity: string;
          title: string;
          message: string;
          module?: string | null;
          target_route?: string | null;
          status?: string;
          metadata?: Record<string, unknown> | null;
          created_at?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
        };
        Update: {
          status?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          metadata?: Record<string, unknown> | null;
        };
        Relationships: [];
      };
      bank_accounts: {
        Row: {
          id: string;
          school_id: string;
          account_name: string;
          account_number_masked: string | null;
          bank_name: string;
          ifsc: string | null;
          current_balance: number;
          last_synced_at: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          account_name: string;
          account_number_masked?: string | null;
          bank_name: string;
          ifsc?: string | null;
          current_balance?: number;
          last_synced_at?: string | null;
        };
        Update: {
          account_name?: string;
          current_balance?: number;
          last_synced_at?: string | null;
        };
        Relationships: [];
      };
      departments: {
        Row: {
          id: string;
          school_id: string;
          code: string;
          name: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          code: string;
          name: string;
        };
        Update: {
          code?: string;
          name?: string;
        };
        Relationships: [];
      };
      vendors: {
        Row: {
          id: string;
          school_id: string;
          vendor_code: string;
          name: string;
          gstin: string | null;
          category: string | null;
          contact_email: string | null;
          contact_phone: string | null;
          payment_terms_days: number | null;
          status: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          vendor_code: string;
          name: string;
          gstin?: string | null;
          category?: string | null;
          contact_email?: string | null;
          contact_phone?: string | null;
          payment_terms_days?: number | null;
          status?: string;
        };
        Update: {
          name?: string;
          gstin?: string | null;
          category?: string | null;
          status?: string;
        };
        Relationships: [];
      };
      budgets: {
        Row: {
          id: string;
          school_id: string;
          academic_year_id?: string;
          department_id?: string;
          department_code?: string;
          department_name?: string;
          cost_category: string;
          academic_year?: string | null;
          approved_amount: number;
          warning_threshold_pct?: number;
          status?: string;
          approved_by?: string | null;
          actual_spend?: number;
          committed_amount?: number;
          available_amount?: number | null;
          created_at?: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          academic_year_id?: string;
          department_id?: string;
          department_code?: string;
          department_name?: string;
          cost_category: string;
          academic_year?: string | null;
          approved_amount: number;
          warning_threshold_pct?: number;
          status?: string;
          approved_by?: string | null;
          actual_spend?: number;
          committed_amount?: number;
          available_amount?: number | null;
        };
        Update: {
          cost_category?: string;
          approved_amount?: number;
          warning_threshold_pct?: number;
          status?: string;
          approved_by?: string | null;
          actual_spend?: number;
          committed_amount?: number;
          available_amount?: number | null;
        };
        Relationships: [];
      };
      budget_commitments: {
        Row: {
          id: string;
          school_id: string;
          budget_id: string | null;
          source_type?: string;
          source_id?: string;
          committed_amount?: number;
          department_code?: string;
          cost_category?: string;
          reference_type?: string | null;
          reference_number?: string | null;
          po_number?: string | null;
          amount?: number;
          status: 'open' | 'converted_to_actual' | 'released' | string;
          created_at: string;
          updated_at: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          budget_id?: string | null;
          source_type?: string;
          source_id?: string;
          committed_amount?: number;
          department_code?: string;
          cost_category?: string;
          reference_type?: string | null;
          reference_number?: string | null;
          po_number?: string | null;
          amount?: number;
          status?: string;
        };
        Update: {
          status?: string;
          committed_amount?: number;
          amount?: number;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      expense_requests: {
        Row: {
          id: string;
          school_id: string;
          academic_year_id: string;
          department_id: string;
          budget_id: string;
          vendor_id: string | null;
          title: string;
          amount: number;
          required_date: string;
          budget_check_status: string;
          status: string;
          requested_by: string;
          approved_by: string | null;
          approved_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          academic_year_id: string;
          department_id: string;
          budget_id: string;
          vendor_id?: string | null;
          title: string;
          amount: number;
          required_date: string;
          budget_check_status: string;
          status?: string;
          requested_by: string;
          approved_by?: string | null;
          approved_at?: string | null;
        };
        Update: {
          status?: string;
          budget_check_status?: string;
          approved_by?: string | null;
          approved_at?: string | null;
        };
        Relationships: [];
      };
      purchase_requests: {
        Row: {
          id: string;
          school_id: string;
          academic_year_id?: string;
          pr_number?: string;
          department_id?: string;
          budget_id?: string | null;
          reference_number?: string;
          department_code?: string;
          cost_category?: string;
          requested_by: string | null;
          required_by?: string;
          priority?: string;
          justification?: string;
          estimated_total?: number;
          budget_check_status?: string;
          description?: string | null;
          amount?: number;
          status: string;
          approval_route?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          rejection_reason?: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          academic_year_id?: string;
          pr_number?: string;
          department_id?: string;
          budget_id?: string | null;
          reference_number?: string;
          department_code?: string;
          cost_category?: string;
          requested_by?: string | null;
          required_by?: string;
          priority?: string;
          justification?: string;
          estimated_total?: number;
          budget_check_status?: string;
          description?: string | null;
          amount?: number;
          status?: string;
          approval_route?: string | null;
        };
        Update: {
          status?: string;
          budget_check_status?: string;
          approval_route?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          rejection_reason?: string | null;
        };
        Relationships: [];
      };
      vendor_quotations: {
        Row: {
          id: string;
          school_id: string;
          pr_id: string;
          rfq_id: string | null;
          vendor_id: string;
          quoted_subtotal: number;
          tax_amount: number;
          quoted_total: number;
          delivery_days: number;
          notes: string | null;
          is_selected: boolean;
          selection_reason: string | null;
          selected_by: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          pr_id: string;
          rfq_id?: string | null;
          vendor_id: string;
          quoted_subtotal: number;
          tax_amount?: number;
          quoted_total: number;
          delivery_days: number;
          notes?: string | null;
          is_selected?: boolean;
          selection_reason?: string | null;
          selected_by?: string | null;
        };
        Update: {
          is_selected?: boolean;
          selection_reason?: string | null;
          selected_by?: string | null;
        };
        Relationships: [];
      };
      purchase_orders: {
        Row: {
          id: string;
          school_id: string;
          academic_year_id?: string;
          po_number: string;
          pr_id?: string;
          quotation_id?: string | null;
          pr_number?: string | null;
          vendor_id: string | null;
          vendor_code?: string | null;
          department_id?: string;
          budget_id?: string | null;
          department_code?: string;
          order_date?: string;
          expected_delivery?: string;
          subtotal_amount?: number;
          tax_amount?: number;
          total_amount: number;
          ordered_qty?: number | null;
          status: string;
          approved_by: string | null;
          approved_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          academic_year_id?: string;
          po_number: string;
          pr_id?: string;
          quotation_id?: string | null;
          pr_number?: string | null;
          vendor_id?: string | null;
          vendor_code?: string | null;
          department_id?: string;
          budget_id?: string | null;
          department_code?: string;
          order_date?: string;
          expected_delivery?: string;
          subtotal_amount?: number;
          tax_amount?: number;
          total_amount: number;
          ordered_qty?: number | null;
          status?: string;
        };
        Update: {
          status?: string;
          approved_by?: string | null;
          approved_at?: string | null;
        };
        Relationships: [];
      };
      purchase_order_lines: {
        Row: {
          id: string;
          po_id: string;
          item_id: string;
          ordered_qty: number;
          received_accepted_qty: number;
          unit_price: number;
          tax_amount: number;
        };
        Insert: {
          id?: string;
          po_id: string;
          item_id: string;
          ordered_qty: number;
          received_accepted_qty?: number;
          unit_price: number;
          tax_amount?: number;
        };
        Update: {
          received_accepted_qty?: number;
        };
        Relationships: [];
      };
      goods_receipts: {
        Row: {
          id: string;
          school_id: string;
          grn_number: string;
          po_id: string | null;
          location_id?: string;
          idempotency_key?: string;
          po_number?: string | null;
          item_code?: string | null;
          received_qty?: number;
          received_date: string;
          received_by: string | null;
          notes?: string | null;
          accepted_total_value?: number;
          status: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          grn_number: string;
          po_id?: string | null;
          location_id?: string;
          idempotency_key?: string;
          po_number?: string | null;
          item_code?: string | null;
          received_qty?: number;
          received_date?: string;
          received_by?: string | null;
          notes?: string | null;
          accepted_total_value?: number;
          status?: string;
        };
        Update: {
          status?: string;
          received_qty?: number;
        };
        Relationships: [];
      };
      goods_receipt_lines: {
        Row: {
          id: string;
          grn_id: string;
          po_line_id: string;
          item_id: string;
          received_qty: number;
          accepted_qty: number;
          rejected_qty: number;
        };
        Insert: {
          id?: string;
          grn_id: string;
          po_line_id: string;
          item_id: string;
          received_qty: number;
          accepted_qty: number;
          rejected_qty?: number;
        };
        Update: {
          accepted_qty?: number;
          rejected_qty?: number;
        };
        Relationships: [];
      };
      storage_locations: {
        Row: {
          id: string;
          school_id: string;
          campus_id: string | null;
          code: string;
          name: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          campus_id?: string | null;
          code: string;
          name: string;
        };
        Update: {
          name?: string;
        };
        Relationships: [];
      };
      stock_transactions: {
        Row: {
          id: string;
          school_id: string;
          item_id: string;
          location_id: string;
          txn_type: string;
          quantity_delta: number;
          unit_cost: number;
          reference_type: string;
          reference_id: string;
          idempotency_key: string | null;
          performed_by: string;
          approved_by: string | null;
          notes: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          item_id: string;
          location_id: string;
          txn_type: string;
          quantity_delta: number;
          unit_cost?: number;
          reference_type: string;
          reference_id: string;
          idempotency_key?: string | null;
          performed_by: string;
          approved_by?: string | null;
          notes?: string | null;
        };
        Update: {
          notes?: string | null;
        };
        Relationships: [];
      };
      academic_years: {
        Row: {
          id: string;
          school_id: string;
          name: string;
          start_date: string;
          end_date: string;
          is_current: boolean;
        };
        Insert: {
          id?: string;
          school_id: string;
          name: string;
          start_date: string;
          end_date: string;
          is_current?: boolean;
        };
        Update: {
          is_current?: boolean;
        };
        Relationships: [];
      };
      vendor_invoices: {
        Row: {
          id: string;
          school_id: string;
          vendor_id: string | null;
          vendor_code: string | null;
          department_code: string | null;
          po_id: string | null;
          po_number: string | null;
          grn_id: string | null;
          invoice_number: string;
          invoice_date: string;
          due_date: string;
          subtotal_amount: number;
          tax_amount: number;
          total_amount: number;
          three_way_match_status: string;
          requires_human_review: boolean;
          human_reviewed: boolean | null;
          validation_findings: unknown;
          status: string;
          raw_ocr_text: string | null;
          created_at: string;
          approved_by: string | null;
          approved_at: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          vendor_id?: string | null;
          vendor_code?: string | null;
          department_code?: string | null;
          po_id?: string | null;
          po_number?: string | null;
          grn_id?: string | null;
          invoice_number: string;
          invoice_date: string;
          due_date: string;
          subtotal_amount: number;
          tax_amount: number;
          total_amount: number;
          three_way_match_status?: string;
          requires_human_review?: boolean;
          human_reviewed?: boolean | null;
          validation_findings?: unknown;
          status?: string;
          raw_ocr_text?: string | null;
        };
        Update: {
          three_way_match_status?: string;
          requires_human_review?: boolean;
          human_reviewed?: boolean | null;
          validation_findings?: unknown;
          status?: string;
          paid_amount?: number;
          approved_by?: string | null;
          approved_at?: string | null;
          rejection_reason?: string | null;
        };
        Relationships: [];
      };
      users: {
        Row: {
          id: string;
          school_id: string;
          department_id: string | null;
          email: string;
          full_name: string;
          is_active: boolean;
        };
        Insert: {
          id?: string;
          school_id: string;
          email: string;
          full_name: string;
        };
        Update: {
          full_name?: string;
          is_active?: boolean;
        };
        Relationships: [];
      };
      inventory_items: {
        Row: {
          id: string;
          school_id: string;
          item_code: string;
          name: string;
          category: string | null;
          unit: string;
          reorder_threshold: number;
          reorder_level?: number;
          weighted_avg_cost?: number | null;
          unit_cost: number | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          item_code: string;
          name: string;
          category?: string | null;
          unit?: string;
          reorder_threshold: number;
          unit_cost?: number | null;
        };
        Update: {
          name?: string;
          reorder_threshold?: number;
          unit_cost?: number | null;
        };
        Relationships: [];
      };
      inventory_balances: {
        Row: {
          id?: string;
          school_id?: string;
          item_id: string;
          location_id?: string;
          item_code?: string | null;
          quantity_on_hand: number;
          last_updated_at?: string | null;
        };
        Insert: {
          id?: string;
          school_id?: string;
          item_id: string;
          location_id?: string;
          item_code?: string | null;
          quantity_on_hand: number;
        };
        Update: {
          quantity_on_hand?: number;
          last_updated_at?: string | null;
        };
        Relationships: [];
      };
      campuses: {
        Row: {
          id: string;
          school_id: string;
          code: string;
          name: string;
          address: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          code: string;
          name: string;
          address?: string | null;
        };
        Update: {
          code?: string;
          name?: string;
          address?: string | null;
        };
        Relationships: [];
      };
      vehicles: {
        Row: {
          id: string;
          school_id: string;
          campus_id?: string | null;
          registration_number: string;
          vehicle_type: string | null;
          capacity: number | null;
          route_name: string | null;
          assigned_route?: string | null;
          driver_name: string | null;
          driver_phone: string | null;
          odometer_km: number;
          last_service_date?: string | null;
          status: 'available' | 'maintenance' | 'inactive' | string;
        };
        Insert: {
          id?: string;
          school_id: string;
          campus_id?: string | null;
          registration_number: string;
          vehicle_type?: string | null;
          capacity?: number | null;
          route_name?: string | null;
          assigned_route?: string | null;
          driver_name?: string | null;
          driver_phone?: string | null;
          odometer_km?: number;
          last_service_date?: string | null;
          status?: string;
        };
        Update: {
          campus_id?: string | null;
          registration_number?: string;
          vehicle_type?: string | null;
          capacity?: number | null;
          route_name?: string | null;
          assigned_route?: string | null;
          driver_name?: string | null;
          odometer_km?: number;
          last_service_date?: string | null;
          status?: string;
        };
        Relationships: [];
      };
      vehicle_documents: {
        Row: {
          id: string;
          school_id: string;
          vehicle_id: string;
          doc_type?: string;
          reference_number?: string | null;
          document_type?: string;
          document_number?: string | null;
          expiry_date: string;
          status?: string | null;
        };
        Insert: {
          id?: string;
          school_id: string;
          vehicle_id: string;
          doc_type?: string;
          reference_number?: string | null;
          document_type?: string;
          document_number?: string | null;
          expiry_date: string;
          status?: string | null;
        };
        Update: {
          doc_type?: string;
          reference_number?: string | null;
          expiry_date?: string;
          status?: string | null;
        };
        Relationships: [];
      };
      maintenance_requests: {
        Row: {
          id: string;
          school_id: string;
          target_type?: string;
          vehicle_id: string | null;
          registration_number?: string;
          issue_category: string;
          description: string;
          priority: string;
          estimated_cost: number;
          estimated_downtime_hours?: number | null;
          actual_cost?: number | null;
          status: string;
          reported_by: string | null;
          approved_by?: string | null;
          scheduled_date?: string | null;
          completed_at?: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          target_type?: string;
          vehicle_id?: string | null;
          registration_number?: string;
          issue_category: string;
          description: string;
          priority: string;
          estimated_cost: number;
          estimated_downtime_hours?: number | null;
          status?: string;
          reported_by?: string | null;
        };
        Update: {
          status?: string;
          estimated_cost?: number;
          estimated_downtime_hours?: number | null;
          actual_cost?: number | null;
          approved_by?: string | null;
          scheduled_date?: string | null;
          completed_at?: string | null;
        };
        Relationships: [];
      };
      fuel_logs: {
        Row: {
          id: string;
          school_id: string;
          vehicle_id: string;
          fill_date: string;
          litres: number;
          cost: number;
          odometer_km: number;
        };
        Insert: {
          id?: string;
          school_id: string;
          vehicle_id: string;
          fill_date: string;
          litres: number;
          cost: number;
          odometer_km: number;
        };
        Update: {
          fill_date?: string;
          litres?: number;
          cost?: number;
          odometer_km?: number;
        };
        Relationships: [];
      };
      maintenance_schedules: {
        Row: {
          id: string;
          school_id: string;
          vehicle_id: string;
          service_type: string;
          due_date: string;
          due_odometer: number | null;
          assigned_vendor?: string | null;
          estimated_cost: number;
          status: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          vehicle_id: string;
          service_type: string;
          due_date: string;
          due_odometer?: number | null;
          assigned_vendor?: string | null;
          estimated_cost?: number;
          status?: string;
        };
        Update: {
          status?: string;
          due_date?: string;
          assigned_vendor?: string | null;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      approve_wf02_reconciliation: {
        Args: {
          p_reconciliation_id: string;
          p_action: 'approve' | 'reject';
        };
        Returns: unknown;
      };
      approve_wf04_vendor_invoice: {
        Args: {
          p_invoice_id: string;
          p_action: 'approve' | 'reject';
        };
        Returns: unknown;
      };
      bulk_approve_wf02_exact_matches: {
        Args: {
          p_school_id: string;
        };
        Returns: {
          status?: string;
          approved_count?: number;
          total_amount_inr?: number;
        };
      };
    };
  };
}

export type WorkflowRunRow = Database['public']['Tables']['workflow_runs']['Row'];
export type SchoolMemberRow = Database['public']['Tables']['school_members']['Row'];

export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true';

const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

if (!USE_MOCKS && (!supabaseUrl || !supabaseAnonKey)) {
  throw new Error(
    'Supabase configuration error: VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be defined when VITE_USE_MOCKS !== "true".'
  );
}

export async function uploadImportFileToStorage(
  file: File,
  folder: 'fees' | 'bank-statements' | 'statements' | 'vendor-invoices',
  schoolId: string = DEFAULT_SCHOOL_ID
): Promise<{ fileName: string; fileUrl: string; path: string }> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path =
    folder === 'statements' || folder === 'vendor-invoices'
      ? `${folder}/${schoolId}/${Date.now()}-${safeName}`
      : `${schoolId}/${folder}/${Date.now()}-${safeName}`;

  if (USE_MOCKS) {
    return {
      fileName: file.name,
      fileUrl: `https://uwtopnqkgydwqmorenbu.supabase.co/storage/v1/object/public/${STORAGE_BUCKET_IMPORTS}/${path}`,
      path,
    };
  }

  const lowerName = file.name.toLowerCase();
  const inferredContentType = lowerName.endsWith('.pdf')
    ? 'application/pdf'
    : lowerName.endsWith('.xlsx')
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : lowerName.endsWith('.xls')
        ? 'application/vnd.ms-excel'
        : 'text/csv';
  const resolvedContentType = file.type || inferredContentType;

  const client = getSupabaseClient();
  const { error } = await client.storage
    .from(STORAGE_BUCKET_IMPORTS)
    .upload(path, file, {
      cacheControl: '3600',
      upsert: true,
      contentType: resolvedContentType,
    });

  if (error) {
    throw new Error(`Storage upload to "${STORAGE_BUCKET_IMPORTS}" failed: ${error.message}`);
  }

  const { data } = client.storage.from(STORAGE_BUCKET_IMPORTS).getPublicUrl(path);
  return {
    fileName: file.name,
    fileUrl: data.publicUrl,
    path,
  };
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
