import { isValidIndianPhone } from '@/lib/formatters';
import { hasPermission, normalizeUserRole, type UserRole } from '@/lib/rbac';
import {
  DEFAULT_SCHOOL_ID,
  fetchAllPages,
  getSupabaseClient,
  toNullableUuid,
  triggerWorkflow,
  USE_MOCKS,
  type ApprovalRequestStatus,
  type ApprovalRequestType,
  type ConsentStatusDb,
  type Database,
  type FinancialApprovalRequestRow,
  type MatchStatusDb,
  type ReminderStatusDb,
  type SchoolMemberRow,
  type WorkflowName,
  type WorkflowRunRow,
} from '@/lib/supabase';
import { mapWorkflowRunRow } from '@/lib/workflowMappers';
import { callWorkflowBridge } from './workflowBridgeClient';
import { appendMockAuditLog, mockAdapter } from './mockAdapter';
import type {
  AuditLogEntry,
  BankCsvRowInput,
  CollectionIntelligenceData,
  ConsentStatus,
  DashboardSummary,
  ExceptionsSummary,
  FeeImportRowInput,
  FeeInvoice,
  FeeStatus,
  FeeStudentCsvRow,
  HistoricalDailyReport,
  MatchStatus,
  PaymentRecord,
  ReconciliationItem,
  ReminderItem,
  ReminderStatus,
  ReportData,
  StudentDetail,
  StudentsListResponse,
  StudentSummary,
  WorkflowRun,
  WorkflowTriggerResponse,
} from './types';

export interface ActorContext {
  userId: string;
  userName: string;
  userRole: UserRole | string;
  userEmail?: string;
}

function resolveActorRole(actor?: Pick<ActorContext, 'userRole'>): UserRole {
  return normalizeUserRole(actor?.userRole);
}

function resolveSchoolId(schoolId?: string): string {
  return schoolId || DEFAULT_SCHOOL_ID;
}

function mapConsentDbToUi(status?: string | null): ConsentStatus {
  const upper = (status ?? 'PENDING').toUpperCase();
  if (upper === 'GRANTED') return 'granted';
  if (upper === 'REVOKED') return 'revoked';
  return 'pending';
}

function mapInvoiceStatusDbToUi(
  status?: string | null,
  outstanding = 0,
  paid = 0
): FeeStatus {
  const upper = (status ?? '').toUpperCase();
  if (upper === 'PAID' || outstanding <= 0) return 'paid';
  if (upper === 'OVERDUE') return 'overdue';
  if (upper === 'PARTIAL' || paid > 0) return 'partial';
  return 'unpaid';
}

function computeOverdueDays(dueDateStr: string, outstanding: number): number {
  if (outstanding <= 0) return 0;
  const due = new Date(dueDateStr);
  if (Number.isNaN(due.getTime())) return 0;
  const diffMs = Date.now() - due.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

function mapMatchStatusDbToUi(status: MatchStatusDb): MatchStatus {
  if (status === 'MATCHED') return 'exact';
  if (status === 'POSSIBLE_MATCH') return 'possible';
  if (status === 'DUPLICATE') return 'duplicate';
  return 'unmatched';
}

function mapMatchStatusUiToDb(status: MatchStatus | MatchStatusDb): MatchStatusDb {
  if (status === 'exact' || status === 'MATCHED') return 'MATCHED';
  if (status === 'possible' || status === 'POSSIBLE_MATCH') return 'POSSIBLE_MATCH';
  if (status === 'duplicate' || status === 'DUPLICATE') return 'DUPLICATE';
  return 'UNMATCHED';
}

function mapReminderStatusDbToUi(status: ReminderStatusDb): ReminderStatus {
  switch (status) {
    case 'SENT':
      return 'sent';
    case 'APPROVED':
      return 'approved';
    case 'BLOCKED_NO_CONSENT':
    case 'BLOCKED_INVALID_CONTACT':
      return 'blocked';
    case 'PENDING_APPROVAL':
    default:
      return 'pending_approval';
  }
}

function mapReminderStatusUiToDb(status: ReminderStatus | ReminderStatusDb): ReminderStatusDb[] {
  switch (status) {
    case 'SENT':
    case 'sent':
      return ['SENT'];
    case 'APPROVED':
    case 'approved':
      return ['APPROVED'];
    case 'BLOCKED_NO_CONSENT':
      return ['BLOCKED_NO_CONSENT'];
    case 'BLOCKED_INVALID_CONTACT':
      return ['BLOCKED_INVALID_CONTACT'];
    case 'blocked':
      return ['BLOCKED_NO_CONSENT', 'BLOCKED_INVALID_CONTACT'];
    case 'PENDING_APPROVAL':
    case 'pending_approval':
    default:
      return ['PENDING_APPROVAL'];
  }
}

interface RawGuardian {
  id: string;
  student_id: string;
  name?: string;
  full_name?: string;
  relation?: string | null;
  contact?: string;
  phone_e164?: string | null;
  email?: string | null;
  consent_status?: Database['public']['Tables']['guardians']['Row']['consent_status'];
  whatsapp_consent?: boolean;
}

interface RawInvoiceItem {
  id: string;
  invoice_id: string;
  category_id: string;
  amount: number;
  fee_categories?: { id: string; name: string; description: string | null } | null;
}

interface RawInvoice {
  id: string;
  student_id: string;
  invoice_number: string;
  due_date: string;
  total_amount?: number;
  net_amount?: number;
  paid_amount: number;
  status: Database['public']['Tables']['fee_invoices']['Row']['status'];
  fee_invoice_items?: RawInvoiceItem[];
}

interface RawStudent {
  id: string;
  school_id: string;
  admission_number: string;
  name?: string;
  full_name?: string;
  grade: number | string;
  section: string;
  guardians?: RawGuardian | RawGuardian[] | null;
  fee_invoices?: RawInvoice[];
}

function extractGuardian(
  g?: RawGuardian | RawGuardian[] | null
): RawGuardian | undefined {
  if (!g) return undefined;
  return Array.isArray(g) ? g[0] : g;
}

function formatAiCommentary(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const risk = typeof obj.risk_level === 'string' ? `[Risk: ${obj.risk_level}] ` : '';
    const summary =
      typeof obj.executive_summary === 'string' ? obj.executive_summary : '';
    const priorityAction =
      typeof obj.priority_action === 'string' && obj.priority_action
        ? `• Priority Action: ${obj.priority_action}`
        : '';
    const actions = Array.isArray(obj.recommended_actions)
      ? obj.recommended_actions
          .filter((a): a is string => typeof a === 'string')
          .map((a) => `• ${a}`)
          .join('\n')
      : priorityAction;
    const combined = `${risk}${summary}${actions ? `\n${actions}` : ''}`.trim();
    return combined || null;
  }
  return null;
}

