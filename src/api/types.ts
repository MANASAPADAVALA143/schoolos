import { z } from 'zod';
import type {
  MatchStatusDb,
  ReminderStatusDb,
  WorkflowName,
  WorkflowStatusDb,
} from '@/lib/supabase';

export const ConsentStatusSchema = z.enum(['granted', 'pending', 'revoked']);
export type ConsentStatus = z.infer<typeof ConsentStatusSchema>;

export const FeeStatusSchema = z.enum(['paid', 'partial', 'overdue', 'unpaid']);
export type FeeStatus = z.infer<typeof FeeStatusSchema>;

export const MatchStatusSchema = z.enum(['exact', 'possible', 'unmatched', 'duplicate']);
export type MatchStatus = z.infer<typeof MatchStatusSchema>;

export const ReminderStatusSchema = z.enum([
  'draft',
  'pending_approval',
  'approved',
  'sent',
  'failed',
  'blocked',
  'rejected',
]);
export type ReminderStatus = z.infer<typeof ReminderStatusSchema>;

export const WorkflowStatusSchema = z.enum(['running', 'success', 'failed', 'timed_out']);
export type WorkflowStatus = z.infer<typeof WorkflowStatusSchema>;

export interface FeeCategory {
  id: string;
  name: 'Tuition' | 'Transport' | 'Lab' | 'Activity' | 'Exam' | string;
  description: string;
}

export interface FeeInvoiceItem {
  id: string;
  invoiceId: string;
  categoryId: string;
  categoryName: FeeCategory['name'];
  amount: number;
}

export interface FeeInvoice {
  id: string;
  studentId: string;
  invoiceNumber: string;
  termLabel: string;
  dueDate: string;
  totalAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  status: FeeStatus;
  overdueDays: number;
  items: FeeInvoiceItem[];
}

export interface PaymentRecord {
  id: string;
  studentId: string;
  transactionReference: string;
  amount: number;
  paymentDate: string;
  mode: 'NEFT' | 'UPI' | 'IMPS' | 'RTGS' | 'Cheque' | string;
  verified: boolean;
  allocations: Array<{
    invoiceId: string;
    invoiceNumber: string;
    allocatedAmount: number;
  }>;
}

export interface Guardian {
  id: string;
  studentId: string;
  name: string;
  relation: 'Father' | 'Mother' | 'Guardian' | string;
  contact: string;
  email: string;
  consentStatus: ConsentStatus;
  isContactValid: boolean;
}

export interface StudentSummary {
  id: string;
  schoolId: string;
  admissionNumber: string;
  name: string;
  grade: number;
  section: string;
  guardianName: string;
  guardianPhone: string;
  consentStatus: ConsentStatus;
  isContactValid: boolean;
  totalDemand: number;
  totalPaid: number;
  outstandingBalance: number;
  status: FeeStatus;
  maxOverdueDays: number;
  lastReminderSentAt: string | null;
}

export interface StudentDetail extends StudentSummary {
  guardian: Guardian;
  invoices: FeeInvoice[];
  payments: PaymentRecord[];
}

export const WorkflowStepSchema = z.object({
  name: z.string(),
  status: z.enum(['pending', 'running', 'completed', 'failed']),
  durationMs: z.number().nullable(),
  detail: z.string().optional(),
});
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;

export const WorkflowRunSchema = z.object({
  id: z.string(),
  workflowCode: z.enum(['WF01', 'WF02', 'WF03', 'WF04', 'WF05', 'WF06', 'WF07']),
  workflowName: z.string(),
  status: WorkflowStatusSchema,
  referenceId: z.string(),
  triggeredBy: z.string(),
  startedAt: z.string(),
  completedAt: z.string().nullable(),
  durationMs: z.number().nullable(),
  errorMessage: z.string().nullable(),
  summary: z.string(),
  steps: z.array(WorkflowStepSchema),
  schoolId: z.string().optional(),
  rawWorkflowName: z.string().optional(),
  rawStatus: z.enum(['PENDING', 'RUNNING', 'COMPLETED', 'FAILED']).optional(),
  payload: z.record(z.unknown()).optional(),
  resultPayload: z.record(z.unknown()).nullable().optional(),
  executedAt: z.string().optional(),
});
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

export const WorkflowTriggerResponseSchema = z.object({
  runId: z.string(),
  status: WorkflowStatusSchema,
});
export type WorkflowTriggerResponse = z.infer<typeof WorkflowTriggerResponseSchema>;

export interface ReconciliationItem {
  id: string;
  bankTransactionId: string;
  bankReference: string;
  transactionDate: string;
  amount: number;
  description: string;
  matchStatus: MatchStatus;
  matchStatusDb?: MatchStatusDb;
  paymentId?: string | null;
  confidence: number; // 0-100
  deterministicReason: string;
  aiSuggestion: string;
  aiNotes?: string | null;
  suggestedStudentId: string | null;
  suggestedStudentName: string | null;
  suggestedAdmissionNo: string | null;
  suggestedInvoiceId: string | null;
  suggestedInvoiceNumber: string | null;
  suggestedInvoiceBalance: number | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  decision: 'approved' | 'rejected' | 'assigned' | null;
}