function parseGradeNumber(grade: number | string): number {
  const num = typeof grade === 'number' ? grade : Number(String(grade).replace(/\D/g, ''));
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function toStudentSummaryFromDb(
  st: RawStudent,
  lastSentByStudent?: Map<string, string>
): StudentSummary {
  const guardian = extractGuardian(st.guardians);
  const invoices = st.fee_invoices ?? [];

  const totalDemand = invoices.reduce(
    (sum, inv) => sum + Number(inv.net_amount ?? inv.total_amount ?? 0),
    0
  );
  const totalPaid = invoices.reduce((sum, inv) => sum + Number(inv.paid_amount || 0), 0);
  const outstandingBalance = Math.max(0, totalDemand - totalPaid);

  let maxOverdueDays = 0;
  let hasOverdueInv = false;
  for (const inv of invoices) {
    const net = Number(inv.net_amount ?? inv.total_amount ?? 0);
    const out = Math.max(0, net - Number(inv.paid_amount || 0));
    const days = computeOverdueDays(inv.due_date, out);
    if (days > maxOverdueDays) maxOverdueDays = days;
    if (out > 0 && (inv.status === 'OVERDUE' || days > 0)) {
      hasOverdueInv = true;
    }
  }

  let status: FeeStatus = 'paid';
  if (outstandingBalance === 0) {
    status = 'paid';
  } else if (hasOverdueInv) {
    status = 'overdue';
  } else if (totalPaid > 0) {
    status = 'partial';
  } else {
    status = 'overdue';
  }

  const contact = guardian?.phone_e164 ?? guardian?.contact ?? '';
  const consent: ConsentStatus =
    guardian?.whatsapp_consent === true
      ? 'granted'
      : guardian?.whatsapp_consent === false
        ? 'revoked'
        : mapConsentDbToUi(guardian?.consent_status);
  return {
    id: st.id,
    schoolId: st.school_id,
    admissionNumber: st.admission_number,
    name: st.full_name ?? st.name ?? 'Student',
    grade: parseGradeNumber(st.grade),
    section: st.section,
    guardianId: guardian?.id,
    guardianName: guardian?.full_name ?? guardian?.name ?? '—',
    guardianRelation: guardian?.relation ?? 'Guardian',
    guardianPhone: contact,
    guardianEmail: guardian?.email ?? '',
    consentStatus: consent,
    isContactValid: isValidIndianPhone(contact),
    totalDemand,
    totalPaid,
    outstandingBalance,
    status,
    maxOverdueDays,
    lastReminderSentAt: lastSentByStudent?.get(st.id) ?? null,
  };
}

function mapCollectionIntelligenceFromMetadata(
  timestamp: string,
  meta: Record<string, unknown>
): CollectionIntelligenceData {
  const bucketsRaw = (meta.ageing_buckets ?? meta) as Record<string, unknown>;
  const currentNotDue = Number(bucketsRaw.current_not_due ?? meta.current_not_due ?? 0);
  const days1_30 = Number(bucketsRaw.days_1_30 ?? bucketsRaw['0_30'] ?? meta.days_1_30 ?? 0);
  const days31_60 = Number(bucketsRaw.days_31_60 ?? bucketsRaw['31_60'] ?? meta.days_31_60 ?? 0);
  const days61_90 = Number(bucketsRaw.days_61_90 ?? bucketsRaw['61_90'] ?? meta.days_61_90 ?? 0);
  const days90Plus = Number(bucketsRaw.days_90_plus ?? bucketsRaw['90_plus'] ?? meta.days_90_plus ?? 0);

  const rawGradeBreakdown = Array.isArray(meta.grade_breakdown)
    ? (meta.grade_breakdown as Array<Record<string, unknown>>)
    : Array.isArray(meta.by_grade)
      ? (meta.by_grade as Array<Record<string, unknown>>)
      : [];

  const gradeAgeingHeatmap = rawGradeBreakdown
    .map((g) => {
      const b0 = Number(g.days_1_30 ?? g['0_30'] ?? g.b0_30 ?? g['0-30'] ?? 0);
      const b31 = Number(g.days_31_60 ?? g['31_60'] ?? g.b31_60 ?? g['31-60'] ?? 0);
      const b61 = Number(g.days_61_90 ?? g['61_90'] ?? g.b61_90 ?? g['61-90'] ?? 0);
      const b90 = Number(g.days_90_plus ?? g['90_plus'] ?? g.b90Plus ?? g['90+'] ?? 0);
      const total = Number(
        g.total ?? g.total_outstanding ?? g.outstanding_amount ?? b0 + b31 + b61 + b90
      );
      const gradeNum = parseGradeNumber(g.grade as string | number);
      const gradeLabel = String(g.grade ?? 'Unknown').startsWith('Grade')
        ? String(g.grade)
        : `Grade ${g.grade ?? '—'}`;
      return {
        gradeNum,
        grade: gradeLabel,
        b0_30: b0,
        b31_60: b31,
        b61_90: b61,
        b90Plus: b90,
        total,
      };
    })
    .sort((a, b) => a.gradeNum - b.gradeNum)
    .map(({ gradeNum: _gn, ...rest }) => rest);

  const rawPriority = Array.isArray(meta.priority_accounts)
    ? (meta.priority_accounts as Array<Record<string, unknown>>)
    : [];

  const priorityAccounts: CollectionIntelligenceData['priorityAccounts'] = rawPriority.map((p) => {
    const days = Number(p.overdue_days ?? p.overdueDays ?? p.max_overdue_days ?? 0);
    const outstanding = Number(
      p.outstanding_amount ?? p.outstandingBalance ?? p.total_due ?? p.outstanding ?? 0
    );
    const bucket: '0-30' | '31-60' | '61-90' | '90+' =
      days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
    return {
      studentId: String(p.student_id ?? p.studentId ?? p.id ?? ''),
      admissionNumber: String(p.admission_number ?? p.admissionNumber ?? '—'),
      name: String(p.name ?? p.student_name ?? 'Student'),
      grade: parseGradeNumber((p.grade as string | number) ?? 0),
      section: String(p.section ?? ''),
      guardianName: String(p.guardian_name ?? p.guardianName ?? '—'),
      consentStatus: mapConsentDbToUi(String(p.consent_status ?? p.consentStatus ?? 'GRANTED')),
      isContactValid:
        typeof p.is_contact_valid === 'boolean'
          ? p.is_contact_valid
          : typeof p.isContactValid === 'boolean'
            ? p.isContactValid
            : true,
      outstandingAmount: outstanding,
      overdueDays: days,
      priorityScore: Number(p.priority_score ?? p.priorityScore ?? 0),
      ageingBucket: (p.ageing_bucket as '0-30' | '31-60' | '61-90' | '90+') ?? bucket,
      recommendedAction: String(
        p.recommended_action ?? p.recommendedAction ?? 'Send Fee Reminder'
      ),
      reason: String(
        p.reason ??
          p.ai_reason ??
          `${days}d overdue · ₹${outstanding.toLocaleString('en-IN')} outstanding`
      ),
      lastReminderSentAt: (p.last_reminder_sent_at as string | null) ?? null,
    };
  });

  const over60Total = days61_90 + days90Plus;
  let aiCommentary = formatAiCommentary(meta.ai_commentary);
  if (aiCommentary && over60Total > 0 && aiCommentary.includes('INR 0 aged over 60 days')) {
    aiCommentary = aiCommentary.replace(
      'INR 0 aged over 60 days',
      `INR ${over60Total.toLocaleString('en-IN')} aged over 60 days`
    );
  }

  return {
    lastAnalyzedAt: timestamp,
    ageingBuckets: {
      current_not_due: currentNotDue,
      days_1_30: days1_30,
      days_31_60: days31_60,
      days_61_90: days61_90,
      days_90_plus: days90Plus,
    },
    aiCommentary,
    priorityAccounts,
    gradeAgeingHeatmap,
  };
}

export const api = {
  async getSchoolMembers(schoolId?: string): Promise<SchoolMemberRow[]> {
    const sid = resolveSchoolId(schoolId);
    if (USE_MOCKS) {
      return [
        {
          id: 'mock-principal',
          school_id: sid,
          user_id: null,
          email: 'principal@gnanovademo.edu.in',
          full_name: 'Dr. R. K. Verma (Principal)',
          role: 'PRINCIPAL',
        },
        {
          id: 'mock-finance',
          school_id: sid,
          user_id: null,
          email: 'finance@gnanovademo.edu.in',
          full_name: 'Anjali Mehta (Finance Manager)',
          role: 'FINANCE_MANAGER',
        },
        {
          id: 'mock-school-admin',
          school_id: sid,
          user_id: null,
          email: 'schooladmin@gnanovademo.edu.in',
          full_name: 'Suresh Nair (School Admin)',
          role: 'SCHOOL_ADMIN',
        },
        {
          id: 'mock-system-admin',
          school_id: sid,
          user_id: null,
          email: 'sysadmin@gnanovademo.edu.in',
          full_name: 'Vikram Rao (System Admin)',
          role: 'SYSTEM_ADMIN',
        },
      ];
    }
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('users')
      .select('id, school_id, email, full_name')
      .eq('school_id', sid);
    if (error) return [];
    const inferRoleFromEmail = (email: string) => {
      const lower = email.toLowerCase();
      if (lower.includes('transport')) return 'TRANSPORT_MANAGER';
      if (lower.includes('finance')) return 'FINANCE_MANAGER';
      if (lower.includes('schooladmin')) return 'SCHOOL_ADMIN';
      if (lower.includes('sysadmin')) return 'SYSTEM_ADMIN';
      return 'PRINCIPAL';
    };
    return (data ?? []).map((row) => ({
      id: row.id,
      school_id: row.school_id,
      user_id: row.id,
      email: row.email,
      full_name: row.full_name,
      role: normalizeUserRole(inferRoleFromEmail(row.email)),
    }));
  },

  async resolveMemberByEmail(
    email: string,
    schoolId?: string
  ): Promise<SchoolMemberRow | null> {
    if (!email) return null;
    if (USE_MOCKS) {
      const members = await api.getSchoolMembers(schoolId);
      return members.find((m) => m.email.toLowerCase() === email.toLowerCase()) ?? null;
    }
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('users')
      .select('id, school_id, email, full_name')
      .ilike('email', email.trim())
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    const lower = data.email.toLowerCase();
    const inferredRole = lower.includes('transport')
      ? 'TRANSPORT_MANAGER'
      : lower.includes('finance')
        ? 'FINANCE_MANAGER'
        : lower.includes('schooladmin')
          ? 'SCHOOL_ADMIN'
          : lower.includes('sysadmin')
            ? 'SYSTEM_ADMIN'
            : 'PRINCIPAL';
    return {
      id: data.id,
      school_id: data.school_id,
      user_id: data.id,
      email: data.email,
      full_name: data.full_name,
      role: normalizeUserRole(inferredRole),
    };
  },

  async getSchools(): Promise<Array<{ id: string; name: string; academicYear: string }>> {
    if (USE_MOCKS) {
      return [
        {
          id: DEFAULT_SCHOOL_ID,
          name: 'Gnanova International Academy',
          academicYear: 'AY 2026-27',
        },
      ];
    }
    const client = getSupabaseClient();
    const { data, error } = await client.from('schools').select('id, name');
    if (error) {
      return [
        {
          id: DEFAULT_SCHOOL_ID,
          name: 'Gnanova International Academy',
          academicYear: 'AY 2026-27',
        },
      ];
    }
    return (data ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      academicYear: 'AY 2026-27',
    }));
  },

  async getDashboardSummary(schoolId?: string): Promise<DashboardSummary> {
    if (USE_MOCKS) return mockAdapter.getDashboardSummary();

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();

    const [
      schoolRes,
      students,
      payments,
      recons,
      reminders,
      runsRes,
    ] = await Promise.all([
      client.from('schools').select('id, name').eq('id', sid).maybeSingle(),
      fetchAllPages<RawStudent>((from, to) =>
        client
          .from('students')
          .select('id, school_id, admission_number, full_name, grade, section, fee_invoices(*, fee_invoice_items(*, fee_categories(*)))')
          .eq('school_id', sid)
          .order('id', { ascending: true })
          .range(from, to) as never
      ),
      fetchAllPages<{ id: string; amount: number; payment_date: string }>((from, to) =>
        client
          .from('payments')
          .select('id, amount, payment_date')
          .eq('school_id', sid)
          .order('payment_date', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to) as never
      ),
      fetchAllPages<{ id: string; match_confidence: string; status: string }>((from, to) =>
        client
          .from('reconciliations')
          .select('id, match_confidence, status')
          .eq('school_id', sid)
          .order('id', { ascending: true })
          .range(from, to) as never
      ),
      fetchAllPages<{ id: string; status: string }>((from, to) =>
        client
          .from('reminders')
          .select('id, status')
          .eq('school_id', sid)
          .order('id', { ascending: true })
          .range(from, to) as never
      ),
      client
        .from('workflow_runs')
        .select('*')
        .eq('school_id', sid)
        .order('started_at', { ascending: false })
        .limit(10),
    ]);

    let totalDemand = 0;
    let totalCollected = 0;

    const gradeMap = new Map<number, { demand: number; collected: number; outstanding: number }>();
    const catMap = new Map<string, { demand: number; collected: number; outstanding: number }>();
    const buckets = {
      '0-30': { amount: 0, students: new Set<string>() },
      '31-60': { amount: 0, students: new Set<string>() },
      '61-90': { amount: 0, students: new Set<string>() },
      '90+': { amount: 0, students: new Set<string>() },
    };

    for (const st of students) {
      const g = parseGradeNumber(st.grade);
      if (!gradeMap.has(g)) {
        gradeMap.set(g, { demand: 0, collected: 0, outstanding: 0 });
      }
      const gm = gradeMap.get(g)!;

      for (const inv of st.fee_invoices ?? []) {
        const invTotal = Number(inv.net_amount ?? inv.total_amount ?? 0);
        const invPaid = Number(inv.paid_amount || 0);
        const invOut = Math.max(0, invTotal - invPaid);

        totalDemand += invTotal;
        totalCollected += invPaid;
        gm.demand += invTotal;
        gm.collected += invPaid;
        gm.outstanding += invOut;

        const paidRatio = invTotal > 0 ? invPaid / invTotal : 1;
        for (const item of inv.fee_invoice_items ?? []) {
          const catName = item.fee_categories?.name || 'Tuition';
          if (!catMap.has(catName)) {
            catMap.set(catName, { demand: 0, collected: 0, outstanding: 0 });
          }
          const cm = catMap.get(catName)!;
          const amt = Number(item.amount || 0);
          const itemPaid = Math.round(amt * paidRatio);
          cm.demand += amt;
          cm.collected += itemPaid;
          cm.outstanding += Math.max(0, amt - itemPaid);
        }

        if (invOut > 0) {
          const days = computeOverdueDays(inv.due_date, invOut);
          const bKey =
            days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
          buckets[bKey].amount += invOut;
          buckets[bKey].students.add(st.id);
        }
      }
    }

    const totalOutstanding = Math.max(0, totalDemand - totalCollected);
    const collectionRate =
      totalDemand > 0 ? Number(((totalCollected / totalDemand) * 100).toFixed(1)) : 0;

    // Monthly collection trend from live payments, padded across the academic year timeline
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthTotals = new Map<string, number>();
    let minYm: number | null = null;
    let maxYm: number | null = null;

    for (const p of payments) {
      const d = new Date(p.payment_date);
      if (Number.isNaN(d.getTime())) continue;
      const y = d.getFullYear();
      const m = d.getMonth();
      const ym = y * 12 + m;
      minYm = minYm === null ? ym : Math.min(minYm, ym);
      maxYm = maxYm === null ? ym : Math.max(maxYm, ym);
      const key = `${y}-${m}`;
      monthTotals.set(key, (monthTotals.get(key) ?? 0) + Number(p.amount || 0));
    }

    let monthlyTrend: Array<{ month: string; collected: number; target: number }> = [];
    if (monthTotals.size > 0 && minYm !== null && maxYm !== null) {
      const now = new Date();
      const ayStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
      const rangeStartYm = Math.min(minYm, ayStartYear * 12 + 3); // Academic year starts in April
      const rangeEndYm = Math.max(maxYm, now.getFullYear() * 12 + now.getMonth());

      const monthCount = rangeEndYm - rangeStartYm + 1;
      const monthlyTarget =
        totalDemand > 0 ? Math.round(totalDemand / Math.max(12, monthCount)) : 0;

      for (let ym = rangeStartYm; ym <= rangeEndYm; ym++) {
        const y = Math.floor(ym / 12);
        const m = ym % 12;
        monthlyTrend.push({
          month: `${monthNames[m]} ${String(y).slice(-2)}`,
          collected: monthTotals.get(`${y}-${m}`) ?? 0,
          target: monthlyTarget,
        });
      }
    }

    const possibleMatchesCount = recons.filter(
      (r) => r.status === 'pending_review' && (r.match_confidence === 'possible' || r.match_confidence === 'medium' || r.match_confidence === 'ai_flagged')
    ).length;
    const unmatchedCount = recons.filter(
      (r) => r.match_confidence === 'unmatched' || r.match_confidence === 'low'
    ).length;
    const duplicateCount = recons.filter((r) => r.match_confidence === 'duplicate').length;
    const unresolvedExceptions = possibleMatchesCount + unmatchedCount + duplicateCount;

    const blockedRemindersCount = reminders.filter(
      (r) => r.status === 'BLOCKED_NO_CONSENT' || r.status === 'BLOCKED_INVALID_CONTACT'
    ).length;

    const collectionByGrade = Array.from(gradeMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([grade, v]) => ({
        grade: grade > 0 ? `Grade ${grade}` : 'Unassigned',
        demand: v.demand,
        collected: v.collected,
        outstanding: v.outstanding,
      }));

    const collectionByCategory = Array.from(catMap.entries()).map(([category, v]) => ({
      category,
      demand: v.demand,
      collected: v.collected,
      outstanding: v.outstanding,
      collectionRate: v.demand > 0 ? Number(((v.collected / v.demand) * 100).toFixed(1)) : 0,
    }));

    const ageingBuckets = [
      {
        bucket: '0-30' as const,
        label: '0–30 Days',
        amount: buckets['0-30'].amount,
        studentCount: buckets['0-30'].students.size,
      },
      {
        bucket: '31-60' as const,
        label: '31–60 Days',
        amount: buckets['31-60'].amount,
        studentCount: buckets['31-60'].students.size,
      },
      {
        bucket: '61-90' as const,
        label: '61–90 Days',
        amount: buckets['61-90'].amount,
        studentCount: buckets['61-90'].students.size,
      },
      {
        bucket: '90+' as const,
        label: '90+ Days',
        amount: buckets['90+'].amount,
        studentCount: buckets['90+'].students.size,
      },
    ];

    const managementInsight =
      `Live Supabase ledger tracks ${students.length} student(s) with a ${collectionRate.toFixed(1)}% collection rate and ${unresolvedExceptions} unresolved reconciliation exception(s). Run WF06 Daily Sweep to generate executive digest.`;

    return {
      schoolName: schoolRes.data?.name ?? 'Gnanova School OS',
      academicYear: 'AY 2026-27',
      lastUpdated: new Date().toISOString(),
      kpis: {
        totalDemand,
        totalCollected,
        totalOutstanding,
        collectionRate,
        unresolvedExceptions,
      },
      monthlyTrend,
      collectionByGrade,
      collectionByCategory,
      ageingBuckets,
      exceptions: {
        unmatchedCount,
        duplicateCount,
        failedRemindersCount: 0,
        blockedRemindersCount,
        possibleMatchesCount,
      },
      recentWorkflowRuns: ((runsRes.data ?? []) as WorkflowRunRow[]).map(mapWorkflowRunRow),
      managementInsight,
    };
  },

  async getStudents(
    params: {
      schoolId?: string;
      search?: string;
      grade?: string;
      section?: string;
      status?: string;
      consentStatus?: string;
      contactHealth?: string;
      minBalance?: number;
      maxBalance?: number;
      sortBy?: 'name' | 'grade' | 'outstandingBalance' | 'maxOverdueDays' | 'admissionNumber';
      sortDir?: 'asc' | 'desc';
      page?: number;
      pageSize?: number;
    } = {}
  ): Promise<StudentsListResponse> {
    if (USE_MOCKS) return mockAdapter.getStudents(params);

    const sid = resolveSchoolId(params.schoolId);
    const client = getSupabaseClient();

    const [rawStudents, sentReminders] = await Promise.all([
      fetchAllPages<RawStudent>((from, to) =>
        client
          .from('students')
          .select('*, guardians(*), fee_invoices(*)')
          .eq('school_id', sid)
          .order('id', { ascending: true })
          .range(from, to) as never
      ),
      fetchAllPages<{ student_id: string; sent_at: string | null }>((from, to) =>
        client
          .from('reminders')
          .select('student_id, sent_at')
          .eq('school_id', sid)
          .in('status', ['SENT', 'sent_mock', 'sent'] as never)
          .order('sent_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to) as never
      ),
    ]);

    const lastSentMap = new Map<string, string>();
    for (const r of sentReminders) {
      if (r.sent_at && !lastSentMap.has(r.student_id)) {
        lastSentMap.set(r.student_id, r.sent_at);
      }
    }

    let items = rawStudents.map((st) =>
      toStudentSummaryFromDb(st, lastSentMap)
    );

    const q = params.search?.trim().toLowerCase();
    if (q) {
      items = items.filter(
        (st) =>
          st.name.toLowerCase().includes(q) ||
          st.admissionNumber.toLowerCase().includes(q) ||
          st.guardianName.toLowerCase().includes(q) ||
          st.guardianPhone.toLowerCase().includes(q)
      );
    }
    if (params.grade && params.grade !== 'all') {
      items = items.filter((st) => String(st.grade) === params.grade);
    }
    if (params.section && params.section !== 'all') {
      items = items.filter((st) => st.section.toUpperCase() === params.section!.toUpperCase());
    }
    if (params.status && params.status !== 'all') {
      items = items.filter((st) => st.status === params.status);
    }

    const consentSummary = {
      granted: items.filter((st) => st.consentStatus === 'granted').length,
      pending: items.filter((st) => st.consentStatus === 'pending').length,
      revoked: items.filter((st) => st.consentStatus === 'revoked').length,
      invalidContact: items.filter((st) => !st.isContactValid).length,
    };

    if (params.consentStatus && params.consentStatus !== 'all') {
      items = items.filter((st) => st.consentStatus === params.consentStatus);
    }
    if (params.contactHealth === 'valid') {
      items = items.filter((st) => st.isContactValid);
    } else if (params.contactHealth === 'invalid') {
      items = items.filter((st) => !st.isContactValid);
    }
    if (params.minBalance !== undefined) {
      items = items.filter((st) => st.outstandingBalance >= params.minBalance!);
    }
    if (params.maxBalance !== undefined) {
      items = items.filter((st) => st.outstandingBalance <= params.maxBalance!);
    }

    const sortBy = params.sortBy ?? 'outstandingBalance';
    const sortDir = params.sortDir ?? 'desc';
    const mult = sortDir === 'asc' ? 1 : -1;
    items.sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      if (typeof av === 'number' && typeof bv === 'number') {
        return (av - bv) * mult;
      }
      return String(av).localeCompare(String(bv)) * mult;
    });

    const total = items.length;
    const page = Math.max(1, params.page ?? 1);
    const pageSize = params.pageSize ?? 15;
    const paged = items.slice((page - 1) * pageSize, page * pageSize);

    return { items: paged, total, page, pageSize, consentSummary };
  },

  async getStudentById(id: string, schoolId?: string): Promise<StudentDetail> {
    if (USE_MOCKS) return mockAdapter.getStudentById(id);

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();

    const [studentRes, paymentsRes, reminderRes] = await Promise.all([
      client
        .from('students')
        .select('*, guardians(*), fee_invoices(*, fee_invoice_items(*, fee_categories(*)))')
        .eq('id', id)
        .eq('school_id', sid)
        .single(),
      client
        .from('payments')
        .select('*, payment_allocations(*)')
        .eq('student_id', id)
        .eq('school_id', sid)
        .order('payment_date', { ascending: false }),
      client
        .from('reminders')
        .select('sent_at')
        .eq('student_id', id)
        .eq('school_id', sid)
        .in('status', ['SENT', 'sent_mock', 'sent'] as never)
        .order('sent_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (studentRes.error) {
      throw new Error(`Failed to load student profile: ${studentRes.error.message}`);
    }

    const raw = studentRes.data as unknown as RawStudent;
    const lastSentMap = new Map<string, string>();
    if (reminderRes.data?.sent_at) {
      lastSentMap.set(raw.id, reminderRes.data.sent_at);
    }

    const summary = toStudentSummaryFromDb(raw, lastSentMap);
    const rawGuardian = extractGuardian(raw.guardians);

    const invoiceMap = new Map<string, string>();
    const invoices: FeeInvoice[] = (raw.fee_invoices ?? []).map((inv) => {
      invoiceMap.set(inv.id, inv.invoice_number);
      const totalAmount = Number(inv.net_amount ?? inv.total_amount ?? 0);
      const paidAmount = Number(inv.paid_amount || 0);
      const outstandingAmount = Math.max(0, totalAmount - paidAmount);
      return {
        id: inv.id,
        studentId: inv.student_id,
        invoiceNumber: inv.invoice_number,
        termLabel: 'Fee Invoice',
        dueDate: inv.due_date,
        totalAmount,
        paidAmount,
        outstandingAmount,
        status: mapInvoiceStatusDbToUi(inv.status, outstandingAmount, paidAmount),
        overdueDays: computeOverdueDays(inv.due_date, outstandingAmount),
        items: (inv.fee_invoice_items ?? []).map((item) => ({
          id: item.id,
          invoiceId: item.invoice_id,
          categoryId: item.category_id,
          categoryName: item.fee_categories?.name ?? 'Fee Item',
          amount: Number(item.amount || 0),
        })),
      };
    });

    interface RawPaymentRow {
      id: string;
      student_id: string;
      transaction_reference?: string;
      payment_reference?: string;
      payment_mode?: string;
      verification_status?: string;
      amount: number;
      payment_date: string;
      payment_allocations?: Array<{
        id: string;
        payment_id: string;
        invoice_id: string;
        allocated_amount: number;
      }>;
    }

    const payments: PaymentRecord[] = ((paymentsRes.data ?? []) as unknown as RawPaymentRow[]).map(
      (p) => {
        const ref = p.payment_reference ?? p.transaction_reference ?? '—';
        return {
          id: p.id,
          studentId: p.student_id,
          transactionReference: ref,
          amount: Number(p.amount || 0),
          paymentDate: p.payment_date,
          mode:
            p.payment_mode ||
            (ref.startsWith('UPI')
              ? 'UPI'
              : ref.startsWith('IMPS')
                ? 'IMPS'
                : 'NEFT'),
          verified: (p.verification_status ?? 'verified').toLowerCase() === 'verified',
          allocations: (p.payment_allocations ?? []).map((a) => ({
            invoiceId: a.invoice_id,
            invoiceNumber: invoiceMap.get(a.invoice_id) ?? a.invoice_id.slice(0, 8),
            allocatedAmount: Number(a.allocated_amount || 0),
          })),
        };
      }
    );

    const gContact = rawGuardian?.phone_e164 ?? rawGuardian?.contact ?? '';
    return {
      ...summary,
      guardian: {
        id: rawGuardian?.id ?? '',
        studentId: raw.id,
        name: rawGuardian?.full_name ?? rawGuardian?.name ?? '—',
        relation: rawGuardian?.relation ?? 'Guardian',
        contact: gContact,
        email: rawGuardian?.email ?? '',
        consentStatus: summary.consentStatus,
        isContactValid: isValidIndianPhone(gContact),
      },
      invoices,
      payments,
    };
  },

  async importFeeStudentCsv(
    rows: FeeStudentCsvRow[],
    actor: ActorContext,
    schoolId?: string
  ): Promise<WorkflowTriggerResponse> {
    if (USE_MOCKS) {
      const mapped: FeeImportRowInput[] = rows.map((r) => ({
        admissionNumber: r.admission_number,
        studentName: r.student_name,
        grade: parseGradeNumber(r.grade),
        section: r.section,
        category: 'Tuition',
        amount: Number(r.total_amount),
        dueDate: r.due_date,
      }));
      return mockAdapter.importFees(mapped, actor);
    }

    const sid = resolveSchoolId(schoolId);
    const header =
      'admission_number,student_name,grade,section,guardian_name,guardian_contact,consent_status,invoice_number,due_date,total_amount';
    const csvLines = rows.map((r) =>
      [
        r.admission_number,
        r.student_name,
        r.grade,
        r.section,
        r.guardian_name,
        r.guardian_contact,
        r.consent_status,
        r.invoice_number,
        r.due_date,
        r.total_amount,
      ]
        .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
        .join(',')
    );
    const res = await callWorkflowBridge('WF01', {
      school_id: sid,
      academic_year_id: '00000000-0000-0000-0000-000000000000',
      csv_text: [header, ...csvLines].join('\n'),
    });
    return { runId: res.run_id, status: 'running' };
  },

  async runReconciliation(
    transactions: BankCsvRowInput[],
    actor: ActorContext,
    schoolId?: string
  ): Promise<WorkflowTriggerResponse> {
    if (USE_MOCKS) return mockAdapter.runReconciliation(transactions, actor);

    const sid = resolveSchoolId(schoolId);
    const header = 'bank_reference,date,amount,description';
    const csvLines = transactions.map((t) =>
      [t.bankReference, t.transactionDate, t.amount, t.description]
        .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
        .join(',')
    );
    const res = await callWorkflowBridge('WF02', {
      school_id: sid,
      bank_account_id: '00000000-0000-0000-0000-000000000000',
      csv_text: [header, ...csvLines].join('\n'),
    });
    return { runId: res.run_id, status: 'running' };
  },

  async getReconciliationTransactions(
    status?: MatchStatus | MatchStatusDb,
    schoolId?: string
  ): Promise<{
    items: ReconciliationItem[];
    counts: Record<MatchStatus, number>;
  }> {
    if (USE_MOCKS) {
      const uiStatus = status ? mapMatchStatusDbToUi(mapMatchStatusUiToDb(status)) : undefined;
      return mockAdapter.getReconciliationTransactions(uiStatus);
    }

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();

    const [rawRecons, rawReconStudents] = await Promise.all([
      fetchAllPages<Record<string, unknown>>((from, to) =>
        client
          .from('reconciliations')
          .select('*, bank_transactions(*), payments(*)')
          .eq('school_id', sid)
          .order('id', { ascending: true })
          .range(from, to) as never
      ),
      fetchAllPages<{
        id: string;
        name: string;
        admission_number: string;
        fee_invoices?: RawInvoice[];
      }>((from, to) =>
        client
          .from('students')
          .select('id, name, admission_number, fee_invoices(id, invoice_number, total_amount, paid_amount, status)')
          .eq('school_id', sid)
          .order('id', { ascending: true })
          .range(from, to) as never
      ),
    ]);

    const studentLookup = new Map<
      string,
      {
        id: string;
        name: string;
        admission_number: string;
        openInvoice?: { id: string; invoice_number: string; balance: number };
      }
    >();
    const studentsList: Array<{
      id: string;
      name: string;
      admission_number: string;
      openInvoice?: { id: string; invoice_number: string; balance: number };
    }> = [];

    for (const s of rawReconStudents) {
      const invs = (s.fee_invoices ?? []) as Array<{
        id: string;
        invoice_number: string;
        total_amount: number;
        paid_amount: number;
        status: string;
      }>;
      const openInv = invs.find((i) => Number(i.total_amount) - Number(i.paid_amount) > 0);
      const entry = {
        id: s.id,
        name: s.name,
        admission_number: s.admission_number,
        openInvoice: openInv
          ? {
            id: openInv.id,
            invoice_number: openInv.invoice_number,
            balance: Math.max(0, Number(openInv.total_amount) - Number(openInv.paid_amount)),
          }
          : undefined,
      };
      studentLookup.set(s.id, entry);
      studentsList.push(entry);
    }

    interface RawReconRow {
      id: string;
      school_id: string;
      bank_transaction_id: string;
      payment_id: string | null;
      match_status: MatchStatusDb;
      status?: string | null;
      confidence_score?: number | null;
      reviewed_by: string | null;
      reviewed_at?: string | null;
      ai_notes: string | null;
      ai_explanation?: string | null;
      match_evidence?: Record<string, unknown> | null;
      fee_invoice_id?: string | null;
      bank_transactions: {
        id: string;
        bank_reference: string;
        date: string;
        amount: number;
        description: string | null;
      } | null;
      payments: {
        id: string;
        student_id: string;
        transaction_reference: string;
        amount: number;
        payment_date: string;
      } | null;
    }

    const rows = rawRecons as unknown as RawReconRow[];
    const counts: Record<MatchStatus, number> = {
      exact: 0,
      possible: 0,
      unmatched: 0,
      duplicate: 0,
    };

    const mapped: ReconciliationItem[] = rows.map((row) => {
      const uiStatus = mapMatchStatusDbToUi(row.match_status);
      counts[uiStatus] += 1;

      const bank = row.bank_transactions;
      const desc = bank?.description ?? '';

      // Try resolving linked payment student or admission number / name mention in narration/ai_notes
      let candidate = row.payments?.student_id
        ? studentLookup.get(row.payments.student_id)
        : undefined;
      if (!candidate && (desc || row.ai_notes)) {
        const searchBlob = `${desc} ${row.ai_notes ?? ''}`.toLowerCase();
        candidate = studentsList.find(
          (st) =>
            searchBlob.includes(st.admission_number.toLowerCase()) ||
            searchBlob.includes(st.name.toLowerCase())
        );
      }

      const confMatch = row.ai_notes?.match(/\[Conf:\s*([0-9.]+)\]/i);
      const parsedConf = row.confidence_score ?? (confMatch ? Number(confMatch[1]) : null);
      const confidence =
        parsedConf !== null && Number.isFinite(parsedConf)
          ? Math.round(parsedConf <= 1 ? parsedConf * 100 : parsedConf)
          : row.match_status === 'MATCHED'
            ? 98
            : row.match_status === 'POSSIBLE_MATCH'
              ? 76
              : row.match_status === 'DUPLICATE'
                ? 95
                : 25;

      const rowStatusLower = (row.status ?? '').toLowerCase();
      const isRejected =
        rowStatusLower === 'rejected' ||
        Boolean(row.ai_notes && row.ai_notes.includes('[REJECTED'));
      const isApproved = rowStatusLower === 'approved' || (!isRejected && Boolean(row.reviewed_by));
      const rejectMatch = row.ai_notes?.match(/\[REJECTED[^\]]*\]\s*([^|]*)/);
      const reviewNote = rejectMatch?.[1]?.trim() || null;

      return {
        id: row.id,
        bankTransactionId: row.bank_transaction_id,
        bankReference: bank?.bank_reference ?? '—',
        transactionDate: bank?.date ?? '',
        amount: Number(bank?.amount ?? 0),
        description: desc || 'No bank narration',
        matchStatus: uiStatus,
        matchStatusDb: row.match_status,
        paymentId: row.payment_id,
        confidence,
        deterministicReason:
          row.match_status === 'MATCHED'
            ? 'Matched bank reference and payment amount'
            : row.match_status === 'DUPLICATE'
              ? 'Duplicate bank reference detected'
              : row.match_status === 'POSSIBLE_MATCH'
                ? 'Partial match requires Finance approval'
                : 'No deterministic student identifier found',
        aiSuggestion: row.ai_explanation ?? row.ai_notes ?? 'No AI notes recorded.',
        aiNotes: row.ai_notes,
        aiExplanation: row.ai_explanation ?? row.ai_notes,
        matchEvidence: row.match_evidence ?? null,
        status: row.status ?? null,
        suggestedStudentId: candidate?.id ?? null,
        suggestedStudentName: candidate?.name ?? null,
        suggestedAdmissionNo: candidate?.admission_number ?? null,
        suggestedInvoiceId: row.fee_invoice_id ?? candidate?.openInvoice?.id ?? null,
        suggestedInvoiceNumber: candidate?.openInvoice?.invoice_number ?? null,
        suggestedInvoiceBalance: candidate?.openInvoice?.balance ?? null,
        reviewedBy: row.reviewed_by,
        reviewedAt: row.reviewed_at ?? null,
        reviewNote,
        decision: isRejected ? 'rejected' : isApproved ? 'approved' : null,
      };
    });

    const targetStatus = status ? mapMatchStatusDbToUi(mapMatchStatusUiToDb(status)) : undefined;
    const filtered = targetStatus ? mapped.filter((m) => m.matchStatus === targetStatus) : mapped;

    return { items: filtered, counts };
  },

  async approveAndPostReconciliationPayment(
    payload: {
      student_id: string | null;
      transaction_reference: string;
      amount: number;
      payment_date: string;
      approved_by: string;
      reconciliation_id: string;
      is_dual_approval?: boolean;
      dual_approval_granted?: boolean;
      approval_request_id?: string;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<WorkflowTriggerResponse> {
    const validStudentId = toNullableUuid(payload.student_id);
    if (!validStudentId) {
      throw new Error(
        'Validation Error: Select a valid student from public.students before posting WF05_PAYMENT_UPDATE (student_id cannot be null).'
      );
    }
    const validReconId = toNullableUuid(payload.reconciliation_id);
    if (!validReconId) {
      throw new Error('Validation Error: reconciliation_id is required before posting WF05_PAYMENT_UPDATE.');
    }

    if (USE_MOCKS) {
      await mockAdapter.reviewReconciliation(
        validReconId,
        {
          decision: 'assign',
          studentId: validStudentId,
          note: `Approved by ${payload.approved_by}`,
        },
        actor
      );
      return { runId: `mock-wf05-${Date.now()}`, status: 'success' };
    }

    const res = await triggerWorkflow(
      resolveSchoolId(schoolId),
      'WF05_PAYMENT_UPDATE',
      {
        ...payload,
        student_id: validStudentId,
        reconciliation_id: validReconId,
      },
      { userId: actor.userId, role: resolveActorRole(actor) }
    );
    return { runId: res.id, status: 'running' };
  },

  async syncReconciliationAfterPayment(
    reconciliationId: string,
    reviewedBy: string,
    paymentId?: string | null,
    schoolId?: string
  ): Promise<void> {
    if (USE_MOCKS) return;
    const validReconId = toNullableUuid(reconciliationId);
    if (!validReconId) return;

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const { data: current } = await client
      .from('reconciliations')
      .select('id, match_status, payment_id, reviewed_by')
      .eq('id', validReconId)
      .eq('school_id', sid)
      .maybeSingle();

    if (!current) return;
    const validPaymentId = toNullableUuid(paymentId);
    const needsUpdate =
      current.match_status !== 'MATCHED' ||
      !current.reviewed_by ||
      (validPaymentId && !current.payment_id);

    if (!needsUpdate) return;

    const updatePayload: Database['public']['Tables']['reconciliations']['Update'] = {
      match_status: 'MATCHED',
      reviewed_by: reviewedBy,
    };
    if (validPaymentId && !current.payment_id) {
      updatePayload.payment_id = validPaymentId;
    }

    await client
      .from('reconciliations')
      .update(updatePayload)
      .eq('id', validReconId)
      .eq('school_id', sid);
  },

  async rejectReconciliation(
    reconciliationId: string,
    note: string,
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const cleanNote = note.trim() || 'Rejected by finance reviewer';
    if (USE_MOCKS) {
      await mockAdapter.reviewReconciliation(
        reconciliationId,
        { decision: 'reject', note: cleanNote },
        actor
      );
      return;
    }

    const actorRole = resolveActorRole(actor);
    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const reviewer = actor.userEmail || actor.userName || actor.userId || 'Reviewer';

    const { data: existing } = await client
      .from('reconciliations')
      .select('id, ai_notes, match_status, bank_transaction_id, bank_transactions(amount)')
      .eq('id', reconciliationId)
      .eq('school_id', sid)
      .maybeSingle();

    const rawTx = existing?.bank_transactions as { amount?: number } | null | undefined;
    const txAmount = Number(rawTx?.amount ?? 0);
    if (!hasPermission(actorRole, 'payments.post', { amount: txAmount })) {
      throw new Error(
        `Access Denied: Role ${actorRole} cannot reject reconciliation entries${actorRole === 'PRINCIPAL' ? ' below ₹25,000' : ''
        }.`
      );
    }

    const rejectionTag = `[REJECTED by ${reviewer} at ${new Date().toISOString()}] ${cleanNote}`;
    const updatedNotes = existing?.ai_notes
      ? `${existing.ai_notes} | ${rejectionTag}`
      : rejectionTag;

    const { error } = await client
      .from('reconciliations')
      .update({
        reviewed_by: reviewer,
        ai_notes: updatedNotes,
      })
      .eq('id', reconciliationId)
      .eq('school_id', sid);

    if (error) {
      throw new Error(`Failed to reject reconciliation: ${error.message}`);
    }

    await api.recordAuditEvent(
      {
        userId: actor.userId,
        userName: actor.userName,
        userRole: actor.userRole,
        action: 'RECONCILIATION_REJECTED',
        entityType: 'reconciliation',
        entityId: reconciliationId,
        workflowEvent: 'WF02',
        details: {
          reconciliation_id: reconciliationId,
          bank_transaction_id: existing?.bank_transaction_id ?? null,
          previous_match_status: existing?.match_status ?? null,
          rejected_by: reviewer,
          note: cleanNote,
        },
      },
      sid
    );
  },

  async runCollectionAnalysis(
    actor: ActorContext,
    schoolId?: string
  ): Promise<WorkflowTriggerResponse> {
    if (USE_MOCKS) return mockAdapter.runCollectionAnalysis(actor);

    const res = await callWorkflowBridge('WF06', {
      school_id: resolveSchoolId(schoolId),
      expiry_window_days: 30,
    });
    return { runId: res.run_id, status: 'running' };
  },

  async getCollectionIntelligence(schoolId?: string): Promise<CollectionIntelligenceData> {
    if (USE_MOCKS) return mockAdapter.getCollectionIntelligence();

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();

    const { data: latestAudit } = await client
      .from('audit_logs')
      .select('after_state, created_at')
      .eq('school_id', sid)
      .eq('action', 'OUTSTANDING_ANALYSIS_COMPLETED')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const parsedAudit = latestAudit?.after_state
      ? mapCollectionIntelligenceFromMetadata(
        latestAudit.created_at ?? new Date().toISOString(),
        latestAudit.after_state as Record<string, unknown>
      )
      : null;

    // Always compute live grade×ageing buckets, student sections, and balances from
    // fee_invoices so sparse WF03 audit summaries never render ₹0 cells or missing sections.
    const students = await fetchAllPages<RawStudent>((from, to) =>
      client
        .from('students')
        .select('*, guardians(*), fee_invoices(*)')
        .eq('school_id', sid)
        .order('id', { ascending: true })
        .range(from, to) as never
    );
    let currentNotDue = 0;
    let days1_30 = 0;
    let days31_60 = 0;
    let days61_90 = 0;
    let days90Plus = 0;

    const gradeBuckets = new Map<
      number,
      { b0_30: number; b31_60: number; b61_90: number; b90Plus: number; total: number }
    >();
    const priorityAccounts: CollectionIntelligenceData['priorityAccounts'] = [];

    for (const st of students) {
      const g = parseGradeNumber(st.grade);
      if (!gradeBuckets.has(g)) {
        gradeBuckets.set(g, { b0_30: 0, b31_60: 0, b61_90: 0, b90Plus: 0, total: 0 });
      }
      const gb = gradeBuckets.get(g)!;
      const summary = toStudentSummaryFromDb(st);

      for (const inv of st.fee_invoices ?? []) {
        const out = Math.max(0, Number(inv.total_amount || 0) - Number(inv.paid_amount || 0));
        if (out <= 0) continue;
        const days = computeOverdueDays(inv.due_date, out);
        if (days === 0) {
          currentNotDue += out;
        } else if (days <= 30) {
          days1_30 += out;
          gb.b0_30 += out;
          gb.total += out;
        } else if (days <= 60) {
          days31_60 += out;
          gb.b31_60 += out;
          gb.total += out;
        } else if (days <= 90) {
          days61_90 += out;
          gb.b61_90 += out;
          gb.total += out;
        } else {
          days90Plus += out;
          gb.b90Plus += out;
          gb.total += out;
        }
      }

      if (summary.outstandingBalance > 0) {
        const days = summary.maxOverdueDays;
        const bucket: '0-30' | '31-60' | '61-90' | '90+' =
          days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
        const score = Math.round((summary.outstandingBalance / 1000) * 0.65 + days * 0.85);
        priorityAccounts.push({
          studentId: summary.id,
          admissionNumber: summary.admissionNumber,
          name: summary.name,
          grade: summary.grade,
          section: summary.section,
          guardianName: summary.guardianName,
          consentStatus: summary.consentStatus,
          isContactValid: summary.isContactValid,
          outstandingAmount: summary.outstandingBalance,
          overdueDays: days,
          priorityScore: score,
          ageingBucket: bucket,
          recommendedAction:
            days > 60
              ? 'Principal Follow-up & WhatsApp Reminder'
              : 'Send WhatsApp Fee Reminder',
          reason: `${days}d overdue · ₹${summary.outstandingBalance.toLocaleString('en-IN')} outstanding`,
          lastReminderSentAt: summary.lastReminderSentAt,
        });
      }
    }

    priorityAccounts.sort((a, b) => b.priorityScore - a.priorityScore);

    const gradeAgeingHeatmap = Array.from(gradeBuckets.entries())
      .sort(([a], [b]) => a - b)
      .map(([grade, v]) => ({
        grade: grade > 0 ? `Grade ${grade}` : 'Unassigned',
        ...v,
      }));

    const liveByStudentId = new Map(priorityAccounts.map((acc) => [acc.studentId, acc]));
    const mergedPriority =
      parsedAudit && parsedAudit.priorityAccounts.length > 0
        ? parsedAudit.priorityAccounts.map((acc) => {
            const live = liveByStudentId.get(acc.studentId);
            if (!live) return acc;
            return {
              ...live,
              priorityScore: acc.priorityScore || live.priorityScore,
              recommendedAction: acc.recommendedAction || live.recommendedAction,
            };
          })
        : priorityAccounts;

    const hasDetailedAuditBuckets =
      parsedAudit?.gradeAgeingHeatmap.some(
        (g) => g.b0_30 + g.b31_60 + g.b61_90 + g.b90Plus > 0
      ) ?? false;

    return {
      lastAnalyzedAt: parsedAudit?.lastAnalyzedAt ?? '',
      ageingBuckets: parsedAudit?.ageingBuckets ?? {
        current_not_due: currentNotDue,
        days_1_30: days1_30,
        days_31_60: days31_60,
        days_61_90: days61_90,
        days_90_plus: days90Plus,
      },
      aiCommentary: parsedAudit?.aiCommentary ?? null,
      priorityAccounts: mergedPriority,
      gradeAgeingHeatmap:
        hasDetailedAuditBuckets && parsedAudit
          ? parsedAudit.gradeAgeingHeatmap
          : gradeAgeingHeatmap,
    };
  },

  mapAnalysisResultPayload(
    executedAt: string,
    resultPayload: Record<string, unknown>
  ): CollectionIntelligenceData {
    return mapCollectionIntelligenceFromMetadata(executedAt, resultPayload);
  },

  async previewReminders(
    studentIds: string[],
    actor: ActorContext,
    schoolId?: string,
    channel: 'WHATSAPP' | 'EMAIL' = 'WHATSAPP'
  ): Promise<WorkflowTriggerResponse & { created?: ReminderItem[] }> {
    if (USE_MOCKS) {
      const res = await mockAdapter.previewReminders(studentIds, actor);
      return { runId: `mock-wf04-preview-${Date.now()}`, status: 'success', created: res.created };
    }

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const { data: studentRows } = await client
      .from('students')
      .select('admission_number')
      .eq('school_id', sid)
      .in('id', studentIds);
    const admissionNumbers = (studentRows ?? []).map((s) => s.admission_number);

    const res = await callWorkflowBridge('WF03', {
      school_id: sid,
      template_key: 'FEE_DUE_REMINDER_V1',
      channel: 'whatsapp_mock',
      cooldown_hours: 72,
      admission_numbers: admissionNumbers,
    });
    return { runId: res.run_id, status: 'running' };
  },

  async getReminders(
    status?: ReminderStatus | ReminderStatusDb,
    schoolId?: string
  ): Promise<ReminderItem[]> {
    if (USE_MOCKS) {
      const uiStatus = status ? mapReminderStatusDbToUi(mapReminderStatusUiToDb(status)[0]) : undefined;
      return mockAdapter.getReminders(uiStatus);
    }

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();

    const dbStatuses = status ? mapReminderStatusUiToDb(status) : null;
    const data = await fetchAllPages<Record<string, unknown>>((from, to) => {
      let query = client
        .from('reminders')
        .select('*, students(*, guardians(*), fee_invoices(*))')
        .eq('school_id', sid);

      if (dbStatuses) {
        query = query.in('status', dbStatuses);
      }

      return query.order('id', { ascending: true }).range(from, to) as never;
    });

    interface RawReminderRow {
      id: string;
      school_id: string;
      student_id: string;
      channel: string;
      status: ReminderStatusDb;
      message_preview: string;
      approved_by: string | null;
      sent_at: string | null;
      provider_message_id: string | null;
      students: RawStudent | null;
    }

    return ((data ?? []) as unknown as RawReminderRow[]).map((r) => {
      const st = r.students;
      const guardian = extractGuardian(st?.guardians);
      const invoices = st?.fee_invoices ?? [];
      const totalDemand = invoices.reduce((s, inv) => s + Number(inv.total_amount || 0), 0);
      const totalPaid = invoices.reduce((s, inv) => s + Number(inv.paid_amount || 0), 0);
      const outstanding = Math.max(0, totalDemand - totalPaid);
      const maxOverdue = invoices.reduce((max, inv) => {
        const out = Math.max(0, Number(inv.total_amount || 0) - Number(inv.paid_amount || 0));
        return Math.max(max, computeOverdueDays(inv.due_date, out));
      }, 0);

      const contact = guardian?.contact ?? '';
      const isContactValid = isValidIndianPhone(contact);
      const blockReason =
        r.status === 'BLOCKED_NO_CONSENT'
          ? 'Blocked: guardian WhatsApp consent is not GRANTED'
          : r.status === 'BLOCKED_INVALID_CONTACT'
            ? 'Blocked: guardian contact number is invalid'
            : null;

      return {
        id: r.id,
        studentId: r.student_id,
        studentName: st?.name ?? 'Unknown Student',
        admissionNumber: st?.admission_number ?? '—',
        grade: st ? parseGradeNumber(st.grade) : 0,
        section: st?.section ?? '',
        guardianName: guardian?.name ?? '—',
        guardianContact: contact || '—',
        consentStatus: mapConsentDbToUi(guardian?.consent_status),
        isContactValid,
        outstandingAmount: outstanding,
        overdueDays: maxOverdue,
        channel: r.channel,
        status: mapReminderStatusDbToUi(r.status),
        statusDb: r.status,
        blockReason,
        messagePreview: r.message_preview,
        createdAt: r.sent_at ?? new Date().toISOString(),
        approvedBy: r.approved_by,
        sentAt: r.sent_at,
        providerMessageId: r.provider_message_id,
        failureReason: null,
      };
    });
  },

  async approveReminder(
    reminderId: string,
    approvedByEmail: string,
    schoolId?: string,
    actor?: ActorContext,
    isEscalation = false
  ): Promise<void> {
    const actorRole = resolveActorRole(actor);
    if (!hasPermission(actorRole, 'reminders.approve', { isEscalation })) {
      throw new Error(
        `Access Denied: Role ${actorRole} is not authorized to approve ${
          isEscalation ? 'escalated' : 'routine'
        } reminders.${actorRole === 'PRINCIPAL' && !isEscalation ? ' Routine reminders are approved by Finance Manager.' : ''}`
      );
    }
    if (USE_MOCKS) {
      await mockAdapter.approveReminder(reminderId, approvedByEmail, actor);
      return;
    }
    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const { error } = await client
      .from('reminders')
      .update({
        status: 'APPROVED',
        approved_by: isEscalation ? `${approvedByEmail} (ESCALATION)` : approvedByEmail,
      })
      .eq('id', reminderId)
      .eq('school_id', sid);

    if (error) {
      throw new Error(`Failed to approve reminder: ${error.message}`);
    }

    await api.recordAuditEvent(
      {
        userId: actor?.userId ?? '',
        userName: actor?.userName ?? approvedByEmail,
        userRole: actorRole,
        action: isEscalation ? 'ESCALATED_REMINDER_APPROVED' : 'REMINDER_APPROVED',
        entityType: 'reminder',
        entityId: reminderId,
        workflowEvent: 'WF04',
        details: {
          reminder_id: reminderId,
          approved_by: approvedByEmail,
          is_escalation: isEscalation,
        },
      },
      sid
    );
  },

  async rejectReminder(
    reminderId: string,
    reason: string,
    actor: ActorContext,
    schoolId?: string,
    isEscalation = false
  ): Promise<void> {
    const actorRole = resolveActorRole(actor);
    if (!hasPermission(actorRole, 'reminders.approve', { isEscalation })) {
      throw new Error(
        `Access Denied: Role ${actorRole} is not authorized to reject reminders.`
      );
    }
    const cleanReason = reason.trim() || 'Rejected during approval review';
    if (USE_MOCKS) {
      await mockAdapter.rejectReminder(reminderId, actor, cleanReason);
      return;
    }

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const reviewer = actor.userEmail || actor.userName || actor.userId || 'Reviewer';
    const rejectedMarker = `REJECTED:${reviewer}:${cleanReason}`;

    let { error } = await client
      .from('reminders')
      .update({
        status: 'REJECTED',
        approved_by: rejectedMarker,
      })
      .eq('id', reminderId)
      .eq('school_id', sid);

    // Fallback if database enforces CHECK/ENUM constraint excluding 'REJECTED'
    if (
      error &&
      (error.code === '23514' ||
        error.code === '22P02' ||
        /check|enum|constraint/i.test(error.message))
    ) {
      const fallback = await client
        .from('reminders')
        .update({
          status: 'BLOCKED_NO_CONSENT',
          approved_by: rejectedMarker,
        })
        .eq('id', reminderId)
        .eq('school_id', sid);
      error = fallback.error;
    }

    if (error) {
      throw new Error(`Failed to reject reminder: ${error.message}`);
    }

    await api.recordAuditEvent(
      {
        userId: actor.userId,
        userName: actor.userName,
        userRole: actor.userRole,
        action: 'REMINDER_REJECTED',
        entityType: 'reminder',
        entityId: reminderId,
        workflowEvent: 'WF04',
        details: {
          reminder_id: reminderId,
          rejected_by: reviewer,
          reason: cleanReason,
        },
      },
      sid
    );
  },

  async dispatchApprovedReminders(
    actor: ActorContext,
    schoolId?: string,
    senderEmail = 'dhruvikautomation@gmail.com',
    isEscalation = false
  ): Promise<WorkflowTriggerResponse> {
    const actorRole = resolveActorRole(actor);
    if (!hasPermission(actorRole, 'reminders.dispatch', { isEscalation })) {
      throw new Error(
        `Access Denied: Role ${actorRole} is not authorized to dispatch ${
          isEscalation ? 'escalated' : 'routine'
        } reminders.`
      );
    }
    if (USE_MOCKS) {
      const all = await mockAdapter.getReminders('pending_approval');
      return mockAdapter.approveSendReminders(
        all.map((r) => r.id),
        actor
      );
    }

    const res = await triggerWorkflow(
      resolveSchoolId(schoolId),
      'WF04_COLLECTION_REMINDER',
      { mode: 'dispatch', sender_email: senderEmail, is_escalation: isEscalation },
      { userId: actor.userId, role: actorRole }
    );
    return { runId: res.id, status: 'running' };
  },

  async approveSendReminders(
    reminderIds: string[],
    actor: ActorContext,
    schoolId?: string,
    isEscalation = false
  ): Promise<WorkflowTriggerResponse> {
    if (USE_MOCKS) return mockAdapter.approveSendReminders(reminderIds, actor);

    const approver = actor.userEmail || actor.userName;
    for (const id of reminderIds) {
      await api.approveReminder(id, approver, schoolId, actor, isEscalation);
    }
    return api.dispatchApprovedReminders(
      actor,
      schoolId,
      'dhruvikautomation@gmail.com',
      isEscalation
    );
  },

  async generateDailyReport(
    _date: string,
    actor: ActorContext,
    schoolId?: string
  ): Promise<WorkflowTriggerResponse> {
    if (USE_MOCKS) return mockAdapter.generateDailyReport(_date, actor);

    const res = await callWorkflowBridge('WF06', {
      school_id: resolveSchoolId(schoolId),
      expiry_window_days: 30,
    });
    return { runId: res.run_id, status: 'running' };
  },

  async getHistoricalDailyReports(schoolId?: string): Promise<HistoricalDailyReport[]> {
    if (USE_MOCKS) return [];
    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('audit_logs')
      .select('*')
      .eq('school_id', sid)
      .eq('action', 'DAILY_COLLECTION_REPORT_GENERATED')
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to load historical daily reports: ${error.message}`);
    }

    return (data ?? []).map((row) => {
      const meta = (row.after_state ?? row.metadata ?? {}) as Record<string, unknown>;
      const kpis =
        meta.kpis && typeof meta.kpis === 'object'
          ? (meta.kpis as Record<string, unknown>)
          : meta;
      return {
        id: row.id,
        timestamp: row.created_at ?? row.timestamp ?? new Date().toISOString(),
        userId: row.actor_user_id ?? row.user_id ?? 'System',
        executiveBrief: String(
          meta.executive_brief ?? meta.summary ?? 'Daily collection report generated.'
        ),
        kpis,
        metadata: meta,
      };
    });
  },

  async getReportData(
    type: 'daily' | 'ageing',
    date: string,
    schoolId?: string
  ): Promise<ReportData> {
    if (USE_MOCKS) return mockAdapter.getReportData(type, date);

    const sid = resolveSchoolId(schoolId);
    const [dashboard, history] = await Promise.all([
      api.getDashboardSummary(sid),
      api.getHistoricalDailyReports(sid),
    ]);

    const latest = history[0];
    if (type === 'daily') {
      return {
        reportType: 'daily',
        generatedAt: latest?.timestamp ?? dashboard.lastUpdated,
        selectedDate: date,
        summary: {
          totalAmount: dashboard.kpis.totalCollected,
          recordCount: dashboard.collectionByGrade.length,
          collectionRate: dashboard.kpis.collectionRate,
        },
        chartData: dashboard.collectionByGrade.map((g) => ({
          label: g.grade,
          primary: g.collected,
          secondary: g.outstanding,
        })),
        rows: dashboard.collectionByGrade.map((g, idx) => ({
          id: `grade-${idx}`,
          col1: g.grade,
          col2: `Demand: ₹${g.demand.toLocaleString('en-IN')}`,
          col3: `Collected: ₹${g.collected.toLocaleString('en-IN')}`,
          amount: g.outstanding,
          status:
            g.demand > 0 && g.collected / g.demand >= 0.8
              ? 'On Track'
              : 'Follow-up Needed',
        })),
        executiveBrief: latest?.executiveBrief ?? null,
        kpis: latest?.kpis ?? null,
      };
    }

    return {
      reportType: 'ageing',
      generatedAt: latest?.timestamp ?? dashboard.lastUpdated,
      selectedDate: date,
      summary: {
        totalAmount: dashboard.kpis.totalOutstanding,
        recordCount: dashboard.ageingBuckets.reduce((s, b) => s + b.studentCount, 0),
        collectionRate: dashboard.kpis.collectionRate,
      },
      chartData: dashboard.ageingBuckets.map((b) => ({
        label: b.label,
        primary: b.amount,
      })),
      rows: dashboard.ageingBuckets.map((b) => ({
        id: b.bucket,
        col1: b.label,
        col2: `${b.studentCount} Student(s)`,
        col3: 'Overdue Bucket',
        amount: b.amount,
        status: b.bucket === '90+' ? 'Critical' : b.bucket === '61-90' ? 'High' : 'Monitor',
      })),
      executiveBrief: latest?.executiveBrief ?? null,
      kpis: latest?.kpis ?? null,
    };
  },

  async getExceptions(schoolId?: string): Promise<ExceptionsSummary> {
    if (USE_MOCKS) return mockAdapter.getExceptions();

    const sid = resolveSchoolId(schoolId);
    const [reconRes, reminders] = await Promise.all([
      api.getReconciliationTransactions(undefined, sid),
      api.getReminders(undefined, sid),
    ]);

    return {
      unmatchedTransactions: reconRes.items.filter((i) => i.matchStatus === 'unmatched'),
      duplicateTransactions: reconRes.items.filter((i) => i.matchStatus === 'duplicate'),
      failedReminders: reminders.filter((r) => r.status === 'failed'),
      blockedReminders: reminders.filter((r) => r.status === 'blocked'),
    };
  },

  async getWorkflowRuns(schoolId?: string): Promise<WorkflowRun[]> {
    if (USE_MOCKS) return mockAdapter.getWorkflowRuns();

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('workflow_runs')
      .select('*')
      .eq('school_id', sid)
      .order('executed_at', { ascending: false })
      .limit(100);

    if (error) throw new Error(`Failed to load workflow runs: ${error.message}`);
    return ((data ?? []) as WorkflowRunRow[]).map(mapWorkflowRunRow);
  },

  async getWorkflowRunById(id: string): Promise<WorkflowRun> {
    if (USE_MOCKS) return mockAdapter.getWorkflowRunById(id);

    const client = getSupabaseClient();
    const { data, error } = await client
      .from('workflow_runs')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw new Error(`Failed to fetch workflow run: ${error.message}`);
    return mapWorkflowRunRow(data as WorkflowRunRow);
  },

  async retryWorkflowRun(
    run: WorkflowRun,
    actor: ActorContext,
    schoolId?: string,
    retryReason = 'Technical investigation completed; retrying failed execution'
  ): Promise<WorkflowTriggerResponse> {
    const wfName = (run.rawWorkflowName ?? 'WF01_FEE_IMPORT') as WorkflowName;
    const actorRole = resolveActorRole(actor);
    if (!hasPermission(actorRole, 'workflows.retry', { workflowName: wfName, isSystemRetry: true })) {
      throw new Error(
        `Access Denied: Only System Admin may retry failed workflows (role ${actorRole} cannot perform technical workflow retries).`
      );
    }
    if (run.status !== 'failed') {
      throw new Error(
        `Policy Blocked: Only FAILED workflow runs can be retried cleanly (status is ${run.status}).`
      );
    }
    if (USE_MOCKS) return mockAdapter.retryWorkflowRun(run.id, actor);

    const sid = resolveSchoolId(schoolId ?? run.schoolId);
    const res = await callWorkflowBridge(run.workflowCode, {
      school_id: sid,
      ...(run.payload ?? {}),
      _system_retry: true,
      _retry_of_run_id: run.id,
      _retry_reason: retryReason,
    });

    await api.recordAuditEvent(
      {
        userId: actor.userId,
        userName: actor.userName,
        userRole: actorRole,
        action: 'WORKFLOW_RETRY_TRIGGERED',
        entityType: 'workflow_run',
        entityId: run.id,
        workflowEvent: wfName,
        details: {
          retry_of_run_id: run.id,
          new_run_id: res.run_id,
          workflow_name: wfName,
          retry_reason: retryReason,
        },
      },
      sid
    );

    return { runId: res.run_id, status: 'running' };
  },

  async runExceptionScan(
    actor: ActorContext,
    schoolId?: string
  ): Promise<WorkflowTriggerResponse> {
    if (USE_MOCKS) {
      return { runId: `mock-wf07-${Date.now()}`, status: 'success' };
    }
    const res = await callWorkflowBridge('WF07', {
      school_id: resolveSchoolId(schoolId),
      stale_minutes: 15,
    });
    return { runId: res.run_id, status: 'running' };
  },

  async getAuditLogs(
    params?: {
      schoolId?: string;
      search?: string;
      role?: string;
      workflowEvent?: string;
      action?: string;
      viewerRole?: UserRole;
    }
  ): Promise<AuditLogEntry[]> {
    const viewerRole = params?.viewerRole ? normalizeUserRole(params.viewerRole) : null;
    if (viewerRole && !hasPermission(viewerRole, 'audit.read')) {
      throw new Error(
        `Access Denied: Role ${viewerRole} does not have permission to view audit logs.`
      );
    }
    if (USE_MOCKS) return mockAdapter.getAuditLogs(params);

    const sid = resolveSchoolId(params?.schoolId);
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('audit_logs')
      .select('*')
      .eq('school_id', sid)
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) throw new Error(`Failed to fetch audit logs: ${error.message}`);

    let items: AuditLogEntry[] = (data ?? []).map((row) => {
      const meta = (row.after_state ?? row.metadata ?? {}) as Record<string, unknown>;
      const wfEvent =
        typeof meta.workflow_name === 'string'
          ? meta.workflow_name
          : typeof meta.workflow === 'string'
            ? meta.workflow
            : typeof meta.workflow_event === 'string'
              ? meta.workflow_event
              : row.action.includes('WF')
                ? row.action
                : null;

      return {
        id: row.id,
        userId: row.actor_user_id ?? row.user_id ?? 'System',
        userName:
          (typeof meta.user_name === 'string' && meta.user_name) ||
          (typeof meta.approved_by === 'string' && meta.approved_by) ||
          row.actor_user_id ||
          row.user_id ||
          'System / n8n',
        userRole:
          (typeof meta.user_role === 'string' && meta.user_role) ||
          (row.actor_type === 'user' ? 'Authenticated User' : 'Automation'),
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id ?? '—',
        workflowEvent: wfEvent,
        timestamp: row.created_at ?? row.timestamp ?? new Date().toISOString(),
        details: meta,
      };
    });

    // Least-privilege scoping for Audit Trail consumers:
    // FINANCE_MANAGER -> audit.financial.read (financial events only)
    // SYSTEM_ADMIN -> audit.read without audit.financial.read (technical execution/retry/exception logs only)
    if (viewerRole === 'FINANCE_MANAGER') {
      items = items.filter((i) => {
        const entity = i.entityType.toLowerCase();
        const act = i.action.toUpperCase();
        const wf = (i.workflowEvent ?? '').toUpperCase();
        return (
          ['payment', 'reconciliation', 'bank_transaction', 'fee_invoice', 'reminder', 'financial_approval_request', 'report'].includes(entity) ||
          /PAYMENT|RECON|FEE|BANK|REMINDER|REPORT|APPROVAL|WAIVER|REFUND/.test(act) ||
          /WF01|WF02|WF04|WF05|WF06/.test(wf)
        );
      });
    } else if (viewerRole === 'SYSTEM_ADMIN') {
      items = items.filter((i) => {
        const entity = i.entityType.toLowerCase();
        const act = i.action.toUpperCase();
        const wf = (i.workflowEvent ?? '').toUpperCase();
        return (
          ['workflow_run', 'system', 'credential', 'webhook'].includes(entity) ||
          /WORKFLOW|RETRY|ERROR|FAILED|WF07|SYSTEM|CREDENTIAL|HEALTH/.test(act) ||
          wf.includes('WF07')
        );
      });
    }

    const q = params?.search?.trim().toLowerCase();
    if (q) {
      items = items.filter(
        (i) =>
          i.action.toLowerCase().includes(q) ||
          i.userName.toLowerCase().includes(q) ||
          i.entityType.toLowerCase().includes(q) ||
          i.entityId.toLowerCase().includes(q)
      );
    }
    if (params?.role && params.role !== 'all') {
      const targetRole = params.role.toUpperCase().replace(/[\s-]+/g, '_');
      items = items.filter(
        (i) => i.userRole.toUpperCase().replace(/[\s-]+/g, '_') === targetRole
      );
    }
    if (params?.workflowEvent && params.workflowEvent !== 'all') {
      items = items.filter(
        (i) =>
          i.workflowEvent?.includes(params.workflowEvent!) ||
          i.action.includes(params.workflowEvent!)
      );
    }
    if (params?.action) {
      items = items.filter((i) => i.action === params.action);
    }

    return items;
  },

  async recordAuditEvent(
    entry: Omit<AuditLogEntry, 'id' | 'timestamp'>,
    schoolId?: string
  ): Promise<void> {
    if (USE_MOCKS) {
      appendMockAuditLog(entry);
      return;
    }

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        entry.userId
      );

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: isUuid ? entry.userId : null,
      actor_type: isUuid ? 'user' : 'system',
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: toNullableUuid(entry.entityId) ?? sid,
      after_state: {
        ...entry.details,
        user_name: entry.userName,
        user_role: entry.userRole,
        workflow_event: entry.workflowEvent,
      },
    });
  },

  async getFinancialApprovalRequests(
    actor: ActorContext,
    schoolId?: string
  ): Promise<FinancialApprovalRequestRow[]> {
    const actorRole = resolveActorRole(actor);
    if (!hasPermission(actorRole, 'payments.reconcile') && !hasPermission(actorRole, 'reports.financial.read')) {
      throw new Error(`Access Denied: Role ${actorRole} cannot view financial approval requests.`);
    }
    if (USE_MOCKS) return [];

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('financial_approval_requests')
      .select('*')
      .eq('school_id', sid)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      // If SQL migration hasn't created financial_approval_requests yet on older env, fail softly when reading
      if (/relation.*does not exist/i.test(error.message)) {
        return [];
      }
      throw new Error(`Failed to fetch approval requests: ${error.message}`);
    }
    return (data ?? []) as FinancialApprovalRequestRow[];
  },

  async requestFinancialApproval(
    input: {
      requestType: ApprovalRequestType;
      studentId?: string | null;
      transactionId?: string | null;
      amount: number;
      reason: string;
      metadata?: Record<string, unknown>;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<FinancialApprovalRequestRow> {
    const actorRole = resolveActorRole(actor);
    if (
      !hasPermission(actorRole, 'payments.post') &&
      !hasPermission(actorRole, 'payments.adjust') &&
      !hasPermission(actorRole, 'reminders.approve', { isEscalation: true })
    ) {
      throw new Error(
        `Access Denied: Role ${actorRole} cannot submit financial dual-approval requests.`
      );
    }
    if (!input.reason.trim()) {
      throw new Error('Validation Error: Reason is required for dual-approval requests.');
    }

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('financial_approval_requests')
      .insert({
        school_id: sid,
        request_type: input.requestType,
        student_id: toNullableUuid(input.studentId),
        transaction_id: toNullableUuid(input.transactionId),
        amount: Number(input.amount ?? 0),
        reason: input.reason.trim(),
        status: 'PENDING',
        requested_by: toNullableUuid(actor.userId),
        requested_by_role: actorRole,
        metadata: input.metadata ?? {},
      })
      .select('*')
      .single();

    if (error) {
      throw new Error(`Failed to submit approval request: ${error.message}`);
    }

    await api.recordAuditEvent(
      {
        userId: actor.userId,
        userName: actor.userName,
        userRole: actorRole,
        action: 'DUAL_APPROVAL_REQUESTED',
        entityType: 'financial_approval_request',
        entityId: data.id,
        workflowEvent: input.requestType === 'ESCALATED_REMINDER' ? 'WF04' : 'WF05',
        details: {
          request_type: input.requestType,
          amount: input.amount,
          reason: input.reason.trim(),
          student_id: input.studentId ?? null,
          transaction_id: input.transactionId ?? null,
        },
      },
      sid
    );

    return data as FinancialApprovalRequestRow;
  },

  async decideFinancialApproval(
    requestId: string,
    decision: Extract<ApprovalRequestStatus, 'APPROVED' | 'REJECTED'>,
    decisionNote: string,
    actor: ActorContext,
    schoolId?: string
  ): Promise<FinancialApprovalRequestRow> {
    const actorRole = resolveActorRole(actor);
    if (!hasPermission(actorRole, 'payments.adjust') && !hasPermission(actorRole, 'payments.refund')) {
      throw new Error(
        `Access Denied: Only Principal / Management Head may approve or reject dual-approval financial requests.`
      );
    }

    const sid = resolveSchoolId(schoolId);
    const client = getSupabaseClient();
    const { data: existing, error: fetchError } = await client
      .from('financial_approval_requests')
      .select('*')
      .eq('id', requestId)
      .eq('school_id', sid)
      .single();

    if (fetchError || !existing) {
      throw new Error(`Approval request not found: ${fetchError?.message ?? requestId}`);
    }

    const approverUuid = toNullableUuid(actor.userId);
    if (existing.requested_by && approverUuid && existing.requested_by === approverUuid) {
      throw new Error(
        'Dual-Approval Policy Violation: Requester cannot approve or decide their own request.'
      );
    }

    const { data, error } = await client
      .from('financial_approval_requests')
      .update({
        status: decision,
        approved_by: approverUuid,
        approved_by_role: actorRole,
        decision_note: decisionNote.trim() || `${decision} by Principal`,
        decided_at: new Date().toISOString(),
      })
      .eq('id', requestId)
      .eq('school_id', sid)
      .select('*')
      .single();

    if (error) {
      throw new Error(`Failed to record approval decision: ${error.message}`);
    }

    await api.recordAuditEvent(
      {
        userId: actor.userId,
        userName: actor.userName,
        userRole: actorRole,
        action: decision === 'APPROVED' ? 'DUAL_APPROVAL_APPROVED' : 'DUAL_APPROVAL_REJECTED',
        entityType: 'financial_approval_request',
        entityId: requestId,
        workflowEvent: existing.request_type === 'ESCALATED_REMINDER' ? 'WF04' : 'WF05',
        details: {
          request_type: existing.request_type,
          amount: existing.amount,
          decision,
          decision_note: decisionNote.trim(),
        },
      },
      sid
    );

    return data as FinancialApprovalRequestRow;
  },

  async upsertStudentAndGuardian(
    input: {
      studentId?: string;
      guardianId?: string;
      name: string;
      admissionNumber: string;
      className: string;
      section: string;
      guardianName: string;
      guardianPhone: string;
      guardianEmail: string;
      relationship?: string;
      consentStatus: ConsentStatus;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ studentId: string }> {
    const actorRole = resolveActorRole(actor);
    const isEdit = Boolean(input.studentId);
    const requiredPerm = isEdit ? 'students.update' : 'students.create';
    if (!hasPermission(actorRole, requiredPerm) || !hasPermission(actorRole, 'consent.manage')) {
      throw new Error(
        `Access Denied: Only School Admin may ${isEdit ? 'update' : 'create'} student, guardian, or consent records.`
      );
    }

    if (!input.name.trim() || !input.admissionNumber.trim() || !input.className.trim()) {
      throw new Error('Student name, admission number, and class are required.');
    }

    const sid = resolveSchoolId(schoolId);
    if (USE_MOCKS) {
      return { studentId: input.studentId ?? `mock-stu-${Date.now()}` };
    }

    const client = getSupabaseClient();
    const cleanPhone = input.guardianPhone.trim();
    const cleanEmail = input.guardianEmail.trim() || null;
    const whatsappConsent = input.consentStatus === 'granted';
    const consentDb: ConsentStatusDb =
      input.consentStatus === 'revoked'
        ? 'REVOKED'
        : input.consentStatus === 'pending'
          ? 'PENDING'
          : 'GRANTED';
    const consentUpdatedAt = new Date().toISOString();

    let finalStudentId = toNullableUuid(input.studentId);
    if (finalStudentId) {
      const { error: stuErr } = await client
        .from('students')
        .update({
          full_name: input.name.trim(),
          admission_number: input.admissionNumber.trim().toUpperCase(),
          grade: input.className.trim(),
          section: input.section.trim() || 'A',
        } as never)
        .eq('id', finalStudentId)
        .eq('school_id', sid);
      if (stuErr) throw new Error(`Failed to update student: ${stuErr.message}`);
    } else {
      const { data: createdStu, error: stuErr } = await client
        .from('students')
        .insert({
          school_id: sid,
          full_name: input.name.trim(),
          admission_number: input.admissionNumber.trim().toUpperCase(),
          grade: input.className.trim(),
          section: input.section.trim() || 'A',
        } as never)
        .select('id')
        .single();
      if (stuErr || !createdStu) {
        throw new Error(`Failed to create student: ${stuErr?.message ?? 'Unknown error'}`);
      }
      finalStudentId = createdStu.id;
    }

    const ensuredStudentId = finalStudentId ?? '';

    const validGuardianId = toNullableUuid(input.guardianId);
    if (validGuardianId) {
      const { error: gErr } = await client
        .from('guardians')
        .update({
          full_name: input.guardianName.trim() || 'Guardian',
          relation: input.relationship?.trim() || 'parent',
          phone_e164: cleanPhone || null,
          email: cleanEmail,
          whatsapp_consent: whatsappConsent,
          consent_updated_at: consentUpdatedAt,
        } as never)
        .eq('id', validGuardianId)
        .eq('student_id', ensuredStudentId);
      if (gErr) throw new Error(`Failed to update guardian & consent: ${gErr.message}`);
    } else if (input.guardianName.trim() || cleanPhone) {
      const { error: gErr } = await client.from('guardians').insert({
        school_id: sid,
        student_id: ensuredStudentId,
        full_name: input.guardianName.trim() || 'Guardian',
        relation: input.relationship?.trim() || 'parent',
        phone_e164: cleanPhone || null,
        email: cleanEmail,
        whatsapp_consent: whatsappConsent,
        consent_updated_at: consentUpdatedAt,
      } as never);
      if (gErr) throw new Error(`Failed to create guardian & consent: ${gErr.message}`);
    }

    await api.recordAuditEvent(
      {
        userId: actor.userId,
        userName: actor.userName,
        userRole: actorRole,
        action: isEdit ? 'STUDENT_AND_CONSENT_UPDATED' : 'STUDENT_ADMISSION_CREATED',
        entityType: 'student',
        entityId: ensuredStudentId,
        workflowEvent: 'ADMIN_RECORD_UPDATE',
        details: {
          admission_number: input.admissionNumber.trim().toUpperCase(),
          student_name: input.name.trim(),
          class_section: `${input.className.trim()}-${input.section.trim() || 'A'}`,
          consent_status: consentDb,
          phone_valid: isValidIndianPhone(cleanPhone),
        },
      },
      sid
    );

    return { studentId: ensuredStudentId };
  },
};