export interface ReminderItem {
  id: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  grade: number;
  section: string;
  guardianName: string;
  guardianContact: string;
  consentStatus: ConsentStatus;
  isContactValid: boolean;
  outstandingAmount: number;
  overdueDays: number;
  channel: string;
  status: ReminderStatus;
  statusDb?: ReminderStatusDb;
  blockReason: string | null;
  messagePreview: string;
  createdAt: string;
  approvedBy: string | null;
  sentAt: string | null;
  providerMessageId?: string | null;
  failureReason: string | null;
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  action: string;
  entityType: string;
  entityId: string;
  workflowEvent: string | null;
  timestamp: string;
  details: Record<string, unknown>;
}

export interface DashboardSummary {
  schoolName: string;
  academicYear: string;
  lastUpdated: string;
  kpis: {
    totalDemand: number;
    totalCollected: number;
    totalOutstanding: number;
    collectionRate: number;
    unresolvedExceptions?: number;
  };
  monthlyTrend: Array<{
    month: string;
    collected: number;
    target: number;
  }>;
  collectionByGrade: Array<{
    grade: string;
    demand: number;
    collected: number;
    outstanding: number;
  }>;
  collectionByCategory: Array<{
    category: FeeCategory['name'];
    demand: number;
    collected: number;
    outstanding: number;
    collectionRate: number;
  }>;
  ageingBuckets: Array<{
    bucket: '0-30' | '31-60' | '61-90' | '90+';
    label: string;
    amount: number;
    studentCount: number;
  }>;
  exceptions: {
    unmatchedCount: number;
    duplicateCount: number;
    failedRemindersCount: number;
    blockedRemindersCount: number;
    possibleMatchesCount: number;
  };
  recentWorkflowRuns: WorkflowRun[];
  managementInsight: string;
}

export interface AgeingBucketsSummary {
  current_not_due: number;
  days_1_30: number;
  days_31_60: number;
  days_61_90: number;
  days_90_plus: number;
}

export interface CollectionIntelligenceData {
  lastAnalyzedAt: string;
  ageingBuckets?: AgeingBucketsSummary;
  aiCommentary?: string | null;
  priorityAccounts: Array<{
    studentId: string;
    admissionNumber: string;
    name: string;
    grade: number;
    section: string;
    guardianName: string;
    consentStatus: ConsentStatus;
    isContactValid: boolean;
    outstandingAmount: number;
    overdueDays: number;
    priorityScore: number;
    ageingBucket: '0-30' | '31-60' | '61-90' | '90+';
    recommendedAction: string;
    reason: string;
    lastReminderSentAt: string | null;
  }>;
  gradeAgeingHeatmap: Array<{
    grade: string;
    b0_30: number;
    b31_60: number;
    b61_90: number;
    b90Plus: number;
    total: number;
  }>;
}

export interface ExceptionsSummary {
  unmatchedTransactions: ReconciliationItem[];
  duplicateTransactions: ReconciliationItem[];
  failedReminders: ReminderItem[];
  blockedReminders: ReminderItem[];
}

export interface StudentsListResponse {
  items: StudentSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface BankCsvRowInput {
  bankReference: string;
  transactionDate: string;
  amount: number;
  description: string;
}

export interface FeeImportRowInput {
  admissionNumber: string;
  studentName: string;
  grade: number;
  section: string;
  category: string;
  amount: number;
  dueDate: string;
}

export interface FeeStudentCsvRow {
  admission_number: string;
  student_name: string;
  grade: number | string;
  section: string;
  guardian_name: string;
  guardian_contact: string;
  consent_status: string;
  invoice_number: string;
  due_date: string;
  total_amount: number;
}

export interface ReportData {
  reportType: 'daily' | 'ageing';
  generatedAt: string;
  selectedDate: string;
  summary: {
    totalAmount: number;
    recordCount: number;
    collectionRate: number;
  };
  chartData: Array<{
    label: string;
    primary: number;
    secondary?: number;
  }>;
  rows: Array<{
    id: string;
    col1: string;
    col2: string;
    col3: string;
    amount: number;
    status: string;
  }>;
  executiveBrief?: string | null;
  kpis?: Record<string, unknown> | null;
}

export interface HistoricalDailyReport {
  id: string;
  timestamp: string;
  userId: string;
  executiveBrief: string;
  kpis: Record<string, unknown>;
  metadata: Record<string, unknown>;
}

export type { WorkflowName, WorkflowStatusDb, MatchStatusDb, ReminderStatusDb };
