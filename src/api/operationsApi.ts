import type { ActorContext } from '@/api/endpoints';
import { appendMockAuditLog, mockAdapter } from '@/api/mockAdapter';
import type {
  AuditLogEntry,
  BankAccountSummary,
  BudgetCommitmentItem,
  BudgetSummaryItem,
  CampusItem,
  ConsentStatus,
  DepartmentItem,
  ExpenseRequestItem,
  FeeInvoiceLedgerRow,
  FeeStatus,
  GoodsReceiptItem,
  InventoryStockItem,
  MaintenanceRequestItem,
  PurchaseOrderItem,
  PurchaseRequestItem,
  ReconciliationItem,
  StockTransactionItem,
  SystemAlertItem,
  ThreeWayMatchStatus,
  VehicleDocItem,
  VehicleItem,
  VendorInvoiceItem,
  VendorItem,
  VendorQuotationItem,
  Wf03DispatchResult,
  WorkflowRun,
} from '@/api/types';
import { callWorkflowBridge, type Wf05EventType } from '@/api/workflowBridgeClient';
import { hasPermission, normalizeUserRole } from '@/lib/rbac';
import { parseWf08Category } from '@/lib/reconciliationCategory';
import {
  addMoney,
  fromPaise,
  subtractMoney,
  toPaise,
} from '@/lib/formatters';
import {
  DEFAULT_SCHOOL_ID,
  fetchAllPages,
  getSupabaseClient,
  toNullableUuid,
  uploadImportFileToStorage,
  USE_MOCKS,
  type WorkflowCode,
  type WorkflowRunRow,
} from '@/lib/supabase';
import { mapWorkflowRunRow } from '@/lib/workflowMappers';
import {
  INITIAL_BANK_ACCOUNTS,
  INITIAL_BUDGETS,
  INITIAL_BUDGET_COMMITMENTS,
  INITIAL_GOODS_RECEIPTS,
  INITIAL_INVENTORY,
  INITIAL_MAINTENANCE_REQUESTS,
  INITIAL_PURCHASE_ORDERS,
  INITIAL_PURCHASE_REQUESTS,
  INITIAL_SYSTEM_ALERTS,
  INITIAL_VEHICLES,
  INITIAL_VENDORS,
  INITIAL_VENDOR_INVOICES,
  INITIAL_WF06_DIGEST_BULLETS,
} from '@/mocks/operationsSeed';

export interface ReminderLedgerRow {
  id: string;
  studentId: string;
  admissionNumber: string;
  studentName: string;
  invoiceNumber: string | null;
  channel: string;
  templateKey: string;
  status: string;
  providerRef: string | null;
  messagePreview: string;
  sentAt: string | null;
  createdAt: string;
}

export interface MaintenanceScheduleItem {
  id: string;
  vehicleId: string;
  registrationNumber: string;
  serviceType: string;
  dueDate: string;
  dueOdometer: number | null;
  assignedVendor: string | null;
  estimatedCost: number;
  status: string;
}

export interface FuelLogItem {
  id: string;
  vehicleId: string;
  registrationNumber: string;
  fillDate: string;
  litres: number;
  cost: number;
  odometerKm: number;
}

const mockOpsState = {
  alerts: structuredClone(INITIAL_SYSTEM_ALERTS),
  bankAccounts: structuredClone(INITIAL_BANK_ACCOUNTS),
  vendors: structuredClone(INITIAL_VENDORS),
  budgets: structuredClone(INITIAL_BUDGETS),
  commitments: structuredClone(INITIAL_BUDGET_COMMITMENTS),
  purchaseRequests: structuredClone(INITIAL_PURCHASE_REQUESTS),
  purchaseOrders: structuredClone(INITIAL_PURCHASE_ORDERS),
  goodsReceipts: structuredClone(INITIAL_GOODS_RECEIPTS),
  vendorInvoices: structuredClone(INITIAL_VENDOR_INVOICES),
  inventory: structuredClone(INITIAL_INVENTORY),
  vehicles: structuredClone(INITIAL_VEHICLES),
  maintenanceRequests: structuredClone(INITIAL_MAINTENANCE_REQUESTS),
  digestBullets: [...INITIAL_WF06_DIGEST_BULLETS],
  lastWf06At: '2026-12-10T06:00:00.000Z',
  mockBridgeRuns: new Map<string, WorkflowRun>(),
  departments: [
    { id: 'dept-acad', schoolId: DEFAULT_SCHOOL_ID, code: 'ACAD-LAB', name: 'Academics & Labs' },
    { id: 'dept-trans', schoolId: DEFAULT_SCHOOL_ID, code: 'TRANS-OPS', name: 'Transport & Fleet' },
    { id: 'dept-admin', schoolId: DEFAULT_SCHOOL_ID, code: 'ADMIN-FAC', name: 'Campus Admin & Facilities' },
  ] as DepartmentItem[],
  expenseRequests: [] as ExpenseRequestItem[],
  vendorQuotations: [] as VendorQuotationItem[],
  stockTransactions: [] as StockTransactionItem[],
};

async function resolvePublicUserId(
  client: ReturnType<typeof getSupabaseClient>,
  schoolId: string,
  actor: ActorContext
): Promise<string> {
  const actorUuid = toNullableUuid(actor.userId);
  if (actorUuid) {
    const { data: exact } = await client
      .from('users')
      .select('id')
      .eq('id', actorUuid)
      .maybeSingle();
    if (exact?.id) return exact.id;
  }
  if (actor.userEmail) {
    const { data: byEmail } = await client
      .from('users')
      .select('id')
      .eq('school_id', schoolId)
      .eq('email', actor.userEmail)
      .maybeSingle();
    if (byEmail?.id) return byEmail.id;
  }
  const { data: fallbackUser } = await client
    .from('users')
    .select('id')
    .eq('school_id', schoolId)
    .limit(1)
    .maybeSingle();
  if (fallbackUser?.id) return fallbackUser.id;
  throw new Error('No active user record found in public.users for audit/owner tracking.');
}

async function resolveCurrentAcademicYearId(
  client: ReturnType<typeof getSupabaseClient>,
  schoolId: string
): Promise<string> {
  const { data: currentAy } = await client
    .from('academic_years')
    .select('id')
    .eq('school_id', schoolId)
    .eq('is_current', true)
    .limit(1)
    .maybeSingle();
  if (currentAy?.id) return currentAy.id;

  const { data: anyAy } = await client
    .from('academic_years')
    .select('id')
    .eq('school_id', schoolId)
    .limit(1)
    .maybeSingle();
  if (anyAy?.id) return anyAy.id;
  throw new Error('No academic year configured in Supabase `academic_years` for this school.');
}

async function resolveDefaultLocationId(
  client: ReturnType<typeof getSupabaseClient>,
  schoolId: string
): Promise<string> {
  const { data: loc } = await client
    .from('storage_locations')
    .select('id')
    .eq('school_id', schoolId)
    .limit(1)
    .maybeSingle();
  if (loc?.id) return loc.id;

  const { data: created, error } = await client
    .from('storage_locations')
    .insert({ school_id: schoolId, code: 'MAIN-STORE', name: 'Main Campus Store' })
    .select('id')
    .single();
  if (error || !created?.id) {
    throw new Error(`No storage location available: ${error?.message ?? 'unknown error'}`);
  }
  return created.id;
}

function resolveSchool(schoolId?: string): string {
  return schoolId?.trim() || DEFAULT_SCHOOL_ID;
}

function computeAgeingBucket(overdueDays: number): FeeInvoiceLedgerRow['ageingBucket'] {
  if (overdueDays <= 0) return 'current';
  if (overdueDays <= 30) return '1-30';
  if (overdueDays <= 60) return '31-60';
  if (overdueDays <= 90) return '61-90';
  return '90+';
}

function computeOverdueDays(dueDate: string, balance: number): number {
  if (balance <= 0) return 0;
  const due = new Date(dueDate);
  if (Number.isNaN(due.getTime())) return 0;
  const diff = Date.now() - due.getTime();
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
}

function mapConsent(consentStatus?: string | null, whatsappConsent?: boolean | null): ConsentStatus {
  if (whatsappConsent === true) return 'granted';
  if (whatsappConsent === false) return 'revoked';
  const upper = (consentStatus ?? 'PENDING').toUpperCase();
  if (upper === 'GRANTED') return 'granted';
  if (upper === 'REVOKED') return 'revoked';
  return 'pending';
}

function normalizeThreeWayStatus(raw?: string | null): ThreeWayMatchStatus {
  const s = (raw ?? 'not_applicable').toLowerCase().trim();
  if (s === 'matched') return 'matched';
  if (s === 'mismatch') return 'mismatch';
  if (s === 'price_variance') return 'price_variance';
  if (s === 'quantity_variance') return 'quantity_variance';
  if (s === 'missing_grn') return 'missing_grn';
  return 'not_applicable';
}

function normalizeExtractionSourceLabel(rawSource?: string | null, hasFileUrl?: boolean): string | null {
  const s = (rawSource ?? '').trim().toLowerCase();
  if (s === 'pdf' || s === 'pdf_upload' || s === 'pdf upload' || s === 'storage_pdf') {
    return 'PDF Upload';
  }
  if (s === 'ocr' || s === 'ocr_text' || s === 'raw_ocr') {
    return 'OCR Text';
  }
  if (s === 'manual' || s === 'structured') {
    return 'Manual Entry';
  }
  if (rawSource && rawSource.trim()) {
    return rawSource.trim();
  }
  return hasFileUrl ? 'PDF Upload' : null;
}

function parseExtractionMetadata(raw: unknown): {
  extractionSource: string | null;
  extractionConfidenceScore: number | null;
  extractionFileUrl: string | null;
  extractionFileName: string | null;
} {
  let obj: Record<string, unknown> | null = null;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      } else {
        return {
          extractionSource: normalizeExtractionSourceLabel(raw),
          extractionConfidenceScore: null,
          extractionFileUrl: null,
          extractionFileName: null,
        };
      }
    } catch {
      return {
        extractionSource: normalizeExtractionSourceLabel(raw),
        extractionConfidenceScore: null,
        extractionFileUrl: null,
        extractionFileName: null,
      };
    }
  }

  if (!obj) {
    return {
      extractionSource: null,
      extractionConfidenceScore: null,
      extractionFileUrl: null,
      extractionFileName: null,
    };
  }

  const fileUrl =
    typeof obj.file_url === 'string' && obj.file_url.trim()
      ? obj.file_url.trim()
      : typeof obj.pdf_url === 'string' && obj.pdf_url.trim()
        ? obj.pdf_url.trim()
        : null;
  const fileName =
    typeof obj.file_name === 'string' && obj.file_name.trim() ? obj.file_name.trim() : null;
  const rawSource =
    typeof obj.source === 'string'
      ? obj.source
      : typeof obj.extraction_source === 'string'
        ? obj.extraction_source
        : typeof obj.ingest_mode === 'string'
          ? obj.ingest_mode
          : typeof obj.mode === 'string'
            ? obj.mode
            : null;
  const rawScore = obj.confidence ?? obj.score ?? obj.overall ?? obj.confidence_score;
  let score: number | null = null;
  if (typeof rawScore === 'number' && Number.isFinite(rawScore)) {
    score = rawScore <= 1 && rawScore > 0 ? Math.round(rawScore * 100) : Math.round(rawScore);
  }

  return {
    extractionSource: normalizeExtractionSourceLabel(rawSource, Boolean(fileUrl)),
    extractionConfidenceScore: score,
    extractionFileUrl: fileUrl,
    extractionFileName: fileName,
  };
}

function parseFindings(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => (typeof item === 'string' ? item : JSON.stringify(item)));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => (typeof item === 'string' ? item : JSON.stringify(item)));
      }
    } catch {
      return [raw];
    }
  }
  return [];
}

function daysUntilDate(dateStr: string): number {
  const target = new Date(dateStr);
  if (Number.isNaN(target.getTime())) return 999;
  return Math.ceil((target.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
}

function formatAlertDetails(details: unknown, fallback?: string | null): string {
  if (fallback && fallback.trim()) return fallback;
  if (typeof details === 'string') return details;
  if (details && typeof details === 'object') {
    const obj = details as Record<string, unknown>;
    if (typeof obj.message === 'string') return obj.message;
    if (typeof obj.description === 'string') return obj.description;
    if (typeof obj.summary === 'string') return obj.summary;
    const entries = Object.entries(obj)
      .slice(0, 4)
      .map(([k, v]) => `${k}: ${String(v)}`);
    if (entries.length > 0) return entries.join(' · ');
  }
  return 'Operational attention required.';
}

const originalGetMockRun = mockAdapter.getWorkflowRunById.bind(mockAdapter);
mockAdapter.getWorkflowRunById = async (runId: string): Promise<WorkflowRun> => {
  const bridgeRun = mockOpsState.mockBridgeRuns.get(runId);
  if (bridgeRun) return structuredClone(bridgeRun);
  return originalGetMockRun(runId);
};

async function createMockBridgeRun(
  workflowCode: WorkflowCode,
  payload: Record<string, unknown>,
  actor: ActorContext,
  schoolId: string,
  onComplete: () => Record<string, unknown>
): Promise<{ runId: string; batchId: string }> {
  const runId = crypto.randomUUID();
  const batchId = `${workflowCode}-${Date.now()}`;
  const now = new Date().toISOString();

  const labelMap: Record<WorkflowCode, string> = {
    WF01: 'Student & Fee Import',
    WF02: 'Bank Statement Reconciliation',
    WF03: 'Collection Reminder Dispatcher',
    WF04: 'Vendor Invoice OCR & 3-Way Match',
    WF05: 'Cross-Module Approval & Exception Router',
    WF06: 'Daily Ageing, Fleet Expiry & Executive Digest',
    WF07: 'Global Error & Exception Watchdog',
    WF08: 'AI Reconciliation Categorizer',
  };

  const run: WorkflowRun = {
    id: runId,
    schoolId,
    workflowCode,
    workflowName: labelMap[workflowCode],
    rawWorkflowName: workflowCode,
    rawStatus: 'RUNNING',
    status: 'running',
    referenceId: batchId,
    triggeredBy: `${actor.userName} (${actor.userRole})`,
    startedAt: now,
    completedAt: null,
    durationMs: null,
    errorMessage: null,
    summary: `Executing ${workflowCode} via bridge...`,
    steps: [{ name: `Dispatch ${workflowCode} webhook`, status: 'running', durationMs: null }],
    payload,
    resultPayload: null,
    outputSummary: null,
    executedAt: now,
  };

  mockOpsState.mockBridgeRuns.set(runId, run);
  appendMockAuditLog({
    userId: actor.userId,
    userName: actor.userName,
    userRole: String(actor.userRole),
    action: `${workflowCode}_TRIGGERED`,
    entityType: 'workflow_run',
    entityId: runId,
    workflowEvent: workflowCode,
    details: { batchId, ...payload },
  });

  setTimeout(() => {
    const outputSummary = onComplete();
    const completedAt = new Date().toISOString();
    run.status = 'success';
    run.rawStatus = 'COMPLETED';
    run.completedAt = completedAt;
    run.durationMs = 1450;
    run.outputSummary = outputSummary;
    run.resultPayload = outputSummary;
    run.summary =
      typeof outputSummary.summary === 'string'
        ? outputSummary.summary
        : `${workflowCode} completed successfully.`;
    run.steps = [
      { name: `Dispatch ${workflowCode} webhook`, status: 'completed', durationMs: 1450 },
    ];
  }, 1400);

  return { runId, batchId };
}

export const operationsApi = {
  // -------------------------------------------------------------------------
  // 1. System Alerts Bell (Topbar)
  // -------------------------------------------------------------------------
  async getOpenAlerts(schoolId?: string): Promise<SystemAlertItem[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return structuredClone(mockOpsState.alerts.filter((a) => a.status === 'open'));
    }

    const client = getSupabaseClient();
    const { data, error } = await client
      .from('system_alerts')
      .select('*')
      .eq('school_id', sid)
      .eq('status', 'open')
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to load system alerts: ${error.message}`);
    }

    return (data ?? []).map((row) => ({
      id: row.id,
      schoolId: row.school_id,
      severity:
        row.severity === 'critical'
          ? 'critical'
          : row.severity === 'warning'
            ? 'warning'
            : 'info',
      title: row.title,
      message: formatAlertDetails(row.details, row.message),
      module: row.module ?? 'Operations',
      targetRoute: row.target_route ?? '/',
      status: row.status === 'resolved' ? 'resolved' : 'open',
      createdAt: row.created_at,
      resolvedAt: row.resolved_at ?? null,
      resolvedBy: row.resolved_by ?? null,
    }));
  },

  async resolveAlert(
    alertId: string,
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    const now = new Date().toISOString();

    if (USE_MOCKS) {
      const target = mockOpsState.alerts.find((a) => a.id === alertId);
      if (target) {
        target.status = 'resolved';
        target.resolvedAt = now;
        target.resolvedBy = actor.userName;
      }
      appendMockAuditLog({
        userId: actor.userId,
        userName: actor.userName,
        userRole: String(actor.userRole),
        action: 'SYSTEM_ALERT_RESOLVED',
        entityType: 'system_alert',
        entityId: alertId,
        workflowEvent: null,
        details: { resolvedBy: actor.userName },
      });
      return;
    }

    const client = getSupabaseClient();
    const { error } = await client
      .from('system_alerts')
      .update({ status: 'resolved' })
      .eq('id', alertId)
      .eq('school_id', sid);

    if (error) {
      throw new Error(`Failed to resolve alert: ${error.message}`);
    }

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: toNullableUuid(actor.userId),
      actor_type: 'user',
      action: 'SYSTEM_ALERT_RESOLVED',
      entity_type: 'system_alert',
      entity_id: toNullableUuid(alertId) ?? alertId,
      after_state: { status: 'resolved', resolved_by: actor.userName, resolved_at: now },
      reason: 'Resolved from TopBar Operational Alerts Bell',
    });
  },

  // -------------------------------------------------------------------------
  // 2. Executive Command Dashboard Metrics & Digest (WF06 output_summary + live fallback)
  // -------------------------------------------------------------------------
  async getCommandCenterMetrics(schoolId?: string): Promise<{
    totalDemand: number;
    totalCollected: number;
    overdueBalance: number;
    ageingBreakdown: {
      d1_30: number;
      d31_60: number;
      d61_90: number;
      d90Plus: number;
    };
    openVendorPayables: number;
    openVendorInvoicesCount: number;
    lowStockItemsCount: number;
    fleetAvailableCount: number;
    fleetTotalCount: number;
    digestBullets: string[];
    lastWf06RunAt: string | null;
  }> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      const students = await mockAdapter.getStudents({ page: 1, pageSize: 500 });
      let demandP = 0;
      let collectedP = 0;
      let d1_30P = 0;
      let d31_60P = 0;
      let d61_90P = 0;
      let d90PlusP = 0;

      for (const s of students.items) {
        demandP += toPaise(s.totalDemand);
        collectedP += toPaise(s.totalPaid);
        if (s.outstandingBalance > 0 && s.maxOverdueDays > 0) {
          const balP = toPaise(s.outstandingBalance);
          if (s.maxOverdueDays <= 30) d1_30P += balP;
          else if (s.maxOverdueDays <= 60) d31_60P += balP;
          else if (s.maxOverdueDays <= 90) d61_90P += balP;
          else d90PlusP += balP;
        }
      }

      const openPayables = mockOpsState.vendorInvoices.filter(
        (v) => v.status !== 'paid' && v.status !== 'rejected'
      );
      const openPayablesP = openPayables.reduce((acc, v) => acc + toPaise(v.totalAmount), 0);
      const lowStockCount = mockOpsState.inventory.filter((i) => i.isLowStock).length;
      const fleetTotal = mockOpsState.vehicles.length;
      const fleetAvail = mockOpsState.vehicles.filter((v) => v.status === 'available').length;

      return {
        totalDemand: fromPaise(demandP),
        totalCollected: fromPaise(collectedP),
        overdueBalance: fromPaise(d1_30P + d31_60P + d61_90P + d90PlusP),
        ageingBreakdown: {
          d1_30: fromPaise(d1_30P),
          d31_60: fromPaise(d31_60P),
          d61_90: fromPaise(d61_90P),
          d90Plus: fromPaise(d90PlusP),
        },
        openVendorPayables: fromPaise(openPayablesP),
        openVendorInvoicesCount: openPayables.length,
        lowStockItemsCount: lowStockCount,
        fleetAvailableCount: fleetAvail,
        fleetTotalCount: fleetTotal,
        digestBullets: mockOpsState.digestBullets,
        lastWf06RunAt: mockOpsState.lastWf06At,
      };
    }

    const client = getSupabaseClient();
    const [invoicesRes, payablesRes, itemsRes, balancesRes, vehiclesRes, wf06Res] =
      await Promise.all([
        fetchAllPages<{
          net_amount: number;
          paid_amount: number;
          due_date: string;
          overdue_days: number;
        }>((from, to) =>
          client
            .from('fee_invoices')
            .select('net_amount, paid_amount, due_date, overdue_days')
            .eq('school_id', sid)
            .range(from, to) as never
        ),
        client
          .from('vendor_invoices')
          .select('total_amount, status')
          .eq('school_id', sid)
          .neq('status', 'paid')
          .neq('status', 'rejected'),
        client
          .from('inventory_items')
          .select('id, reorder_level')
          .eq('school_id', sid),
        client
          .from('inventory_balances')
          .select('item_id, quantity_on_hand'),
        client
          .from('vehicles')
          .select('id, status')
          .eq('school_id', sid),
        client
          .from('workflow_runs')
          .select('output_summary, finished_at, started_at')
          .eq('school_id', sid)
          .eq('workflow_code', 'WF06')
          .eq('status', 'succeeded')
          .order('started_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

    let demandP = 0;
    let collectedP = 0;
    let d1_30P = 0;
    let d31_60P = 0;
    let d61_90P = 0;
    let d90PlusP = 0;

    for (const inv of invoicesRes) {
      const net = Number(inv.net_amount ?? 0);
      const paid = Number(inv.paid_amount ?? 0);
      const bal = subtractMoney(net, paid);
      demandP += toPaise(net);
      collectedP += toPaise(paid);
      const overdueDays = inv.overdue_days ?? computeOverdueDays(inv.due_date, bal);
      if (bal > 0 && overdueDays > 0) {
        const balP = toPaise(bal);
        if (overdueDays <= 30) d1_30P += balP;
        else if (overdueDays <= 60) d31_60P += balP;
        else if (overdueDays <= 90) d61_90P += balP;
        else d90PlusP += balP;
      }
    }

    const payablesList = payablesRes.data ?? [];
    const openPayablesP = payablesList.reduce((acc, r) => acc + toPaise(r.total_amount), 0);

    const balanceByItem = new Map<string, number>();
    for (const b of balancesRes.data ?? []) {
      balanceByItem.set(
        b.item_id,
        (balanceByItem.get(b.item_id) ?? 0) + Number(b.quantity_on_hand ?? 0)
      );
    }
    const lowStockCount = (itemsRes.data ?? []).filter(
      (item) =>
        (balanceByItem.get(item.id) ?? 0) <=
        Number((item as { reorder_level?: number }).reorder_level ?? 0)
    ).length;

    const vehiclesList = vehiclesRes.data ?? [];
    const fleetTotal = vehiclesList.length;
    const fleetAvail = vehiclesList.filter(
      (v) => (v.status ?? '').toLowerCase() === 'available'
    ).length;

    const wf06Data = wf06Res.data;
    const summaryObj = (wf06Data?.output_summary ?? null) as Record<string, unknown> | null;
    const wf06Kpis = (summaryObj?.kpis ?? null) as Record<string, unknown> | null;
    const wf06Ageing = (summaryObj?.ageing_buckets_inr ?? null) as Record<string, unknown> | null;

    let digestBullets: string[] = [];
    if (summaryObj) {
      const candidate =
        summaryObj.executive_digest ?? summaryObj.digest_bullets ?? summaryObj.bullets;
      if (Array.isArray(candidate)) {
        digestBullets = candidate.map((b) => String(b)).slice(0, 3);
      } else if (typeof candidate === 'string' && candidate.trim()) {
        digestBullets = candidate
          .split(/\n|•|- /)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 3);
      }
    }

    const finalD1_30 =
      wf06Ageing?.['1_30'] != null
        ? fromPaise(toPaise(Number(wf06Ageing['1_30'])))
        : fromPaise(d1_30P);
    const finalD31_60 =
      wf06Ageing?.['31_60'] != null
        ? fromPaise(toPaise(Number(wf06Ageing['31_60'])))
        : fromPaise(d31_60P);
    const finalD61_90 =
      wf06Ageing?.['61_90'] != null
        ? fromPaise(toPaise(Number(wf06Ageing['61_90'])))
        : fromPaise(d61_90P);
    const finalD90Plus =
      wf06Ageing?.['90_plus'] != null
        ? fromPaise(toPaise(Number(wf06Ageing['90_plus'])))
        : fromPaise(d90PlusP);

    return {
      totalDemand:
        wf06Kpis?.total_fee_demand != null
          ? fromPaise(toPaise(Number(wf06Kpis.total_fee_demand)))
          : fromPaise(demandP),
      totalCollected:
        wf06Kpis?.collected_amount != null
          ? fromPaise(toPaise(Number(wf06Kpis.collected_amount)))
          : fromPaise(collectedP),
      overdueBalance:
        wf06Kpis?.overdue_balance != null
          ? fromPaise(toPaise(Number(wf06Kpis.overdue_balance)))
          : fromPaise(d1_30P + d31_60P + d61_90P + d90PlusP),
      ageingBreakdown: {
        d1_30: finalD1_30,
        d31_60: finalD31_60,
        d61_90: finalD61_90,
        d90Plus: finalD90Plus,
      },
      openVendorPayables:
        wf06Kpis?.open_vendor_payables != null
          ? fromPaise(toPaise(Number(wf06Kpis.open_vendor_payables)))
          : fromPaise(openPayablesP),
      openVendorInvoicesCount: payablesList.length,
      lowStockItemsCount:
        wf06Kpis?.low_stock_items != null
          ? Number(wf06Kpis.low_stock_items)
          : lowStockCount,
      fleetAvailableCount:
        wf06Kpis?.fleet_available != null ? Number(wf06Kpis.fleet_available) : fleetAvail,
      fleetTotalCount:
        wf06Kpis?.fleet_total != null ? Number(wf06Kpis.fleet_total) : fleetTotal,
      digestBullets,
      lastWf06RunAt: wf06Data?.finished_at ?? wf06Data?.started_at ?? null,
    };
  },

  // -------------------------------------------------------------------------
  // 3. Fee Collection & Student Ledger (/fees) + WF01 & WF03
  // -------------------------------------------------------------------------
  async getFeeInvoiceLedger(schoolId?: string): Promise<FeeInvoiceLedgerRow[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      const studentsRes = await mockAdapter.getStudents({ page: 1, pageSize: 500 });
      const rows: FeeInvoiceLedgerRow[] = [];
      for (const st of studentsRes.items) {
        const detail = await mockAdapter.getStudentById(st.id);
        for (const inv of detail.invoices) {
          const overdueDays = computeOverdueDays(inv.dueDate, inv.outstandingAmount);
          rows.push({
            id: inv.id,
            schoolId: sid,
            studentId: st.id,
            admissionNumber: st.admissionNumber,
            studentName: st.name,
            grade: st.grade,
            section: st.section,
            guardianName: st.guardianName,
            guardianPhone: st.guardianPhone,
            whatsappConsent: st.consentStatus,
            invoiceNumber: inv.invoiceNumber,
            termLabel: inv.termLabel,
            dueDate: inv.dueDate,
            netAmount: inv.totalAmount,
            paidAmount: inv.paidAmount,
            balance: inv.outstandingAmount,
            overdueDays,
            ageingBucket: computeAgeingBucket(overdueDays),
            status: inv.status,
          });
        }
      }
      return rows.sort((a, b) => b.overdueDays - a.overdueDays || b.balance - a.balance);
    }

    const client = getSupabaseClient();
    const rawInvoices = await fetchAllPages<{
      id: string;
      student_id: string;
      invoice_number: string;
      installment_label: string;
      due_date: string;
      net_amount: number;
      paid_amount: number;
      overdue_days: number;
      ageing_bucket: string;
      status: string;
      students: {
        id: string;
        school_id: string;
        admission_number: string;
        full_name: string;
        grade: string;
        section: string;
        guardians: Array<{
          full_name: string;
          phone_e164: string | null;
          whatsapp_consent: boolean;
        }>;
      };
    }>((from, to) =>
      client
        .from('fee_invoices')
        .select(
          'id, student_id, invoice_number, installment_label, due_date, net_amount, paid_amount, overdue_days, ageing_bucket, status, students!inner(id, school_id, admission_number, full_name, grade, section, guardians(full_name, phone_e164, whatsapp_consent))'
        )
        .eq('school_id', sid)
        .range(from, to) as never
    );

    return rawInvoices.map((inv) => {
      const guardian = inv.students.guardians?.[0];
      const netAmount = fromPaise(toPaise(inv.net_amount));
      const paidAmount = fromPaise(toPaise(inv.paid_amount));
      const balance = subtractMoney(netAmount, paidAmount);
      const overdueDays = inv.overdue_days ?? computeOverdueDays(inv.due_date, balance);
      const rawBucket = (inv.ageing_bucket ?? '').trim();
      const ageingBucket: FeeInvoiceLedgerRow['ageingBucket'] =
        rawBucket === '1-30' ||
        rawBucket === '31-60' ||
        rawBucket === '61-90' ||
        rawBucket === '90+' ||
        rawBucket === 'current'
          ? rawBucket
          : computeAgeingBucket(overdueDays);

      const upperStatus = (inv.status ?? '').toUpperCase();
      const status: FeeStatus =
        upperStatus === 'PAID' || balance <= 0
          ? 'paid'
          : upperStatus === 'OVERDUE' || overdueDays > 0
            ? 'overdue'
            : paidAmount > 0
              ? 'partial'
              : 'unpaid';

      return {
        id: inv.id,
        schoolId: sid,
        studentId: inv.student_id,
        admissionNumber: inv.students.admission_number,
        studentName: inv.students.full_name,
        grade: Number(inv.students.grade) || 0,
        section: inv.students.section,
        guardianName: guardian?.full_name ?? 'Guardian on File',
        guardianPhone: guardian?.phone_e164 ?? '',
        whatsappConsent: mapConsent(null, guardian?.whatsapp_consent),
        invoiceNumber: inv.invoice_number,
        termLabel: inv.installment_label ?? 'Term 1',
        dueDate: inv.due_date,
        netAmount,
        paidAmount,
        balance,
        overdueDays,
        ageingBucket,
        status,
      };
    });
  },

  async uploadAndTriggerWf01(
    input: { file?: File; csvText?: string; academicYearId?: string },
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ runId: string; batchId: string; fileUrl?: string }> {
    const sid = resolveSchool(schoolId);
    const academicYearId = input.academicYearId || '00000000-0000-0000-0000-000000000000';
    let fileName = input.file?.name || 'pasted-fee-import.csv';
    let fileUrl: string | undefined;

    if (input.file) {
      const uploaded = await uploadImportFileToStorage(input.file, 'fees', sid);
      fileName = uploaded.fileName;
      fileUrl = uploaded.fileUrl;
    }

    const payload: Record<string, unknown> = {
      school_id: sid,
      academic_year_id: academicYearId,
      ...(fileUrl ? { file_name: fileName, file_url: fileUrl } : { csv_text: input.csvText ?? '' }),
    };

    if (USE_MOCKS) {
      const res = await createMockBridgeRun('WF01', payload, actor, sid, () => ({
        summary: `Imported ${fileName}: 18 students processed, 18 fee invoices upserted, 0 rejected.`,
        inserted: 18,
        updated: 0,
        rejected: 0,
        file_name: fileName,
      }));
      return { ...res, fileUrl };
    }

    const res = await callWorkflowBridge('WF01', payload);
    return { runId: res.run_id, batchId: res.batch_id, fileUrl };
  },

  async getRemindersLedger(schoolId?: string): Promise<ReminderLedgerRow[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      const list = await mockAdapter.getReminders();
      return list.map((r) => ({
        id: r.id,
        studentId: r.studentId,
        admissionNumber: r.admissionNumber,
        studentName: r.studentName,
        invoiceNumber: null,
        channel: r.channel,
        templateKey: 'FEE_DUE_REMINDER_V1',
        status: r.status,
        providerRef: r.providerMessageId ?? null,
        messagePreview: r.messagePreview,
        sentAt: r.sentAt,
        createdAt: r.createdAt,
      }));
    }

    const client = getSupabaseClient();
    const { data, error } = await client
      .from('reminders')
      .select(
        'id, student_id, invoice_id, channel, template_key, message_preview, idempotency_key, status, sent_at, created_at, students(admission_number, full_name), fee_invoices(invoice_number)'
      )
      .eq('school_id', sid)
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) throw new Error(`Failed to load reminders: ${error.message}`);

    return (data ?? []).map((row) => {
      const r = row as unknown as {
        id: string;
        student_id: string;
        channel: string;
        template_key: string;
        message_preview: string;
        idempotency_key: string;
        status: string;
        provider_ref?: string | null;
        sent_at: string | null;
        created_at: string;
        students?: { admission_number: string; full_name: string } | null;
        fee_invoices?: { invoice_number: string } | null;
      };
      return {
        id: r.id,
        studentId: r.student_id,
        admissionNumber: r.students?.admission_number ?? '—',
        studentName: r.students?.full_name ?? 'Student',
        invoiceNumber: r.fee_invoices?.invoice_number ?? null,
        channel: r.channel,
        templateKey: r.template_key,
        status: r.status,
        providerRef: r.provider_ref ?? r.idempotency_key ?? null,
        messagePreview: r.message_preview,
        sentAt: r.sent_at,
        createdAt: r.created_at,
      };
    });
  },

  async dispatchWf03Reminders(
    admissionNumbers: string[],
    actor: ActorContext,
    schoolId?: string
  ): Promise<Wf03DispatchResult> {
    const sid = resolveSchool(schoolId);
    const payload = {
      school_id: sid,
      template_key: 'FEE_DUE_REMINDER_V1',
      channel: 'whatsapp_mock',
      cooldown_hours: 72,
      admission_numbers: admissionNumbers,
    };

    if (USE_MOCKS) {
      const ledger = await operationsApi.getFeeInvoiceLedger(sid);
      const byAdm = new Map<string, FeeInvoiceLedgerRow>();
      for (const row of ledger) {
        if (!byAdm.has(row.admissionNumber)) byAdm.set(row.admissionNumber, row);
      }

      let sentMock = 0;
      let skippedNoConsent = 0;
      let skippedZeroBalance = 0;
      const skippedCooldown = 0;

      for (const adm of admissionNumbers) {
        const rec = byAdm.get(adm);
        if (!rec || rec.balance <= 0) skippedZeroBalance += 1;
        else if (rec.whatsappConsent !== 'granted') skippedNoConsent += 1;
        else sentMock += 1;
      }

      const res = await createMockBridgeRun('WF03', payload, actor, sid, () => ({
        summary: `Sent: ${sentMock}, Skipped (no consent): ${skippedNoConsent}, Skipped (cooldown): ${skippedCooldown}, Zero balance: ${skippedZeroBalance}`,
        sent_mock: sentMock,
        skipped_no_consent: skippedNoConsent,
        skipped_cooldown: skippedCooldown,
        skipped_zero_balance: skippedZeroBalance,
      }));

      return {
        runId: res.runId,
        batchId: res.batchId,
        sent_mock: sentMock,
        skipped_no_consent: skippedNoConsent,
        skipped_cooldown: skippedCooldown,
        skipped_zero_balance: skippedZeroBalance,
      };
    }

    const res = await callWorkflowBridge('WF03', payload);
    const dataObj = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<
      string,
      unknown
    >;
    return {
      runId: res.run_id,
      batchId: res.batch_id,
      sent_mock: Number(dataObj.sent_mock ?? 0),
      skipped_no_consent: Number(dataObj.skipped_no_consent ?? 0),
      skipped_cooldown: Number(dataObj.skipped_cooldown ?? 0),
      skipped_zero_balance: Number(dataObj.skipped_zero_balance ?? 0),
      summary: typeof dataObj.summary === 'string' ? dataObj.summary : undefined,
    };
  },

  // -------------------------------------------------------------------------
  // 4. Bank Statement Reconciliation (/reconciliation) + WF02 + RPC
  // -------------------------------------------------------------------------
  async getBankAccounts(schoolId?: string): Promise<BankAccountSummary[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return structuredClone(mockOpsState.bankAccounts);
    }

    const client = getSupabaseClient();
    const { data, error } = await client
      .from('bank_accounts')
      .select('*')
      .eq('school_id', sid)
      .order('account_name', { ascending: true });

    if (error) {
      throw new Error(`Failed to load bank accounts: ${error.message}`);
    }

    return (data ?? []).map((row) => ({
      id: row.id,
      schoolId: row.school_id,
      accountName: row.account_name,
      accountNumberMasked: row.account_number_masked ?? '••••',
      bankName: row.bank_name,
      ifsc: '',
      currentBalance: fromPaise(toPaise(row.current_balance)),
      lastSyncedAt: null,
    }));
  },

  async getLiveReconciliations(schoolId?: string): Promise<ReconciliationItem[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      const res = await mockAdapter.getReconciliationTransactions();
      return res.items;
    }

    const client = getSupabaseClient();
    const [recRes, invoices, students] = await Promise.all([
      client
        .from('reconciliations')
        .select(
          'id, school_id, bank_transaction_id, payment_id, match_confidence, match_evidence, status, reviewed_by, reviewed_at, notes, suggested_invoice_id, ai_explanation, bank_transactions(*), payments(*)'
        )
        .eq('school_id', sid),
      fetchAllPages<{
        id: string;
        student_id: string;
        invoice_number: string;
        net_amount: number;
        paid_amount: number;
      }>((from, to) =>
        client
          .from('fee_invoices')
          .select('id, student_id, invoice_number, net_amount, paid_amount')
          .eq('school_id', sid)
          .order('id', { ascending: true })
          .range(from, to) as never
      ),
      fetchAllPages<{
        id: string;
        full_name?: string;
        name?: string;
        admission_number: string;
      }>((from, to) =>
        client
          .from('students')
          .select('id, full_name, admission_number')
          .eq('school_id', sid)
          .order('id', { ascending: true })
          .range(from, to) as never
      ),
    ]);

    if (recRes.error) {
      throw new Error(`Failed to load reconciliations: ${recRes.error.message}`);
    }

    const invoiceById = new Map(invoices.map((inv) => [inv.id, inv]));
    const studentById = new Map(students.map((st) => [st.id, st]));

    return (recRes.data ?? []).map((raw) => {
      const row = raw as unknown as {
        id: string;
        bank_transaction_id: string;
        payment_id: string | null;
        match_confidence: string;
        match_evidence: Record<string, unknown> | null;
        status: string;
        reviewed_by: string | null;
        reviewed_at: string | null;
        notes: string | null;
        suggested_invoice_id: string | null;
        ai_explanation: string | null;
        bank_transactions: {
          import_batch_id?: string | null;
          bank_reference: string;
          txn_date: string;
          amount: number;
          raw_description: string | null;
          recon_status: string;
        } | null;
        payments: {
          id: string;
          student_id: string;
          payment_reference: string;
          amount: number;
          payment_date: string;
          verification_status: string;
        } | null;
      };

      const confLower = (row.match_confidence ?? 'unmatched').toLowerCase();
      const matchStatus: ReconciliationItem['matchStatus'] =
        confLower === 'exact' || confLower === 'high' || confLower === 'matched'
          ? 'exact'
          : confLower === 'possible' || confLower === 'medium' || confLower === 'ai_flagged'
            ? 'possible'
            : confLower === 'duplicate'
              ? 'duplicate'
              : 'unmatched';

      const statusLower = (row.status ?? 'pending_review').toLowerCase();
      const decision: ReconciliationItem['decision'] =
        statusLower === 'approved'
          ? 'approved'
          : statusLower === 'rejected'
            ? 'rejected'
            : null;

      const suggestedInv = row.suggested_invoice_id
        ? invoiceById.get(row.suggested_invoice_id)
        : undefined;
      const evidenceStudentId =
        row.match_evidence && typeof row.match_evidence.student_id === 'string'
          ? row.match_evidence.student_id
          : row.match_evidence && typeof row.match_evidence.studentId === 'string'
            ? row.match_evidence.studentId
            : null;
      const resolvedStudentId =
        suggestedInv?.student_id ?? row.payments?.student_id ?? evidenceStudentId ?? null;
      const resolvedStudent = resolvedStudentId ? studentById.get(resolvedStudentId) : undefined;
      const suggestedInvoiceBalance = suggestedInv
        ? Math.max(
            0,
            fromPaise(toPaise(suggestedInv.net_amount) - toPaise(suggestedInv.paid_amount))
          )
        : null;

      return {
        id: row.id,
        bankTransactionId: row.bank_transaction_id,
        importBatchId: row.bank_transactions?.import_batch_id ?? null,
        bankReference: row.bank_transactions?.bank_reference ?? '—',
        transactionDate: row.bank_transactions?.txn_date ?? '',
        amount: fromPaise(toPaise(row.bank_transactions?.amount ?? 0)),
        description: row.bank_transactions?.raw_description ?? 'No bank narration',
        matchStatus,
        matchStatusDb:
          matchStatus === 'exact'
            ? 'MATCHED'
            : matchStatus === 'possible'
              ? 'POSSIBLE_MATCH'
              : matchStatus === 'duplicate'
                ? 'DUPLICATE'
                : 'UNMATCHED',
        rawMatchConfidence: confLower,
        paymentId: row.payment_id,
        confidence: matchStatus === 'exact' ? 98 : matchStatus === 'possible' ? 76 : 25,
        deterministicReason: row.notes || `Match confidence: ${row.match_confidence}`,
        aiSuggestion: row.ai_explanation || row.notes || 'Pending review.',
        aiNotes: row.notes,
        aiExplanation: row.ai_explanation,
        matchEvidence: row.match_evidence,
        status: row.status,
        suggestedStudentId: resolvedStudentId,
        suggestedStudentName: resolvedStudent
          ? resolvedStudent.full_name ?? resolvedStudent.name ?? null
          : null,
        suggestedAdmissionNo: resolvedStudent?.admission_number ?? null,
        suggestedInvoiceId: row.suggested_invoice_id,
        suggestedInvoiceNumber: suggestedInv?.invoice_number ?? null,
        suggestedInvoiceBalance,
        reviewedBy: row.reviewed_by,
        reviewedAt: row.reviewed_at,
        reviewNote: row.notes,
        decision,
      };
    });
  },

  async uploadAndTriggerWf02(
    input: {
      file?: File;
      csvText?: string;
      bankAccountId?: string;
      onUploaded?: (info: { fileUrl: string; fileName: string }) => void;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ runId: string; batchId: string; fileUrl?: string }> {
    const sid = resolveSchool(schoolId);
    const bankAccountId = input.bankAccountId || '00000000-0000-0000-0000-000000000000';
    let fileName = input.file?.name || 'bank-statement.csv';
    let fileUrl: string | undefined;

    if (input.file) {
      const uploaded = await uploadImportFileToStorage(input.file, 'statements', sid);
      fileName = uploaded.fileName;
      fileUrl = uploaded.fileUrl;
      input.onUploaded?.({ fileUrl, fileName });
    }

    const runId = crypto.randomUUID();
    const batchId = `WF02-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const idempotencyKey = `wf02-${crypto.randomUUID()}`;

    const payload: Record<string, unknown> = {
      run_id: runId,
      batch_id: batchId,
      school_id: sid,
      bank_account_id: bankAccountId,
      idempotency_key: idempotencyKey,
      ...(fileUrl ? { file_name: fileName, file_url: fileUrl } : { csv_text: input.csvText ?? '' }),
    };

    if (USE_MOCKS) {
      const res = await createMockBridgeRun('WF02', payload, actor, sid, () => ({
        summary: `Reconciled ${fileName}: 4 exact matches, 2 AI-flagged possible matches, 1 unmatched credit.`,
        exact_matches: 4,
        possible_matches: 2,
        unmatched: 1,
      }));
      return { ...res, fileUrl };
    }

    const res = await callWorkflowBridge('WF02', payload);
    return { runId: res.run_id, batchId: res.batch_id, fileUrl };
  },

  async triggerWf08AiMatch(
    input: {
      runId?: string | null;
      bankAccountId?: string | null;
      unconnectedItems?: ReconciliationItem[];
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<{
    runIds: string[];
    batchIds: string[];
    triggeredBatches: number;
  }> {
    const sid = resolveSchool(schoolId);
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    const batchIdSet = new Set<string>();
    if (input.runId && uuidRe.test(input.runId.trim())) {
      batchIdSet.add(input.runId.trim());
    }
    for (const item of input.unconnectedItems ?? []) {
      const isPending = item.status
        ? item.status.toLowerCase() === 'pending_review'
        : item.decision === null;
      if (!isPending) continue;
      if (item.importBatchId && uuidRe.test(item.importBatchId.trim())) {
        batchIdSet.add(item.importBatchId.trim());
      }
    }

    if (USE_MOCKS) {
      const targetRunId = Array.from(batchIdSet)[0] ?? crypto.randomUUID();
      const mockRes = await createMockBridgeRun(
        'WF08',
        {
          school_id: sid,
          run_id: targetRunId,
          bank_account_id: input.bankAccountId ?? null,
        },
        actor,
        sid,
        () => ({
          summary: 'WF08 AI categorized pending credits into Likely Match, Verify Sender & High Risk.',
          categories: {
            EXACT_MATCH: 0,
            NEEDS_REVIEW_LIKELY_MATCH: 2,
            NEEDS_REVIEW_VERIFY_SENDER: 1,
            NEEDS_REVIEW_HIGH_RISK: 1,
            UNMATCHED: 0,
          },
        })
      );
      return {
        runIds: [mockRes.runId],
        batchIds: [mockRes.batchId],
        triggeredBatches: 1,
      };
    }

    const client = getSupabaseClient();
    if (batchIdSet.size === 0) {
      const { data: latestWf02 } = await client
        .from('workflow_runs')
        .select('id')
        .eq('school_id', sid)
        .in('workflow_name', ['WF02', 'WF02_PAYMENT_RECONCILIATION'])
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestWf02?.id && uuidRe.test(latestWf02.id)) {
        batchIdSet.add(latestWf02.id);
      } else {
        batchIdSet.add(crypto.randomUUID());
      }
    }

    const targetRunIds = Array.from(batchIdSet).slice(0, 5);
    const runIds: string[] = [];
    const batchIds: string[] = [];

    for (const targetRunId of targetRunIds) {
      const batchId = `WF08-${targetRunId.slice(0, 8)}`;
      const res = await callWorkflowBridge('WF08', {
        school_id: sid,
        run_id: targetRunId,
        batch_id: batchId,
        bank_account_id: input.bankAccountId ?? null,
      });
      runIds.push(res.run_id || targetRunId);
      batchIds.push(res.batch_id || batchId);
    }

    return {
      runIds,
      batchIds,
      triggeredBatches: runIds.length,
    };
  },

  async waitForWorkflowRunCompletion(
    runId: string,
    timeoutMs: number = 90_000
  ): Promise<WorkflowRun> {
    return new Promise<WorkflowRun>((resolve, reject) => {
      let settled = false;
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
      let channel: ReturnType<ReturnType<typeof getSupabaseClient>['channel']> | null = null;

      const cleanup = () => {
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (channel && !USE_MOCKS) {
          void getSupabaseClient().removeChannel(channel);
        }
        pollTimer = null;
        timeoutTimer = null;
        channel = null;
      };

      const maybeFinish = (mapped: WorkflowRun) => {
        if (settled) return;
        if (mapped.status === 'success' || mapped.status === 'failed') {
          settled = true;
          cleanup();
          resolve(mapped);
        }
      };

      const fetchLatest = async () => {
        if (settled) return;
        try {
          if (USE_MOCKS) {
            const mockRun = await mockAdapter.getWorkflowRunById(runId);
            maybeFinish(mockRun);
            return;
          }
          const client = getSupabaseClient();
          const { data, error } = await client
            .from('workflow_runs')
            .select('*')
            .eq('id', runId)
            .maybeSingle();

          if (!error && data) {
            maybeFinish(mapWorkflowRunRow(data as WorkflowRunRow));
          }
        } catch {
          // Silent retry while row is being persisted by n8n
        }
      };

      timeoutTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Timed out waiting for workflow run ${runId.slice(0, 8)} to finish.`));
      }, timeoutMs);

      if (!USE_MOCKS) {
        const client = getSupabaseClient();
        channel = client
          .channel(`wf-batch-worker-${runId}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'workflow_runs',
              filter: `id=eq.${runId}`,
            },
            (payload) => {
              const row = payload.new as WorkflowRunRow | undefined;
              if (row && row.id) {
                maybeFinish(mapWorkflowRunRow(row));
              }
            }
          )
          .subscribe();
      }

      void fetchLatest();
      pollTimer = setInterval(() => {
        void fetchLatest();
      }, USE_MOCKS ? 600 : 2000);
    });
  },

  async bulkApproveWf02ExactMatches(
    schoolId?: string,
    actor?: ActorContext
  ): Promise<{ status: string; approvedCount: number; totalAmountInr: number }> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      const res = await mockAdapter.getReconciliationTransactions();
      const pendingExact = res.items.filter(
        (i) => i.decision === null && i.matchStatus === 'exact'
      );
      let totalPaise = 0;
      for (const item of pendingExact) {
        await mockAdapter.reviewReconciliation(
          item.id,
          {
            decision: 'approve',
            studentId: item.suggestedStudentId ?? undefined,
            note: 'Bulk approved exact match',
          },
          actor ?? {
            userId: 'system',
            userName: 'Finance Manager',
            userRole: 'FINANCE_MANAGER',
            userEmail: 'finance@gnanovademo.edu.in',
          }
        );
        totalPaise += toPaise(item.amount);
      }
      return {
        status: 'ok',
        approvedCount: pendingExact.length,
        totalAmountInr: fromPaise(totalPaise),
      };
    }

    const client = getSupabaseClient();
    const { data, error } = await client.rpc('bulk_approve_wf02_exact_matches', {
      p_school_id: sid,
    });

    if (error) {
      if (error.message.includes('r.created_at does not exist')) {
        throw new Error(
          'Supabase RPC bulk_approve_wf02_exact_matches failed (column r.created_at does not exist — update ORDER BY r.created_at ASC to ORDER BY bt.created_at ASC in Supabase SQL).'
        );
      }
      throw new Error(`RPC bulk_approve_wf02_exact_matches failed: ${error.message}`);
    }

    const raw = (data ?? {}) as {
      status?: string;
      approved_count?: number;
      total_amount_inr?: number;
    };

    return {
      status: raw.status ?? 'ok',
      approvedCount: Number(raw.approved_count ?? 0),
      totalAmountInr: fromPaise(toPaise(Number(raw.total_amount_inr ?? 0))),
    };
  },

  async bulkApproveWf02LikelyMatches(
    items: ReconciliationItem[],
    actor: ActorContext,
    schoolId?: string
  ): Promise<{
    status: string;
    approvedCount: number;
    failedCount: number;
    totalAmountInr: number;
  }> {
    const sid = resolveSchool(schoolId);
    const eligible = items.filter((item) => {
      const isPending = item.status
        ? item.status.toLowerCase() === 'pending_review'
        : item.decision === null;
      if (!isPending) return false;
      const cat = parseWf08Category(item).category;
      return (
        cat === 'LIKELY_MATCH' &&
        Boolean(item.suggestedStudentId || item.suggestedInvoiceId || item.paymentId)
      );
    });

    if (eligible.length === 0) {
      return { status: 'ok', approvedCount: 0, failedCount: 0, totalAmountInr: 0 };
    }

    if (USE_MOCKS) {
      let totalPaise = 0;
      for (const item of eligible) {
        await mockAdapter.reviewReconciliation(
          item.id,
          {
            decision: 'approve',
            studentId: item.suggestedStudentId ?? undefined,
            note: 'Bulk approved AI Likely Match',
          },
          actor
        );
        totalPaise += toPaise(item.amount);
      }
      return {
        status: 'ok',
        approvedCount: eligible.length,
        failedCount: 0,
        totalAmountInr: fromPaise(totalPaise),
      };
    }

    const client = getSupabaseClient();
    let approvedCount = 0;
    let failedCount = 0;
    let totalPaise = 0;
    let lastErr: string | null = null;

    for (const item of eligible) {
      const { error } = await client.rpc('approve_wf02_reconciliation', {
        p_reconciliation_id: item.id,
        p_action: 'approve',
      });
      if (error) {
        failedCount += 1;
        lastErr = error.message;
      } else {
        approvedCount += 1;
        totalPaise += toPaise(item.amount);
      }
    }

    if (approvedCount === 0 && lastErr) {
      throw new Error(`Bulk approve AI Likely Matches failed: ${lastErr}`);
    }

    return {
      status: failedCount > 0 ? 'partial' : 'ok',
      approvedCount,
      failedCount,
      totalAmountInr: fromPaise(totalPaise),
    };
  },

  async approveReconciliationAtomic(
    item: ReconciliationItem,
    studentId: string,
    invoiceId: string | null,
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    if (USE_MOCKS) {
      await mockAdapter.reviewReconciliation(
        item.id,
        {
          decision: studentId !== item.suggestedStudentId ? 'assign' : 'approve',
          studentId,
          note: 'Approved in Reconciliation Workbench',
        },
        actor
      );
      return;
    }

    const client = getSupabaseClient();
    const sid = resolveSchool(schoolId);
    const validInvoiceId = toNullableUuid(invoiceId);
    if (validInvoiceId && validInvoiceId !== item.suggestedInvoiceId) {
      const { error: updateErr } = await client
        .from('reconciliations')
        .update({ suggested_invoice_id: validInvoiceId } as never)
        .eq('id', item.id)
        .eq('school_id', sid);
      if (updateErr) {
        throw new Error(`Failed to update target invoice allocation: ${updateErr.message}`);
      }
    }

    const { error } = await client.rpc('approve_wf02_reconciliation', {
      p_reconciliation_id: item.id,
      p_action: 'approve',
    });

    if (error) {
      throw new Error(`RPC approve_wf02_reconciliation failed: ${error.message}`);
    }
  },

  async rejectReconciliationAtomic(
    item: ReconciliationItem,
    note: string,
    actor: ActorContext,
    _schoolId?: string
  ): Promise<void> {
    if (USE_MOCKS) {
      await mockAdapter.reviewReconciliation(
        item.id,
        { decision: 'reject', note },
        actor
      );
      return;
    }

    const client = getSupabaseClient();
    const { error } = await client.rpc('approve_wf02_reconciliation', {
      p_reconciliation_id: item.id,
      p_action: 'reject',
    });

    if (error) {
      throw new Error(`RPC approve_wf02_reconciliation(reject) failed: ${error.message}`);
    }
  },

  // -------------------------------------------------------------------------
  // 5. Vendor Payables & 3-Way Match (/vendor-payables) + WF04 + RPC
  // -------------------------------------------------------------------------
  async getVendors(schoolId?: string): Promise<VendorItem[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) return structuredClone(mockOpsState.vendors);

    const client = getSupabaseClient();
    const { data, error } = await client
      .from('vendors')
      .select('*')
      .eq('school_id', sid)
      .order('name', { ascending: true });

    if (error) throw new Error(`Failed to load vendors: ${error.message}`);

    return (data ?? []).map((v) => {
      const row = v as unknown as {
        id: string;
        school_id: string;
        vendor_code: string;
        name: string;
        tax_id?: string | null;
        category: string | null;
        payment_terms_days: number;
        status: string;
      };
      return {
        id: row.id,
        schoolId: row.school_id,
        vendorCode: row.vendor_code,
        name: row.name,
        gstin: row.tax_id ?? null,
        category: row.category,
        paymentTermsDays: Number(row.payment_terms_days ?? 30),
        status: row.status,
      };
    });
  },

  async getVendorPayables(schoolId?: string): Promise<VendorInvoiceItem[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return structuredClone(mockOpsState.vendorInvoices);
    }

    const client = getSupabaseClient();
    const [invRes, vndRes, poRes, grnRes, deptRes] = await Promise.all([
      client
        .from('vendor_invoices')
        .select('*')
        .eq('school_id', sid)
        .order('created_at', { ascending: false }),
      client.from('vendors').select('id, vendor_code, name').eq('school_id', sid),
      client.from('purchase_orders').select('id, po_number').eq('school_id', sid),
      client.from('goods_receipts').select('id, grn_number').eq('school_id', sid),
      client.from('departments').select('id, code').eq('school_id', sid),
    ]);

    if (invRes.error) throw new Error(`Failed to load vendor invoices: ${invRes.error.message}`);

    const vendorById = new Map((vndRes.data ?? []).map((v) => [v.id, v]));
    const poById = new Map((poRes.data ?? []).map((p) => [p.id, p]));
    const grnById = new Map((grnRes.data ?? []).map((g) => [g.id, g]));
    const deptById = new Map(
      (deptRes.data ?? []).map((d) => [d.id, (d as { id: string; code: string }).code])
    );

    return (invRes.data ?? []).map((raw) => {
      const row = raw as unknown as {
        id: string;
        school_id: string;
        vendor_id: string;
        department_id: string;
        po_id: string | null;
        grn_id: string | null;
        invoice_number: string;
        invoice_date: string;
        due_date: string;
        subtotal_amount: number;
        tax_amount: number;
        total_amount: number;
        paid_amount?: number;
        three_way_match_status: string;
        extraction_confidence?: unknown;
        requires_human_review: boolean;
        validation_findings: unknown;
        status: string;
        created_at: string;
        approved_by: string | null;
        approved_at: string | null;
      };

      const vnd = vendorById.get(row.vendor_id);
      const po = row.po_id ? poById.get(row.po_id) : undefined;
      const grn = row.grn_id ? grnById.get(row.grn_id) : undefined;
      const rawStatus = (row.status ?? 'draft').toLowerCase();
      const status: VendorInvoiceItem['status'] =
        rawStatus === 'approved' ||
        rawStatus === 'rejected' ||
        rawStatus === 'paid' ||
        rawStatus === 'draft'
          ? rawStatus
          : 'pending_review';
      const extractionMeta = parseExtractionMetadata(row.extraction_confidence);

      return {
        id: row.id,
        schoolId: row.school_id,
        vendorId: row.vendor_id,
        vendorCode: vnd?.vendor_code ?? 'UNKNOWN',
        vendorName: vnd?.name ?? 'Vendor',
        departmentCode: deptById.get(row.department_id) ?? 'GENERAL',
        poId: row.po_id,
        poNumber: po?.po_number ?? null,
        grnId: row.grn_id,
        grnNumber: grn?.grn_number ?? null,
        invoiceNumber: row.invoice_number,
        invoiceDate: row.invoice_date,
        dueDate: row.due_date,
        subtotalAmount: fromPaise(toPaise(row.subtotal_amount)),
        taxAmount: fromPaise(toPaise(row.tax_amount)),
        totalAmount: fromPaise(toPaise(row.total_amount)),
        paidAmount: fromPaise(toPaise(row.paid_amount ?? 0)),
        threeWayMatchStatus: normalizeThreeWayStatus(row.three_way_match_status),
        requiresHumanReview: Boolean(row.requires_human_review),
        humanReviewed: !row.requires_human_review,
        validationFindings: parseFindings(row.validation_findings),
        ...extractionMeta,
        status,
        rawOcrText: null,
        createdAt: row.created_at,
        approvedBy: row.approved_by,
        approvedAt: row.approved_at,
      };
    });
  },

  async submitVendorInvoiceWf04(
    input:
      | {
          mode: 'structured';
          vendor_code: string;
          department_code: string;
          po_number: string;
          invoice_number: string;
          invoice_date: string;
          due_date: string;
          subtotal_amount: number;
          tax_amount: number;
          total_amount: number;
        }
      | {
          mode: 'ocr';
          raw_ocr_text: string;
        }
      | {
          mode: 'pdf';
          file: File;
          vendor_code?: string;
          po_number?: string;
        },
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ runId: string; batchId: string }> {
    const sid = resolveSchool(schoolId);
    let payload: Record<string, unknown>;
    let uploadedPdf: { fileName: string; fileUrl: string; path: string } | null = null;

    if (input.mode === 'pdf') {
      const isPdf =
        input.file.type === 'application/pdf' ||
        input.file.name.toLowerCase().endsWith('.pdf');
      if (!isPdf) {
        throw new Error('Only PDF files (.pdf) are supported for Vendor Invoice PDF upload.');
      }
      uploadedPdf = await uploadImportFileToStorage(input.file, 'vendor-invoices', sid);
      payload = {
        school_id: sid,
        file_url: uploadedPdf.fileUrl,
        file_name: uploadedPdf.fileName,
        submitted_by: actor.userId,
        ...(input.vendor_code?.trim() ? { vendor_code: input.vendor_code.trim() } : {}),
        ...(input.po_number?.trim() ? { po_number: input.po_number.trim() } : {}),
      };
    } else if (input.mode === 'ocr') {
      payload = { school_id: sid, raw_ocr_text: input.raw_ocr_text };
    } else {
      payload = {
        school_id: sid,
        vendor_code: input.vendor_code,
        department_code: input.department_code,
        po_number: input.po_number,
        invoice_number: input.invoice_number,
        invoice_date: input.invoice_date,
        due_date: input.due_date,
        subtotal_amount: fromPaise(toPaise(input.subtotal_amount)),
        tax_amount: fromPaise(toPaise(input.tax_amount)),
        total_amount: fromPaise(toPaise(input.total_amount)),
      };
    }

    if (USE_MOCKS) {
      return createMockBridgeRun('WF04', payload, actor, sid, () => {
        const invNumber =
          input.mode === 'structured'
            ? input.invoice_number
            : input.mode === 'pdf'
              ? `PDF-INV-${Date.now().toString().slice(-4)}`
              : `OCR-INV-${Date.now().toString().slice(-4)}`;
        const vendorCode =
          input.mode === 'structured'
            ? input.vendor_code
            : input.mode === 'pdf' && input.vendor_code?.trim()
              ? input.vendor_code.trim()
              : 'VND-EDUTECH';
        const vnd = mockOpsState.vendors.find((v) => v.vendorCode === vendorCode);
        const totalAmt = input.mode === 'structured' ? input.total_amount : 35400.0;
        const subAmt = input.mode === 'structured' ? input.subtotal_amount : 30000.0;
        const taxAmt = input.mode === 'structured' ? input.tax_amount : 5400.0;
        const poRef =
          input.mode === 'structured'
            ? input.po_number || null
            : input.mode === 'pdf'
              ? input.po_number?.trim() || null
              : 'PO-2026-019';

        mockOpsState.vendorInvoices.unshift({
          id: `vi-${Date.now()}`,
          schoolId: sid,
          vendorId: vnd?.id ?? null,
          vendorCode,
          vendorName: vnd?.name ?? vendorCode,
          departmentCode: input.mode === 'structured' ? input.department_code : 'ACAD-LAB',
          poId: null,
          poNumber: poRef,
          grnId: null,
          grnNumber: null,
          invoiceNumber: invNumber,
          invoiceDate:
            input.mode === 'structured'
              ? input.invoice_date
              : new Date().toISOString().slice(0, 10),
          dueDate:
            input.mode === 'structured'
              ? input.due_date
              : new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10),
          subtotalAmount: fromPaise(toPaise(subAmt)),
          taxAmount: fromPaise(toPaise(taxAmt)),
          totalAmount: fromPaise(toPaise(totalAmt)),
          threeWayMatchStatus:
            input.mode === 'ocr'
              ? 'price_variance'
              : input.mode === 'pdf'
                ? poRef
                  ? 'matched'
                  : 'not_applicable'
                : 'matched',
          requiresHumanReview: true,
          humanReviewed: false,
          validationFindings: [
            input.mode === 'pdf'
              ? `Extracted from PDF "${uploadedPdf?.fileName ?? 'invoice.pdf'}" via WF04; staged as draft for Finance Manager review.`
              : input.mode === 'ocr'
                ? 'OCR extraction completed; requires finance officer sign-off before payment release.'
                : 'Structured bill staged and checked against PO/GRN master.',
          ],
          extractionSource:
            input.mode === 'pdf'
              ? 'PDF Upload'
              : input.mode === 'ocr'
                ? 'OCR Text'
                : 'Manual Entry',
          extractionConfidenceScore: input.mode === 'pdf' ? 94 : null,
          extractionFileUrl: uploadedPdf?.fileUrl ?? null,
          extractionFileName: uploadedPdf?.fileName ?? null,
          status: input.mode === 'pdf' ? 'draft' : 'pending_review',
          rawOcrText: input.mode === 'ocr' ? input.raw_ocr_text : null,
          createdAt: new Date().toISOString(),
          approvedBy: null,
          approvedAt: null,
        });

        return {
          summary: `WF04 staged invoice ${invNumber} for human 3-way match review.`,
          invoice_number: invNumber,
          requires_human_review: true,
        };
      });
    }

    const res = await callWorkflowBridge('WF04', payload);
    return { runId: res.run_id, batchId: res.batch_id };
  },

  async approveVendorInvoice(
    invoice: VendorInvoiceItem,
    actor: ActorContext,
    _schoolId?: string
  ): Promise<void> {
    if (USE_MOCKS) {
      const now = new Date().toISOString();
      const target = mockOpsState.vendorInvoices.find((v) => v.id === invoice.id);
      if (target) {
        target.status = 'approved';
        target.requiresHumanReview = false;
        target.humanReviewed = true;
        target.approvedBy = actor.userName;
        target.approvedAt = now;
      }
      if (invoice.poNumber) {
        for (const c of mockOpsState.commitments) {
          if (c.poNumber === invoice.poNumber && c.status === 'open') {
            c.status = 'converted_to_actual';
            const bdg = mockOpsState.budgets.find((b) => b.departmentCode === c.departmentCode);
            if (bdg) {
              bdg.openCommitments = Math.max(0, subtractMoney(bdg.openCommitments, c.amount));
              bdg.actualSpend = addMoney(bdg.actualSpend, invoice.totalAmount);
              bdg.availableAmount = subtractMoney(
                bdg.approvedAmount,
                addMoney(bdg.actualSpend, bdg.openCommitments)
              );
            }
          }
        }
      }
      appendMockAuditLog({
        userId: actor.userId,
        userName: actor.userName,
        userRole: String(actor.userRole),
        action: 'VENDOR_INVOICE_APPROVED',
        entityType: 'vendor_invoice',
        entityId: invoice.id,
        workflowEvent: 'WF04',
        details: {
          invoiceNumber: invoice.invoiceNumber,
          poNumber: invoice.poNumber,
          totalAmount: invoice.totalAmount,
        },
      });
      return;
    }

    const client = getSupabaseClient();
    const { error } = await client.rpc('approve_wf04_vendor_invoice', {
      p_invoice_id: invoice.id,
      p_action: 'approve',
    });

    if (error) {
      throw new Error(`RPC approve_wf04_vendor_invoice failed: ${error.message}`);
    }
  },

  async rejectVendorInvoice(
    invoice: VendorInvoiceItem,
    reason: string,
    actor: ActorContext,
    _schoolId?: string
  ): Promise<void> {
    if (USE_MOCKS) {
      const target = mockOpsState.vendorInvoices.find((v) => v.id === invoice.id);
      if (target) {
        target.status = 'rejected';
        target.requiresHumanReview = false;
        target.humanReviewed = true;
        target.validationFindings = [...target.validationFindings, `Rejected: ${reason}`];
      }
      appendMockAuditLog({
        userId: actor.userId,
        userName: actor.userName,
        userRole: String(actor.userRole),
        action: 'VENDOR_INVOICE_REJECTED',
        entityType: 'vendor_invoice',
        entityId: invoice.id,
        workflowEvent: 'WF04',
        details: { invoiceNumber: invoice.invoiceNumber, reason },
      });
      return;
    }

    const client = getSupabaseClient();
    const { error } = await client.rpc('approve_wf04_vendor_invoice', {
      p_invoice_id: invoice.id,
      p_action: 'reject',
    });

    if (error) {
      throw new Error(`RPC approve_wf04_vendor_invoice(reject) failed: ${error.message}`);
    }
  },

  async markVendorInvoicePaidDemo(
    invoice: VendorInvoiceItem,
    paymentRef: string,
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    const ref = paymentRef.trim() || `NEFT-DEMO-${Date.now().toString().slice(-6)}`;

    if (USE_MOCKS) {
      const target = mockOpsState.vendorInvoices.find((v) => v.id === invoice.id);
      if (target) {
        target.status = 'paid';
        target.paidAmount = target.totalAmount;
      }
      appendMockAuditLog({
        userId: actor.userId,
        userName: actor.userName,
        userRole: String(actor.userRole),
        action: 'VENDOR_INVOICE_PAID_DEMO',
        entityType: 'vendor_invoice',
        entityId: invoice.id,
        workflowEvent: 'WF04',
        details: { invoiceNumber: invoice.invoiceNumber, paymentRef: ref, amount: invoice.totalAmount },
      });
      return;
    }

    const client = getSupabaseClient();
    const { error } = await client
      .from('vendor_invoices')
      .update({
        status: 'paid',
        paid_amount: invoice.totalAmount,
      })
      .eq('id', invoice.id)
      .eq('school_id', sid);

    if (error) {
      throw new Error(`Failed to mark vendor invoice paid: ${error.message}`);
    }

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: toNullableUuid(actor.userId),
      actor_type: 'user',
      action: 'VENDOR_INVOICE_PAID_DEMO',
      entity_type: 'vendor_invoice',
      entity_id: invoice.id,
      reason: `Simulated payment reference: ${ref}`,
      after_state: {
        invoice_number: invoice.invoiceNumber,
        status: 'paid',
        paid_amount: invoice.totalAmount,
        mock_payment_ref: ref,
      },
    });
  },

  // -------------------------------------------------------------------------
  // 6. Budgets, Procurement & Inventory (/procurement-inventory & /budget-control)
  // -------------------------------------------------------------------------
  async getDepartments(schoolId?: string): Promise<DepartmentItem[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return structuredClone(mockOpsState.departments);
    }
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('departments')
      .select('id, school_id, code, name')
      .eq('school_id', sid)
      .order('name', { ascending: true });
    if (error) throw new Error(`Failed to load departments: ${error.message}`);
    return (data ?? []).map((d) => ({
      id: d.id,
      schoolId: d.school_id,
      code: d.code,
      name: d.name,
    }));
  },

  async getBudgetsAndCommitments(schoolId?: string): Promise<{
    budgets: BudgetSummaryItem[];
    commitments: BudgetCommitmentItem[];
  }> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return {
        budgets: structuredClone(mockOpsState.budgets),
        commitments: structuredClone(mockOpsState.commitments),
      };
    }

    const client = getSupabaseClient();
    const [bRes, cRes, dRes, viRes, erRes, poRes] = await Promise.all([
      client.from('budgets').select('*').eq('school_id', sid),
      client
        .from('budget_commitments')
        .select('*')
        .eq('school_id', sid)
        .order('created_at', { ascending: false }),
      client.from('departments').select('id, code, name').eq('school_id', sid),
      client
        .from('vendor_invoices')
        .select('budget_id, total_amount, status')
        .eq('school_id', sid)
        .in('status', ['approved', 'paid']),
      client
        .from('expense_requests')
        .select('budget_id, amount, status')
        .eq('school_id', sid)
        .eq('status', 'paid'),
      client.from('purchase_orders').select('id, po_number').eq('school_id', sid),
    ]);

    if (bRes.error) throw new Error(`Failed to load budgets: ${bRes.error.message}`);
    if (cRes.error) throw new Error(`Failed to load budget commitments: ${cRes.error.message}`);

    const deptById = new Map(
      (dRes.data ?? []).map((d) => [d.id, d as { id: string; code: string; name: string }])
    );
    const poNumById = new Map(
      (poRes.data ?? []).map((p) => [p.id, (p as { id: string; po_number: string }).po_number])
    );
    const budgetMetaById = new Map<string, { deptCode: string; costCategory: string }>();

    for (const rawB of bRes.data ?? []) {
      const b = rawB as unknown as { id: string; department_id: string; cost_category: string };
      const dept = deptById.get(b.department_id);
      budgetMetaById.set(b.id, {
        deptCode: dept?.code ?? 'DEPT',
        costCategory: b.cost_category,
      });
    }

    const commitments: BudgetCommitmentItem[] = (cRes.data ?? []).map((rawC) => {
      const c = rawC as unknown as {
        id: string;
        school_id: string;
        budget_id: string;
        source_type: string;
        source_id: string;
        committed_amount: number;
        status: string;
        created_at: string;
      };
      const meta = budgetMetaById.get(c.budget_id);
      return {
        id: c.id,
        schoolId: c.school_id,
        budgetId: c.budget_id,
        departmentCode: meta?.deptCode ?? 'DEPT',
        costCategory: meta?.costCategory ?? 'General',
        referenceType: c.source_type ?? 'PO',
        referenceNumber: c.source_id.slice(0, 8).toUpperCase(),
        poNumber: poNumById.get(c.source_id) ?? null,
        amount: fromPaise(toPaise(c.committed_amount)),
        status:
          c.status === 'converted_to_actual' || c.status === 'released' ? c.status : 'open',
        createdAt: c.created_at,
      };
    });

    const actualByBudget = new Map<string, number>();
    for (const vi of viRes.data ?? []) {
      const row = vi as unknown as { budget_id: string | null; total_amount: number };
      if (row.budget_id) {
        actualByBudget.set(
          row.budget_id,
          addMoney(actualByBudget.get(row.budget_id) ?? 0, row.total_amount)
        );
      }
    }
    for (const er of erRes.data ?? []) {
      const row = er as unknown as { budget_id: string | null; amount: number };
      if (row.budget_id) {
        actualByBudget.set(
          row.budget_id,
          addMoney(actualByBudget.get(row.budget_id) ?? 0, row.amount)
        );
      }
    }

    const budgets: BudgetSummaryItem[] = (bRes.data ?? []).map((rawB) => {
      const b = rawB as unknown as {
        id: string;
        school_id: string;
        department_id: string;
        cost_category: string;
        approved_amount: number;
        warning_threshold_pct?: number;
      };
      const dept = deptById.get(b.department_id);
      const approved = fromPaise(toPaise(b.approved_amount));
      const actual = actualByBudget.get(b.id) ?? 0;
      const committed = commitments
        .filter((c) => c.status === 'open' && c.budgetId === b.id)
        .reduce((acc, c) => addMoney(acc, c.amount), 0);
      const available = subtractMoney(approved, addMoney(actual, committed));

      return {
        id: b.id,
        schoolId: b.school_id,
        departmentId: b.department_id,
        departmentCode: dept?.code ?? 'DEPT',
        departmentName: dept?.name ?? 'Department',
        costCategory: b.cost_category,
        academicYear: '2026-27',
        approvedAmount: approved,
        warningThresholdPct: Number(b.warning_threshold_pct ?? 80),
        actualSpend: actual,
        openCommitments: committed,
        availableAmount: available,
      };
    });

    return { budgets, commitments };
  },

  async upsertBudget(
    input: {
      id?: string;
      departmentId: string;
      costCategory: string;
      approvedAmount: number;
      warningThresholdPct: number;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    const amount = fromPaise(toPaise(input.approvedAmount));
    const threshold = Math.max(10, Math.min(100, Number(input.warningThresholdPct || 80)));

    if (USE_MOCKS) {
      const dept = mockOpsState.departments.find((d) => d.id === input.departmentId);
      if (input.id) {
        const existing = mockOpsState.budgets.find((b) => b.id === input.id);
        if (existing) {
          existing.costCategory = input.costCategory;
          existing.approvedAmount = amount;
          existing.warningThresholdPct = threshold;
          existing.availableAmount = subtractMoney(
            amount,
            addMoney(existing.actualSpend, existing.openCommitments)
          );
        }
      } else {
        mockOpsState.budgets.push({
          id: `bdg-${Date.now()}`,
          schoolId: sid,
          departmentId: input.departmentId,
          departmentCode: dept?.code ?? 'DEPT',
          departmentName: dept?.name ?? 'Department',
          costCategory: input.costCategory,
          academicYear: '2026-27',
          approvedAmount: amount,
          warningThresholdPct: threshold,
          actualSpend: 0,
          openCommitments: 0,
          availableAmount: amount,
        });
      }
      return;
    }

    const client = getSupabaseClient();
    const actorUid = await resolvePublicUserId(client, sid, actor);
    if (input.id) {
      const { error } = await client
        .from('budgets')
        .update({
          cost_category: input.costCategory.trim(),
          approved_amount: amount,
          warning_threshold_pct: threshold,
          approved_by: actorUid,
        })
        .eq('id', input.id)
        .eq('school_id', sid);
      if (error) throw new Error(`Failed to update budget: ${error.message}`);

      await client.from('audit_logs').insert({
        school_id: sid,
        actor_user_id: actorUid,
        actor_type: 'user',
        action: 'BUDGET_UPDATED',
        entity_type: 'budget',
        entity_id: input.id,
        after_state: { approved_amount: amount, warning_threshold_pct: threshold, cost_category: input.costCategory },
      });
      return;
    }

    const ayId = await resolveCurrentAcademicYearId(client, sid);
    const { data, error } = await client
      .from('budgets')
      .insert({
        school_id: sid,
        academic_year_id: ayId,
        department_id: input.departmentId,
        cost_category: input.costCategory.trim(),
        approved_amount: amount,
        warning_threshold_pct: threshold,
        status: 'approved',
        approved_by: actorUid,
      })
      .select('id')
      .single();
    if (error) throw new Error(`Failed to create budget: ${error.message}`);

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: 'BUDGET_CREATED',
      entity_type: 'budget',
      entity_id: data.id,
      after_state: input as unknown as Record<string, unknown>,
    });
  },

  async getExpenseRequests(schoolId?: string): Promise<ExpenseRequestItem[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return structuredClone(mockOpsState.expenseRequests);
    }

    const client = getSupabaseClient();
    const [erRes, deptRes, bdgRes, vndRes] = await Promise.all([
      client
        .from('expense_requests')
        .select('*')
        .eq('school_id', sid)
        .order('created_at', { ascending: false }),
      client.from('departments').select('id, code, name').eq('school_id', sid),
      client.from('budgets').select('id, cost_category').eq('school_id', sid),
      client.from('vendors').select('id, name').eq('school_id', sid),
    ]);

    if (erRes.error) throw new Error(`Failed to load expense requests: ${erRes.error.message}`);

    const deptById = new Map((deptRes.data ?? []).map((d) => [d.id, d]));
    const budgetById = new Map((bdgRes.data ?? []).map((b) => [b.id, b]));
    const vendorById = new Map((vndRes.data ?? []).map((v) => [v.id, v]));

    return (erRes.data ?? []).map((row) => {
      const dept = deptById.get(row.department_id);
      const bdg = budgetById.get(row.budget_id);
      const vnd = row.vendor_id ? vendorById.get(row.vendor_id) : undefined;
      return {
        id: row.id,
        schoolId: row.school_id,
        departmentId: row.department_id,
        departmentCode: dept?.code ?? 'DEPT',
        departmentName: dept?.name ?? 'Department',
        budgetId: row.budget_id,
        costCategory: bdg?.cost_category ?? 'General',
        vendorId: row.vendor_id,
        vendorName: vnd?.name ?? null,
        title: row.title,
        amount: fromPaise(toPaise(row.amount)),
        requiredDate: row.required_date,
        budgetCheckStatus: row.budget_check_status,
        status: row.status,
        requestedBy: row.requested_by,
        approvedBy: row.approved_by,
        approvedAt: row.approved_at,
        createdAt: row.created_at,
      };
    });
  },

  async createExpenseRequest(
    input: {
      departmentId: string;
      budgetId: string;
      vendorId?: string | null;
      title: string;
      amount: number;
      requiredDate: string;
      budgetCheckStatus: 'within_budget' | 'near_threshold' | 'over_budget';
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    const cleanAmount = fromPaise(toPaise(input.amount));

    if (USE_MOCKS) {
      const dept = mockOpsState.departments.find((d) => d.id === input.departmentId);
      const bdg = mockOpsState.budgets.find((b) => b.id === input.budgetId);
      mockOpsState.expenseRequests.unshift({
        id: `exp-${Date.now()}`,
        schoolId: sid,
        departmentId: input.departmentId,
        departmentCode: dept?.code ?? 'DEPT',
        departmentName: dept?.name ?? 'Department',
        budgetId: input.budgetId,
        costCategory: bdg?.costCategory ?? 'General',
        vendorId: input.vendorId ?? null,
        vendorName: null,
        title: input.title,
        amount: cleanAmount,
        requiredDate: input.requiredDate,
        budgetCheckStatus: input.budgetCheckStatus,
        status: 'submitted',
        requestedBy: actor.userName,
        approvedBy: null,
        approvedAt: null,
        createdAt: new Date().toISOString(),
      });
      return;
    }

    const client = getSupabaseClient();
    const [ayId, actorUid] = await Promise.all([
      resolveCurrentAcademicYearId(client, sid),
      resolvePublicUserId(client, sid, actor),
    ]);

    const { data, error } = await client
      .from('expense_requests')
      .insert({
        school_id: sid,
        academic_year_id: ayId,
        department_id: input.departmentId,
        budget_id: input.budgetId,
        vendor_id: input.vendorId || null,
        title: input.title.trim(),
        amount: cleanAmount,
        required_date: input.requiredDate,
        budget_check_status: input.budgetCheckStatus,
        status: 'submitted',
        requested_by: actorUid,
      })
      .select('id')
      .single();

    if (error) throw new Error(`Failed to submit expense request: ${error.message}`);

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: 'EXPENSE_REQUEST_SUBMITTED',
      entity_type: 'expense_request',
      entity_id: data.id,
      after_state: {
        title: input.title,
        amount: cleanAmount,
        budget_check_status: input.budgetCheckStatus,
      },
    });
  },

  async decideExpenseRequest(
    req: ExpenseRequestItem,
    action: 'approve' | 'reject',
    note: string,
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    const now = new Date().toISOString();

    if (USE_MOCKS) {
      const target = mockOpsState.expenseRequests.find((r) => r.id === req.id);
      if (target) {
        target.status = action === 'approve' ? 'approved' : 'rejected';
        target.approvedBy = actor.userName;
        target.approvedAt = now;
      }
      if (action === 'approve') {
        mockOpsState.commitments.unshift({
          id: `cmt-${Date.now()}`,
          schoolId: sid,
          budgetId: req.budgetId,
          departmentCode: req.departmentCode,
          costCategory: req.costCategory,
          referenceType: 'expense_request',
          referenceNumber: req.title.slice(0, 14),
          poNumber: null,
          amount: req.amount,
          status: 'open',
          createdAt: now,
        });
        const bdg = mockOpsState.budgets.find((b) => b.id === req.budgetId);
        if (bdg) {
          bdg.openCommitments = addMoney(bdg.openCommitments, req.amount);
          bdg.availableAmount = subtractMoney(
            bdg.approvedAmount,
            addMoney(bdg.actualSpend, bdg.openCommitments)
          );
        }
      }
      return;
    }

    const client = getSupabaseClient();
    const actorUid = await resolvePublicUserId(client, sid, actor);
    const nextStatus = action === 'approve' ? 'approved' : 'rejected';

    const { error } = await client
      .from('expense_requests')
      .update({
        status: nextStatus,
        approved_by: actorUid,
        approved_at: now,
      })
      .eq('id', req.id)
      .eq('school_id', sid);

    if (error) throw new Error(`Failed to ${action} expense request: ${error.message}`);

    if (action === 'approve') {
      const { error: cmtErr } = await client.from('budget_commitments').insert({
        school_id: sid,
        budget_id: req.budgetId,
        source_type: 'expense_request',
        source_id: req.id,
        committed_amount: req.amount,
        status: 'open',
      });
      if (cmtErr) throw new Error(`Failed to lock budget commitment: ${cmtErr.message}`);
    }

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: action === 'approve' ? 'EXPENSE_REQUEST_APPROVED' : 'EXPENSE_REQUEST_REJECTED',
      entity_type: 'expense_request',
      entity_id: req.id,
      reason: note.trim() || null,
      after_state: { status: nextStatus, amount: req.amount, title: req.title },
    });
  },

  async markExpenseRequestPaid(
    req: ExpenseRequestItem,
    paymentRef: string,
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    const ref = paymentRef.trim() || `EXP-DEMO-${Date.now().toString().slice(-5)}`;

    if (USE_MOCKS) {
      const target = mockOpsState.expenseRequests.find((r) => r.id === req.id);
      if (target) target.status = 'paid';
      const cmt = mockOpsState.commitments.find(
        (c) => c.referenceType === 'expense_request' && c.budgetId === req.budgetId && c.status === 'open'
      );
      if (cmt) cmt.status = 'converted_to_actual';
      const bdg = mockOpsState.budgets.find((b) => b.id === req.budgetId);
      if (bdg) {
        bdg.openCommitments = Math.max(0, subtractMoney(bdg.openCommitments, req.amount));
        bdg.actualSpend = addMoney(bdg.actualSpend, req.amount);
        bdg.availableAmount = subtractMoney(
          bdg.approvedAmount,
          addMoney(bdg.actualSpend, bdg.openCommitments)
        );
      }
      return;
    }

    const client = getSupabaseClient();
    const actorUid = await resolvePublicUserId(client, sid, actor);
    const { error } = await client
      .from('expense_requests')
      .update({ status: 'paid' })
      .eq('id', req.id)
      .eq('school_id', sid);

    if (error) throw new Error(`Failed to record expense payment: ${error.message}`);

    await client
      .from('budget_commitments')
      .update({ status: 'converted_to_actual', updated_at: new Date().toISOString() })
      .eq('school_id', sid)
      .eq('source_type', 'expense_request')
      .eq('source_id', req.id)
      .eq('status', 'open');

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: 'EXPENSE_MARKED_PAID_DEMO',
      entity_type: 'expense_request',
      entity_id: req.id,
      reason: `Payment ref: ${ref}`,
      after_state: { status: 'paid', amount: req.amount, mock_payment_ref: ref },
    });
  },

  async getProcurementAndInventory(schoolId?: string): Promise<{
    purchaseRequests: PurchaseRequestItem[];
    purchaseOrders: PurchaseOrderItem[];
    goodsReceipts: GoodsReceiptItem[];
    inventory: InventoryStockItem[];
  }> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return {
        purchaseRequests: structuredClone(mockOpsState.purchaseRequests),
        purchaseOrders: structuredClone(mockOpsState.purchaseOrders),
        goodsReceipts: structuredClone(mockOpsState.goodsReceipts),
        inventory: structuredClone(mockOpsState.inventory),
      };
    }

    const client = getSupabaseClient();
    const [prRes, poRes, grnRes, itemsRes, balRes, vndRes, deptRes] = await Promise.all([
      client
        .from('purchase_requests')
        .select('*')
        .eq('school_id', sid)
        .order('created_at', { ascending: false }),
      client
        .from('purchase_orders')
        .select('*')
        .eq('school_id', sid)
        .order('created_at', { ascending: false }),
      client
        .from('goods_receipts')
        .select('*')
        .eq('school_id', sid)
        .order('received_date', { ascending: false }),
      client.from('inventory_items').select('*').eq('school_id', sid),
      client.from('inventory_balances').select('*'),
      client.from('vendors').select('id, vendor_code, name').eq('school_id', sid),
      client.from('departments').select('id, code').eq('school_id', sid),
    ]);

    if (prRes.error) throw new Error(`Failed to load purchase requests: ${prRes.error.message}`);
    if (poRes.error) throw new Error(`Failed to load purchase orders: ${poRes.error.message}`);
    if (grnRes.error) throw new Error(`Failed to load goods receipts: ${grnRes.error.message}`);
    if (itemsRes.error) throw new Error(`Failed to load inventory items: ${itemsRes.error.message}`);

    const vendorById = new Map((vndRes.data ?? []).map((v) => [v.id, v]));
    const deptById = new Map(
      (deptRes.data ?? []).map((d) => [d.id, (d as { id: string; code: string }).code])
    );
    const balByItemId = new Map<string, number>();
    for (const b of balRes.data ?? []) {
      balByItemId.set(
        b.item_id,
        (balByItemId.get(b.item_id) ?? 0) + Number(b.quantity_on_hand ?? 0)
      );
    }

    const prNumById = new Map<string, string>();
    const purchaseRequests: PurchaseRequestItem[] = (prRes.data ?? []).map((raw) => {
      const r = raw as unknown as {
        id: string;
        school_id: string;
        pr_number: string;
        department_id: string;
        justification: string;
        estimated_total: number;
        status: string;
        budget_check_status: string;
        rejection_reason?: string | null;
        required_by?: string | null;
        priority?: string | null;
        created_at: string;
      };
      prNumById.set(r.id, r.pr_number);
      return {
        id: r.id,
        schoolId: r.school_id,
        referenceNumber: r.pr_number,
        departmentId: r.department_id,
        departmentCode: deptById.get(r.department_id) ?? 'DEPT',
        costCategory: 'Procurement',
        requestedBy: 'Requester',
        description: r.justification,
        amount: fromPaise(toPaise(r.estimated_total)),
        status: r.status,
        approvalRoute: r.budget_check_status,
        rejectionReason: r.rejection_reason ?? null,
        requiredBy: r.required_by ?? null,
        priority: r.priority ?? null,
        createdAt: r.created_at,
      };
    });

    const poNumById = new Map<string, string>();
    const purchaseOrders: PurchaseOrderItem[] = (poRes.data ?? []).map((raw) => {
      const o = raw as unknown as {
        id: string;
        school_id: string;
        po_number: string;
        pr_id?: string | null;
        vendor_id: string;
        department_id: string;
        total_amount: number;
        status: string;
        approved_by: string | null;
        approved_at: string | null;
        created_at: string;
      };
      poNumById.set(o.id, o.po_number);
      const vnd = vendorById.get(o.vendor_id);
      return {
        id: o.id,
        schoolId: o.school_id,
        poNumber: o.po_number,
        prId: o.pr_id ?? null,
        prNumber: (o.pr_id && prNumById.get(o.pr_id)) || null,
        vendorId: o.vendor_id,
        vendorCode: vnd?.vendor_code ?? '—',
        vendorName: vnd?.name ?? 'Vendor',
        departmentId: o.department_id,
        departmentCode: deptById.get(o.department_id) ?? 'DEPT',
        totalAmount: fromPaise(toPaise(o.total_amount)),
        orderedQty: 0,
        status: o.status,
        approvedBy: o.approved_by,
        approvedAt: o.approved_at,
        createdAt: o.created_at,
      };
    });

    const goodsReceipts: GoodsReceiptItem[] = (grnRes.data ?? []).map((raw) => {
      const g = raw as unknown as {
        id: string;
        school_id: string;
        grn_number: string;
        po_id?: string | null;
        received_date: string;
        status: string;
      };
      return {
        id: g.id,
        schoolId: g.school_id,
        grnNumber: g.grn_number,
        poNumber: (g.po_id && poNumById.get(g.po_id)) || '—',
        itemCode: '—',
        receivedQty: 0,
        receivedDate: g.received_date,
        receivedBy: 'Storekeeper',
        status: g.status,
      };
    });

    const inventory: InventoryStockItem[] = (itemsRes.data ?? []).map((raw) => {
      const item = raw as unknown as {
        id: string;
        school_id: string;
        item_code: string;
        name: string;
        category: string;
        unit: string;
        reorder_level: number;
        weighted_avg_cost: number;
      };
      const qty = balByItemId.get(item.id) ?? 0;
      const threshold = Number(item.reorder_level ?? 0);
      return {
        id: item.id,
        schoolId: item.school_id,
        itemCode: item.item_code,
        name: item.name,
        category: item.category ?? 'General',
        unit: item.unit,
        reorderThreshold: threshold,
        unitCost: fromPaise(toPaise(item.weighted_avg_cost)),
        quantityOnHand: qty,
        isLowStock: qty <= threshold,
        lastUpdatedAt: null,
      };
    });

    return { purchaseRequests, purchaseOrders, goodsReceipts, inventory };
  },

  async decidePurchaseRequest(
    prId: string,
    action: 'approve' | 'reject',
    reason: string,
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    const now = new Date().toISOString();
    if (USE_MOCKS) {
      const target = mockOpsState.purchaseRequests.find((p) => p.id === prId);
      if (target) {
        target.status = action === 'approve' ? 'approved' : 'rejected';
        target.rejectionReason = action === 'reject' ? reason : null;
      }
      return;
    }

    const client = getSupabaseClient();
    const actorUid = await resolvePublicUserId(client, sid, actor);
    const nextStatus = action === 'approve' ? 'approved' : 'rejected';
    const { error } = await client
      .from('purchase_requests')
      .update({
        status: nextStatus,
        approved_by: actorUid,
        approved_at: now,
        rejection_reason: action === 'reject' ? reason.trim() || 'Rejected by reviewer' : null,
      })
      .eq('id', prId)
      .eq('school_id', sid);

    if (error) throw new Error(`Failed to ${action} purchase request: ${error.message}`);

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: action === 'approve' ? 'PR_APPROVED' : 'PR_REJECTED',
      entity_type: 'purchase_request',
      entity_id: prId,
      reason: reason.trim() || null,
      after_state: { status: nextStatus },
    });
  },

  async getQuotationsForPr(prId: string, schoolId?: string): Promise<VendorQuotationItem[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return mockOpsState.vendorQuotations.filter((q) => q.prId === prId);
    }

    const client = getSupabaseClient();
    const [qRes, vRes] = await Promise.all([
      client
        .from('vendor_quotations')
        .select('*')
        .eq('school_id', sid)
        .eq('pr_id', prId),
      client.from('vendors').select('id, vendor_code, name').eq('school_id', sid),
    ]);
    if (qRes.error) throw new Error(`Failed to load quotations: ${qRes.error.message}`);
    const vendorById = new Map((vRes.data ?? []).map((v) => [v.id, v]));

    return (qRes.data ?? []).map((q) => {
      const vnd = vendorById.get(q.vendor_id);
      return {
        id: q.id,
        schoolId: q.school_id,
        prId: q.pr_id,
        vendorId: q.vendor_id,
        vendorCode: vnd?.vendor_code ?? 'VENDOR',
        vendorName: vnd?.name ?? 'Vendor',
        quotedSubtotal: fromPaise(toPaise(q.quoted_subtotal)),
        taxAmount: fromPaise(toPaise(q.tax_amount)),
        quotedTotal: fromPaise(toPaise(q.quoted_total)),
        deliveryDays: Number(q.delivery_days ?? 0),
        notes: q.notes,
        isSelected: Boolean(q.is_selected),
        selectionReason: q.selection_reason,
      };
    });
  },

  async addVendorQuotation(
    input: {
      prId: string;
      vendorId: string;
      quotedSubtotal: number;
      taxAmount: number;
      deliveryDays: number;
      notes?: string;
    },
    _actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    const subtotal = fromPaise(toPaise(input.quotedSubtotal));
    const tax = fromPaise(toPaise(input.taxAmount));
    const total = addMoney(subtotal, tax);

    if (USE_MOCKS) {
      const vnd = mockOpsState.vendors.find((v) => v.id === input.vendorId);
      mockOpsState.vendorQuotations.push({
        id: `qt-${Date.now()}`,
        schoolId: sid,
        prId: input.prId,
        vendorId: input.vendorId,
        vendorCode: vnd?.vendorCode ?? 'VND',
        vendorName: vnd?.name ?? 'Vendor',
        quotedSubtotal: subtotal,
        taxAmount: tax,
        quotedTotal: total,
        deliveryDays: Math.max(0, Math.round(input.deliveryDays)),
        notes: input.notes?.trim() || null,
        isSelected: false,
        selectionReason: null,
      });
      return;
    }

    const client = getSupabaseClient();
    const { error } = await client.from('vendor_quotations').insert({
      school_id: sid,
      pr_id: input.prId,
      vendor_id: input.vendorId,
      quoted_subtotal: subtotal,
      tax_amount: tax,
      quoted_total: total,
      delivery_days: Math.max(0, Math.round(input.deliveryDays)),
      notes: input.notes?.trim() || null,
      is_selected: false,
    });
    if (error) throw new Error(`Failed to add quotation: ${error.message}`);
  },

  async selectQuotationAndCreatePo(
    input: {
      pr: PurchaseRequestItem;
      quotation: VendorQuotationItem;
      selectionReason: string;
      expectedDelivery: string;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ poNumber: string }> {
    const sid = resolveSchool(schoolId);
    if (input.pr.status !== 'approved') {
      throw new Error('Only an approved Purchase Request can proceed to Purchase Order creation.');
    }
    if (!input.selectionReason.trim()) {
      throw new Error('Provide a selection reason before creating a Purchase Order.');
    }
    const poNumber = `PO-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;

    if (USE_MOCKS) {
      for (const q of mockOpsState.vendorQuotations) {
        if (q.prId === input.pr.id) {
          q.isSelected = q.id === input.quotation.id;
          q.selectionReason = q.isSelected ? input.selectionReason : null;
        }
      }
      mockOpsState.purchaseOrders.unshift({
        id: `po-${Date.now()}`,
        schoolId: sid,
        poNumber,
        prId: input.pr.id,
        prNumber: input.pr.referenceNumber,
        vendorId: input.quotation.vendorId,
        vendorCode: input.quotation.vendorCode,
        vendorName: input.quotation.vendorName,
        departmentCode: input.pr.departmentCode,
        totalAmount: input.quotation.quotedTotal,
        orderedQty: 1,
        status: 'pending_approval',
        approvedBy: null,
        approvedAt: null,
        createdAt: new Date().toISOString(),
      });
      return { poNumber };
    }

    const client = getSupabaseClient();
    const [ayId, actorUid] = await Promise.all([
      resolveCurrentAcademicYearId(client, sid),
      resolvePublicUserId(client, sid, actor),
    ]);

    let deptId = input.pr.departmentId;
    if (!deptId) {
      const { data: deptRow } = await client
        .from('departments')
        .select('id')
        .eq('school_id', sid)
        .limit(1)
        .maybeSingle();
      deptId = deptRow?.id;
    }
    if (!deptId) throw new Error('Department record required to create Purchase Order.');

    await client
      .from('vendor_quotations')
      .update({ is_selected: false, selection_reason: null })
      .eq('school_id', sid)
      .eq('pr_id', input.pr.id);

    const { error: qtErr } = await client
      .from('vendor_quotations')
      .update({
        is_selected: true,
        selection_reason: input.selectionReason.trim(),
        selected_by: actorUid,
      })
      .eq('id', input.quotation.id);
    if (qtErr) throw new Error(`Failed to select quotation: ${qtErr.message}`);

    const { data: poData, error: poErr } = await client
      .from('purchase_orders')
      .insert({
        school_id: sid,
        academic_year_id: ayId,
        po_number: poNumber,
        pr_id: input.pr.id,
        quotation_id: input.quotation.id,
        vendor_id: input.quotation.vendorId,
        department_id: deptId,
        order_date: new Date().toISOString().slice(0, 10),
        expected_delivery: input.expectedDelivery,
        subtotal_amount: input.quotation.quotedSubtotal,
        tax_amount: input.quotation.taxAmount,
        total_amount: input.quotation.quotedTotal,
        status: 'pending_approval',
      })
      .select('id')
      .single();
    if (poErr) throw new Error(`Failed to create Purchase Order: ${poErr.message}`);

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: 'PO_CREATED_FROM_QUOTATION',
      entity_type: 'purchase_order',
      entity_id: poData.id,
      reason: input.selectionReason.trim(),
      after_state: {
        po_number: poNumber,
        pr_number: input.pr.referenceNumber,
        vendor: input.quotation.vendorCode,
        total_amount: input.quotation.quotedTotal,
      },
    });

    return { poNumber };
  },

  async postItemizedGrn(
    input: {
      poId: string;
      itemId: string;
      receivedQty: number;
      acceptedQty: number;
      rejectedQty: number;
      grnReference?: string;
      notes?: string;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ grnNumber: string }> {
    const sid = resolveSchool(schoolId);
    if (input.receivedQty <= 0) throw new Error('Received quantity must be greater than zero.');
    if (input.acceptedQty < 0 || input.rejectedQty < 0) {
      throw new Error('Accepted and rejected quantities cannot be negative.');
    }
    if (input.acceptedQty + input.rejectedQty > input.receivedQty) {
      throw new Error('Accepted + rejected quantity cannot exceed received quantity.');
    }

    const grnNumber = input.grnReference?.trim() || `GRN-${Date.now().toString().slice(-6)}`;
    const idempKey = `grn-${sid}-${input.poId}-${grnNumber.toUpperCase()}`;

    if (USE_MOCKS) {
      if (mockOpsState.goodsReceipts.some((g) => g.grnNumber === grnNumber)) {
        throw new Error(`Duplicate GRN blocked (${grnNumber} already posted).`);
      }
      const item = mockOpsState.inventory.find((i) => i.id === input.itemId);
      const po = mockOpsState.purchaseOrders.find((p) => p.id === input.poId);
      if (item && input.acceptedQty > 0) {
        item.quantityOnHand += input.acceptedQty;
        item.isLowStock = item.quantityOnHand <= item.reorderThreshold;
        mockOpsState.stockTransactions.unshift({
          id: `st-${Date.now()}`,
          schoolId: sid,
          itemId: item.id,
          itemCode: item.itemCode,
          itemName: item.name,
          unit: item.unit,
          locationName: 'Main Campus Store',
          txnType: 'grn_receipt',
          quantityDelta: input.acceptedQty,
          unitCost: item.unitCost,
          referenceType: 'goods_receipt',
          referenceId: grnNumber,
          notes: input.notes?.trim() || `Accepted ${input.acceptedQty}, Rejected ${input.rejectedQty}`,
          createdAt: new Date().toISOString(),
        });
      }
      mockOpsState.goodsReceipts.unshift({
        id: `grn-${Date.now()}`,
        schoolId: sid,
        grnNumber,
        poNumber: po?.poNumber ?? '—',
        itemCode: item?.itemCode ?? '—',
        receivedQty: input.acceptedQty,
        receivedDate: new Date().toISOString().slice(0, 10),
        receivedBy: actor.userName,
        status: 'posted',
      });
      return { grnNumber };
    }

    const client = getSupabaseClient();
    const { data: existingGrn } = await client
      .from('goods_receipts')
      .select('id, grn_number')
      .eq('idempotency_key', idempKey)
      .maybeSingle();
    if (existingGrn?.id) {
      throw new Error(`Duplicate GRN blocked: ${existingGrn.grn_number} has already been posted.`);
    }

    const [actorUid, locationId, itemRes] = await Promise.all([
      resolvePublicUserId(client, sid, actor),
      resolveDefaultLocationId(client, sid),
      client
        .from('inventory_items')
        .select('id, item_code, weighted_avg_cost')
        .eq('id', input.itemId)
        .single(),
    ]);

    if (itemRes.error || !itemRes.data) {
      throw new Error('Selected inventory item could not be found.');
    }

    const unitCost = fromPaise(toPaise(itemRes.data.weighted_avg_cost ?? 0));
    const acceptedVal = fromPaise(toPaise(unitCost * input.acceptedQty));

    const { data: grnRow, error: grnErr } = await client
      .from('goods_receipts')
      .insert({
        school_id: sid,
        grn_number: grnNumber,
        po_id: input.poId,
        location_id: locationId,
        received_date: new Date().toISOString().slice(0, 10),
        idempotency_key: idempKey,
        status: 'posted',
        received_by: actorUid,
        notes: input.notes?.trim() || `Received ${input.receivedQty}, Accepted ${input.acceptedQty}, Rejected ${input.rejectedQty}`,
        accepted_total_value: acceptedVal,
      })
      .select('id')
      .single();

    if (grnErr) throw new Error(`Failed to post GRN: ${grnErr.message}`);

    if (input.acceptedQty > 0) {
      const { data: existingBal } = await client
        .from('inventory_balances')
        .select('quantity_on_hand')
        .eq('item_id', input.itemId)
        .eq('location_id', locationId)
        .maybeSingle();

      if (existingBal) {
        const nextQty = Number(existingBal.quantity_on_hand ?? 0) + input.acceptedQty;
        const { error: balErr } = await client
          .from('inventory_balances')
          .update({ quantity_on_hand: nextQty })
          .eq('item_id', input.itemId)
          .eq('location_id', locationId);
        if (balErr) throw new Error(`Failed to update inventory balance: ${balErr.message}`);
      } else {
        const { error: balInsErr } = await client.from('inventory_balances').insert({
          item_id: input.itemId,
          location_id: locationId,
          quantity_on_hand: input.acceptedQty,
        });
        if (balInsErr) throw new Error(`Failed to initialize inventory balance: ${balInsErr.message}`);
      }

      const { error: stErr } = await client.from('stock_transactions').insert({
        school_id: sid,
        item_id: input.itemId,
        location_id: locationId,
        txn_type: 'grn_receipt',
        quantity_delta: input.acceptedQty,
        unit_cost: unitCost,
        reference_type: 'goods_receipt',
        reference_id: grnRow.id,
        idempotency_key: `${idempKey}-st`,
        performed_by: actorUid,
        notes: input.notes?.trim() || `GRN ${grnNumber}: +${input.acceptedQty} accepted (${input.rejectedQty} rejected)`,
      });
      if (stErr) throw new Error(`Failed to record stock ledger entry: ${stErr.message}`);
    }

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: 'GRN_POSTED_ITEMIZED',
      entity_type: 'goods_receipt',
      entity_id: grnRow.id,
      after_state: {
        grn_number: grnNumber,
        item_code: itemRes.data.item_code,
        received_qty: input.receivedQty,
        accepted_qty: input.acceptedQty,
        rejected_qty: input.rejectedQty,
      },
    });

    return { grnNumber };
  },

  async getStockTransactions(schoolId?: string): Promise<StockTransactionItem[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return structuredClone(mockOpsState.stockTransactions);
    }

    const client = getSupabaseClient();
    const [stRes, itemsRes, locRes] = await Promise.all([
      client
        .from('stock_transactions')
        .select('*')
        .eq('school_id', sid)
        .order('created_at', { ascending: false })
        .limit(100),
      client.from('inventory_items').select('id, item_code, name, unit').eq('school_id', sid),
      client.from('storage_locations').select('id, name').eq('school_id', sid),
    ]);

    if (stRes.error) throw new Error(`Failed to load stock ledger: ${stRes.error.message}`);

    const itemById = new Map((itemsRes.data ?? []).map((i) => [i.id, i]));
    const locById = new Map((locRes.data ?? []).map((l) => [l.id, l.name]));

    return (stRes.data ?? []).map((row) => {
      const itm = itemById.get(row.item_id);
      return {
        id: row.id,
        schoolId: row.school_id,
        itemId: row.item_id,
        itemCode: itm?.item_code ?? 'ITEM',
        itemName: itm?.name ?? 'Inventory Item',
        unit: itm?.unit ?? 'units',
        locationName: locById.get(row.location_id) ?? 'Main Store',
        txnType: row.txn_type,
        quantityDelta: Number(row.quantity_delta),
        unitCost: fromPaise(toPaise(row.unit_cost)),
        referenceType: row.reference_type,
        referenceId: row.reference_id,
        notes: row.notes,
        createdAt: row.created_at,
      };
    });
  },

  async adjustStockBalance(
    input: {
      itemId: string;
      txnType: 'issue' | 'adjustment_in' | 'adjustment_out';
      quantity: number;
      notes: string;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    if (input.quantity <= 0) throw new Error('Quantity must be greater than zero.');
    const delta = input.txnType === 'adjustment_in' ? input.quantity : -input.quantity;

    if (USE_MOCKS) {
      const item = mockOpsState.inventory.find((i) => i.id === input.itemId);
      if (!item) throw new Error('Item not found.');
      if (item.quantityOnHand + delta < 0) {
        throw new Error(`Insufficient stock: only ${item.quantityOnHand} ${item.unit} available.`);
      }
      item.quantityOnHand += delta;
      item.isLowStock = item.quantityOnHand <= item.reorderThreshold;
      mockOpsState.stockTransactions.unshift({
        id: `st-${Date.now()}`,
        schoolId: sid,
        itemId: item.id,
        itemCode: item.itemCode,
        itemName: item.name,
        unit: item.unit,
        locationName: 'Main Campus Store',
        txnType: input.txnType,
        quantityDelta: delta,
        unitCost: item.unitCost,
        referenceType: 'stock_adjustment',
        referenceId: crypto.randomUUID(),
        notes: input.notes,
        createdAt: new Date().toISOString(),
      });
      return;
    }

    const client = getSupabaseClient();
    const [actorUid, locationId, itemRes] = await Promise.all([
      resolvePublicUserId(client, sid, actor),
      resolveDefaultLocationId(client, sid),
      client
        .from('inventory_items')
        .select('id, item_code, weighted_avg_cost, unit')
        .eq('id', input.itemId)
        .single(),
    ]);

    if (itemRes.error || !itemRes.data) throw new Error('Inventory item not found.');

    const { data: balRow } = await client
      .from('inventory_balances')
      .select('quantity_on_hand')
      .eq('item_id', input.itemId)
      .eq('location_id', locationId)
      .maybeSingle();

    const currentQty = Number(balRow?.quantity_on_hand ?? 0);
    const nextQty = currentQty + delta;
    if (nextQty < 0) {
      throw new Error(`Insufficient stock: only ${currentQty} ${itemRes.data.unit} on hand.`);
    }

    if (balRow) {
      const { error } = await client
        .from('inventory_balances')
        .update({ quantity_on_hand: nextQty })
        .eq('item_id', input.itemId)
        .eq('location_id', locationId);
      if (error) throw new Error(`Failed to update balance: ${error.message}`);
    } else {
      const { error } = await client.from('inventory_balances').insert({
        item_id: input.itemId,
        location_id: locationId,
        quantity_on_hand: nextQty,
      });
      if (error) throw new Error(`Failed to create balance: ${error.message}`);
    }

    const refId = crypto.randomUUID();
    const { error: stErr } = await client.from('stock_transactions').insert({
      school_id: sid,
      item_id: input.itemId,
      location_id: locationId,
      txn_type: input.txnType,
      quantity_delta: delta,
      unit_cost: fromPaise(toPaise(itemRes.data.weighted_avg_cost ?? 0)),
      reference_type: 'manual_adjustment',
      reference_id: refId,
      performed_by: actorUid,
      notes: input.notes.trim() || `${input.txnType} (${delta})`,
    });
    if (stErr) throw new Error(`Failed to log stock transaction: ${stErr.message}`);
  },

  async triggerWf05Event(
    eventType: Wf05EventType,
    eventPayload: Record<string, unknown>,
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ runId: string; batchId: string }> {
    const sid = resolveSchool(schoolId);
    const body = {
      school_id: sid,
      event_type: eventType,
      payload: eventPayload,
    };

    if (USE_MOCKS) {
      return createMockBridgeRun('WF05', body, actor, sid, () => {
        if (eventType === 'PR_SUBMITTED') {
          const amt = Number(eventPayload.amount ?? 0);
          const refNo = String(
            eventPayload.reference_number || `PR-2026-${Date.now().toString().slice(-3)}`
          );
          const dept = String(eventPayload.department_code || 'ACAD-LAB');
          const cat = String(eventPayload.cost_category || 'Equipment & Consumables');
          const route =
            amt >= 50_000
              ? 'Principal + Finance Dual Sign-off (>= ₹50,000.00)'
              : 'Finance Manager Review (< ₹50,000.00)';
          mockOpsState.purchaseRequests.unshift({
            id: `pr-${Date.now()}`,
            schoolId: sid,
            referenceNumber: refNo,
            departmentCode: dept,
            costCategory: cat,
            requestedBy: actor.userName,
            description: String(eventPayload.description || 'Submitted via SchoolOS'),
            amount: fromPaise(toPaise(amt)),
            status: amt >= 50_000 ? 'pending_principal_approval' : 'pending_finance_approval',
            approvalRoute: route,
            createdAt: new Date().toISOString(),
          });
          return {
            summary: `PR ${refNo} routed to: ${route}`,
            event_type: eventType,
            approval_route: route,
          };
        }

        if (eventType === 'PO_APPROVED') {
          const poNo = String(eventPayload.po_number || '');
          const po = mockOpsState.purchaseOrders.find((o) => o.poNumber === poNo);
          if (po) {
            po.status = 'approved';
            po.approvedBy = actor.userName;
            po.approvedAt = new Date().toISOString();
          }
          return {
            summary: `PO ${poNo} approved and budget commitment locked.`,
            event_type: eventType,
            po_number: poNo,
          };
        }

        if (eventType === 'GRN_POSTED') {
          const itemCode = String(eventPayload.item_code || '');
          const item = mockOpsState.inventory.find((i) => i.itemCode === itemCode);
          if (item) {
            item.quantityOnHand += 20;
            item.isLowStock = item.quantityOnHand <= item.reorderThreshold;
            item.lastUpdatedAt = new Date().toISOString();
          }
          return {
            summary: `GRN posted for ${itemCode}; stock threshold re-evaluated.`,
            event_type: eventType,
            item_code: itemCode,
          };
        }

        const reg = String(eventPayload.registration_number || '');
        mockOpsState.maintenanceRequests.unshift({
          id: `mnt-${Date.now()}`,
          schoolId: sid,
          vehicleId: null,
          registrationNumber: reg,
          issueCategory: String(eventPayload.issue_category || 'Mechanical'),
          description: String(eventPayload.description || ''),
          priority: (eventPayload.priority as MaintenanceRequestItem['priority']) || 'medium',
          estimatedCost: fromPaise(toPaise(Number(eventPayload.estimated_cost ?? 0))),
          status: 'open',
          reportedBy: actor.userName,
          createdAt: new Date().toISOString(),
        });
        return {
          summary: `Maintenance request logged for ${reg} and routed via WF05.`,
          event_type: eventType,
          registration_number: reg,
        };
      });
    }

    const res = await callWorkflowBridge('WF05', body);
    return { runId: res.run_id, batchId: res.batch_id };
  },

  // -------------------------------------------------------------------------
  // 7. Transport & Fleet Compliance (/transport)
  // -------------------------------------------------------------------------
  async getTransportFleet(schoolId?: string): Promise<{
    vehicles: VehicleItem[];
    maintenanceRequests: MaintenanceRequestItem[];
    maintenanceSchedules: MaintenanceScheduleItem[];
    fuelLogs: FuelLogItem[];
    campuses: CampusItem[];
  }> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return {
        vehicles: structuredClone(mockOpsState.vehicles),
        maintenanceRequests: structuredClone(mockOpsState.maintenanceRequests),
        maintenanceSchedules: [],
        fuelLogs: [],
        campuses: [
          { id: 'campus-main', schoolId: sid, code: 'MAIN', name: 'Main Campus' },
          { id: 'campus-west', schoolId: sid, code: 'WEST', name: 'West Campus' },
        ],
      };
    }

    const client = getSupabaseClient();
    const [vehRes, docRes, mntRes, schedRes, fuelRes, campusRes] = await Promise.all([
      client
        .from('vehicles')
        .select('*')
        .eq('school_id', sid)
        .order('registration_number', { ascending: true }),
      client.from('vehicle_documents').select('*').eq('school_id', sid),
      client
        .from('maintenance_requests')
        .select('*')
        .eq('school_id', sid)
        .order('created_at', { ascending: false }),
      client
        .from('maintenance_schedules')
        .select('*')
        .eq('school_id', sid)
        .order('due_date', { ascending: true }),
      client
        .from('fuel_logs')
        .select('*')
        .eq('school_id', sid)
        .order('fill_date', { ascending: false })
        .limit(100),
      client
        .from('campuses')
        .select('*')
        .eq('school_id', sid)
        .order('name', { ascending: true }),
    ]);

    if (vehRes.error) throw new Error(`Failed to load vehicles: ${vehRes.error.message}`);
    if (docRes.error) throw new Error(`Failed to load vehicle documents: ${docRes.error.message}`);
    if (mntRes.error) throw new Error(`Failed to load maintenance queue: ${mntRes.error.message}`);

    const campuses: CampusItem[] = (campusRes.data ?? []).map((c) => ({
      id: c.id,
      schoolId: c.school_id,
      code: c.code,
      name: c.name,
      address: c.address,
    }));
    const campusById = new Map(campuses.map((c) => [c.id, c.name]));

    const regByVehicleId = new Map(
      (vehRes.data ?? []).map((v) => [v.id, v.registration_number])
    );

    const docsByVehicle = new Map<string, VehicleDocItem[]>();
    for (const rawD of docRes.data ?? []) {
      const d = rawD as unknown as {
        id: string;
        vehicle_id: string;
        doc_type?: string;
        document_type?: string;
        reference_number?: string | null;
        document_number?: string | null;
        expiry_date: string;
      };
      const days = daysUntilDate(d.expiry_date);
      const item: VehicleDocItem = {
        id: d.id,
        vehicleId: d.vehicle_id,
        documentType: d.doc_type ?? d.document_type ?? 'document',
        documentNumber: d.reference_number ?? d.document_number ?? null,
        expiryDate: d.expiry_date,
        daysToExpiry: days,
        isExpiringSoon: days >= 0 && days <= 30,
        isExpired: days < 0,
      };
      const arr = docsByVehicle.get(d.vehicle_id) ?? [];
      arr.push(item);
      docsByVehicle.set(d.vehicle_id, arr);
    }

    const vehicles: VehicleItem[] = (vehRes.data ?? []).map((rawV) => {
      const v = rawV as unknown as {
        id: string;
        school_id: string;
        campus_id?: string | null;
        registration_number: string;
        vehicle_type: string;
        capacity: number;
        assigned_route: string | null;
        driver_name: string | null;
        odometer_km: number;
        last_service_date?: string | null;
        status: string;
      };
      const st = (v.status ?? 'available').toLowerCase();
      return {
        id: v.id,
        schoolId: v.school_id,
        campusId: v.campus_id ?? null,
        campusName: (v.campus_id && campusById.get(v.campus_id)) || null,
        registrationNumber: v.registration_number,
        vehicleType: v.vehicle_type ?? 'School Bus',
        capacity: Number(v.capacity ?? 40),
        routeName: v.assigned_route ?? 'Unassigned Route',
        driverName: v.driver_name ?? 'Unassigned',
        driverPhone: '—',
        odometerKm: Number(v.odometer_km ?? 0),
        lastServiceDate: v.last_service_date ?? null,
        status: st === 'maintenance' || st === 'inactive' ? st : 'available',
        documents: docsByVehicle.get(v.id) ?? [],
      };
    });

    const maintenanceRequests: MaintenanceRequestItem[] = (mntRes.data ?? []).map((rawM) => {
      const m = rawM as unknown as {
        id: string;
        school_id: string;
        vehicle_id: string | null;
        issue_category: string;
        description: string;
        priority: string;
        estimated_cost: number;
        estimated_downtime_hours?: number | null;
        actual_cost?: number | null;
        completed_at?: string | null;
        status: string;
        created_at: string;
      };
      const p = (m.priority ?? 'normal').toLowerCase();
      const mappedPriority: MaintenanceRequestItem['priority'] =
        p === 'low' || p === 'normal' || p === 'medium' || p === 'high' || p === 'critical'
          ? p
          : 'normal';
      return {
        id: m.id,
        schoolId: m.school_id,
        vehicleId: m.vehicle_id,
        registrationNumber: (m.vehicle_id && regByVehicleId.get(m.vehicle_id)) || 'Fleet Vehicle',
        issueCategory: m.issue_category,
        description: m.description,
        priority: mappedPriority,
        estimatedCost: fromPaise(toPaise(m.estimated_cost)),
        estimatedDowntimeHours:
          m.estimated_downtime_hours != null ? Number(m.estimated_downtime_hours) : null,
        actualCost: m.actual_cost != null ? fromPaise(toPaise(m.actual_cost)) : null,
        completedAt: m.completed_at ?? null,
        status: m.status,
        reportedBy: 'Transport Desk',
        createdAt: m.created_at,
      };
    });

    const maintenanceSchedules: MaintenanceScheduleItem[] = (schedRes.data ?? []).map((s) => ({
      id: s.id,
      vehicleId: s.vehicle_id,
      registrationNumber: regByVehicleId.get(s.vehicle_id) ?? 'Vehicle',
      serviceType: s.service_type,
      dueDate: s.due_date,
      dueOdometer: s.due_odometer,
      assignedVendor: s.assigned_vendor ?? null,
      estimatedCost: fromPaise(toPaise(s.estimated_cost)),
      status: s.status,
    }));

    const fuelLogs: FuelLogItem[] = (fuelRes.data ?? []).map((f) => ({
      id: f.id,
      vehicleId: f.vehicle_id,
      registrationNumber: regByVehicleId.get(f.vehicle_id) ?? 'Vehicle',
      fillDate: f.fill_date,
      litres: Number(f.litres ?? 0),
      cost: fromPaise(toPaise(f.cost)),
      odometerKm: Number(f.odometer_km ?? 0),
    }));

    return { vehicles, maintenanceRequests, maintenanceSchedules, fuelLogs, campuses };
  },

  async createVehicle(
    input: {
      campusId?: string | null;
      registrationNumber: string;
      vehicleType: string;
      capacity: number;
      routeName: string;
      driverName: string;
      odometerKm: number;
      status: 'available' | 'maintenance' | 'inactive';
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      mockOpsState.vehicles.push({
        id: `veh-${Date.now()}`,
        schoolId: sid,
        campusId: input.campusId ?? null,
        campusName: null,
        registrationNumber: input.registrationNumber,
        vehicleType: input.vehicleType,
        capacity: input.capacity,
        routeName: input.routeName,
        driverName: input.driverName,
        driverPhone: '—',
        odometerKm: input.odometerKm,
        status: input.status,
        documents: [],
      });
      return;
    }

    const client = getSupabaseClient();
    const actorUid = await resolvePublicUserId(client, sid, actor).catch(() =>
      toNullableUuid(actor.userId)
    );
    const { data, error } = await client
      .from('vehicles')
      .insert({
        school_id: sid,
        campus_id: input.campusId || null,
        registration_number: input.registrationNumber.trim().toUpperCase(),
        vehicle_type: input.vehicleType.trim(),
        capacity: Math.max(1, Math.round(input.capacity)),
        assigned_route: input.routeName.trim() || null,
        driver_name: input.driverName.trim() || null,
        odometer_km: Math.max(0, Math.round(input.odometerKm)),
        status: input.status,
      })
      .select('id')
      .single();

    if (error) throw new Error(`Failed to register vehicle: ${error.message}`);

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: 'VEHICLE_CREATED',
      entity_type: 'vehicle',
      entity_id: data.id,
      after_state: input as unknown as Record<string, unknown>,
    });
  },

  async updateVehicle(
    vehicleId: string,
    input: {
      campusId?: string | null;
      vehicleType?: string;
      capacity?: number;
      routeName: string;
      driverName: string;
      odometerKm: number;
      status: 'available' | 'maintenance' | 'inactive';
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      const target = mockOpsState.vehicles.find((v) => v.id === vehicleId);
      if (target) {
        if (input.campusId !== undefined) target.campusId = input.campusId;
        if (input.vehicleType) target.vehicleType = input.vehicleType;
        if (input.capacity !== undefined) target.capacity = input.capacity;
        target.routeName = input.routeName;
        target.driverName = input.driverName;
        target.odometerKm = input.odometerKm;
        target.status = input.status;
      }
      return;
    }

    const client = getSupabaseClient();
    const actorUid = await resolvePublicUserId(client, sid, actor).catch(() =>
      toNullableUuid(actor.userId)
    );
    const { error } = await client
      .from('vehicles')
      .update({
        ...(input.campusId !== undefined ? { campus_id: input.campusId || null } : {}),
        ...(input.vehicleType?.trim() ? { vehicle_type: input.vehicleType.trim() } : {}),
        ...(input.capacity !== undefined
          ? { capacity: Math.max(1, Math.round(input.capacity)) }
          : {}),
        assigned_route: input.routeName.trim() || null,
        driver_name: input.driverName.trim() || null,
        odometer_km: Math.max(0, Math.round(input.odometerKm)),
        status: input.status,
      })
      .eq('id', vehicleId)
      .eq('school_id', sid);

    if (error) throw new Error(`Failed to update vehicle: ${error.message}`);

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: 'VEHICLE_UPDATED',
      entity_type: 'vehicle',
      entity_id: vehicleId,
      after_state: input as unknown as Record<string, unknown>,
    });
  },

  async upsertVehicleDocument(
    input: {
      vehicleId: string;
      docType: 'insurance' | 'fitness' | 'permit' | 'pollution';
      referenceNumber: string;
      expiryDate: string;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ action: 'added' | 'renewed' }> {
    const sid = resolveSchool(schoolId);
    const refNo = input.referenceNumber.trim();
    if (!refNo) throw new Error('Document reference number is required.');

    if (USE_MOCKS) {
      const target = mockOpsState.vehicles.find((v) => v.id === input.vehicleId);
      if (target) {
        const existing = target.documents.find(
          (d) => d.documentType.toLowerCase() === input.docType
        );
        const days = daysUntilDate(input.expiryDate);
        if (existing) {
          existing.documentNumber = refNo;
          existing.expiryDate = input.expiryDate;
          existing.daysToExpiry = days;
          existing.isExpired = days < 0;
          existing.isExpiringSoon = days >= 0 && days <= 30;
          return { action: 'renewed' };
        }
        target.documents.push({
          id: `vdoc-${Date.now()}`,
          vehicleId: input.vehicleId,
          documentType: input.docType,
          documentNumber: refNo,
          expiryDate: input.expiryDate,
          daysToExpiry: days,
          isExpired: days < 0,
          isExpiringSoon: days >= 0 && days <= 30,
        });
      }
      return { action: 'added' };
    }

    const client = getSupabaseClient();
    const actorUid = await resolvePublicUserId(client, sid, actor).catch(() =>
      toNullableUuid(actor.userId)
    );

    const { data: existingDoc } = await client
      .from('vehicle_documents')
      .select('id')
      .eq('school_id', sid)
      .eq('vehicle_id', input.vehicleId)
      .eq('doc_type', input.docType)
      .maybeSingle();

    if (existingDoc?.id) {
      const { error } = await client
        .from('vehicle_documents')
        .update({
          reference_number: refNo,
          expiry_date: input.expiryDate,
        })
        .eq('id', existingDoc.id)
        .eq('school_id', sid);
      if (error) throw new Error(`Failed to renew document: ${error.message}`);

      await client.from('audit_logs').insert({
        school_id: sid,
        actor_user_id: actorUid,
        actor_type: 'user',
        action: 'VEHICLE_DOCUMENT_RENEWED',
        entity_type: 'vehicle_document',
        entity_id: existingDoc.id,
        after_state: input as unknown as Record<string, unknown>,
      });
      return { action: 'renewed' };
    }

    const { data: inserted, error } = await client
      .from('vehicle_documents')
      .insert({
        school_id: sid,
        vehicle_id: input.vehicleId,
        doc_type: input.docType,
        reference_number: refNo,
        expiry_date: input.expiryDate,
      })
      .select('id')
      .single();

    if (error) throw new Error(`Failed to add vehicle document: ${error.message}`);

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: 'VEHICLE_DOCUMENT_ADDED',
      entity_type: 'vehicle_document',
      entity_id: inserted.id,
      after_state: input as unknown as Record<string, unknown>,
    });
    return { action: 'added' };
  },

  async addFuelLog(
    input: {
      vehicleId: string;
      fillDate: string;
      litres: number;
      cost: number;
      odometerKm: number;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) return;

    const client = getSupabaseClient();
    const { data, error } = await client
      .from('fuel_logs')
      .insert({
        school_id: sid,
        vehicle_id: input.vehicleId,
        fill_date: input.fillDate,
        litres: input.litres,
        cost: fromPaise(toPaise(input.cost)),
        odometer_km: Math.round(input.odometerKm),
      })
      .select('id')
      .single();

    if (error) throw new Error(`Failed to save fuel log: ${error.message}`);

    await client
      .from('vehicles')
      .update({ odometer_km: Math.round(input.odometerKm) })
      .eq('id', input.vehicleId)
      .eq('school_id', sid)
      .lt('odometer_km', Math.round(input.odometerKm));

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: toNullableUuid(actor.userId),
      actor_type: 'user',
      action: 'FUEL_LOG_RECORDED',
      entity_type: 'fuel_log',
      entity_id: data.id,
      after_state: input as unknown as Record<string, unknown>,
    });
  },

  async addMaintenanceSchedule(
    input: {
      vehicleId: string;
      serviceType: string;
      dueDate: string;
      dueOdometer: number | null;
      assignedVendor?: string | null;
      estimatedCost: number;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) return;

    const client = getSupabaseClient();
    const actorUid = await resolvePublicUserId(client, sid, actor).catch(() =>
      toNullableUuid(actor.userId)
    );
    const { data, error } = await client
      .from('maintenance_schedules')
      .insert({
        school_id: sid,
        vehicle_id: input.vehicleId,
        service_type: input.serviceType.trim(),
        due_date: input.dueDate,
        due_odometer: input.dueOdometer,
        assigned_vendor: input.assignedVendor?.trim() || null,
        estimated_cost: fromPaise(toPaise(input.estimatedCost)),
        status: 'scheduled',
      })
      .select('id')
      .single();

    if (error) throw new Error(`Failed to schedule service: ${error.message}`);

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: 'MAINTENANCE_SCHEDULE_CREATED',
      entity_type: 'maintenance_schedule',
      entity_id: data.id,
      after_state: input as unknown as Record<string, unknown>,
    });
  },

  async markScheduleCompleted(
    scheduleId: string,
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) return;

    const client = getSupabaseClient();
    const actorUid = await resolvePublicUserId(client, sid, actor).catch(() =>
      toNullableUuid(actor.userId)
    );
    const { error } = await client
      .from('maintenance_schedules')
      .update({ status: 'completed' })
      .eq('id', scheduleId)
      .eq('school_id', sid);

    if (error) throw new Error(`Failed to mark schedule done: ${error.message}`);

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: actorUid,
      actor_type: 'user',
      action: 'MAINTENANCE_SCHEDULE_COMPLETED',
      entity_type: 'maintenance_schedule',
      entity_id: scheduleId,
      after_state: { status: 'completed' },
    });
  },

  async submitMaintenanceRequest(
    input: {
      vehicleId: string;
      registrationNumber: string;
      issueCategory: string;
      description: string;
      priority: 'low' | 'normal' | 'medium' | 'high' | 'critical';
      estimatedCost: number;
      estimatedDowntimeHours: number;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ requestId: string; wf05RunId: string | null; wf05Warning?: string }> {
    const sid = resolveSchool(schoolId);
    const catNorm = input.issueCategory.trim().toLowerCase();
    const descNorm = input.description.trim().toLowerCase();
    const cleanCost = fromPaise(toPaise(input.estimatedCost));
    const cleanDowntime = Math.max(0.5, Number(input.estimatedDowntimeHours || 4));

    if (USE_MOCKS) {
      const dup = mockOpsState.maintenanceRequests.find(
        (m) =>
          m.vehicleId === input.vehicleId &&
          ['submitted', 'approved', 'in_progress', 'open'].includes(m.status.toLowerCase()) &&
          (m.issueCategory.toLowerCase() === catNorm || m.description.toLowerCase() === descNorm)
      );
      if (dup) {
        throw new Error(
          `Duplicate blocked: an unresolved (${dup.status}) maintenance request already exists for ${input.registrationNumber} (${dup.issueCategory}).`
        );
      }
      const res = await this.triggerWf05Event(
        'MAINTENANCE_SUBMITTED',
        {
          vehicle_id: input.vehicleId,
          registration_number: input.registrationNumber,
          target_type: 'vehicle',
          issue_category: input.issueCategory.trim(),
          description: input.description.trim(),
          priority: input.priority,
          estimated_cost: cleanCost,
          estimated_downtime_hours: cleanDowntime,
          reported_by: toNullableUuid(actor.userId) ?? actor.userId,
        },
        actor,
        sid
      );
      return { requestId: `mnt-${Date.now()}`, wf05RunId: res.runId };
    }

    const client = getSupabaseClient();
    const { data: openRows } = await client
      .from('maintenance_requests')
      .select('id, issue_category, description, status')
      .eq('school_id', sid)
      .eq('vehicle_id', input.vehicleId)
      .in('status', ['submitted', 'approved', 'in_progress', 'open']);

    const duplicate = (openRows ?? []).find(
      (r) =>
        (r.issue_category ?? '').trim().toLowerCase() === catNorm ||
        (r.description ?? '').trim().toLowerCase() === descNorm
    );
    if (duplicate) {
      throw new Error(
        `Duplicate maintenance blocked: ${input.registrationNumber} already has an unresolved "${duplicate.issue_category}" request (${duplicate.status}).`
      );
    }

    const reportedById = await resolvePublicUserId(client, sid, actor);
    const { data: inserted, error } = await client
      .from('maintenance_requests')
      .insert({
        school_id: sid,
        target_type: 'vehicle',
        vehicle_id: input.vehicleId,
        issue_category: input.issueCategory.trim(),
        description: input.description.trim(),
        priority: input.priority,
        estimated_cost: cleanCost,
        estimated_downtime_hours: cleanDowntime,
        status: 'submitted',
        reported_by: reportedById,
      })
      .select('id')
      .single();

    if (error) throw new Error(`Failed to save maintenance request: ${error.message}`);

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: reportedById,
      actor_type: 'user',
      action: 'MAINTENANCE_REQUEST_CREATED',
      entity_type: 'maintenance_request',
      entity_id: inserted.id,
      after_state: {
        vehicle_id: input.vehicleId,
        registration_number: input.registrationNumber,
        issue_category: input.issueCategory,
        priority: input.priority,
        estimated_cost: cleanCost,
        estimated_downtime_hours: cleanDowntime,
      },
    });

    try {
      const wfRes = await this.triggerWf05Event(
        'MAINTENANCE_SUBMITTED',
        {
          vehicle_id: input.vehicleId,
          registration_number: input.registrationNumber,
          target_type: 'vehicle',
          issue_category: input.issueCategory.trim(),
          description: input.description.trim(),
          priority: input.priority,
          estimated_cost: cleanCost,
          estimated_downtime_hours: cleanDowntime,
          reported_by: reportedById,
        },
        actor,
        sid
      );
      return { requestId: inserted.id, wf05RunId: wfRes.runId };
    } catch (wfErr) {
      return {
        requestId: inserted.id,
        wf05RunId: null,
        wf05Warning: wfErr instanceof Error ? wfErr.message : 'WF05 dispatch skipped',
      };
    }
  },

  async updateMaintenanceLifecycle(
    input: {
      requestId: string;
      vehicleId: string | null;
      action: 'approve' | 'reject' | 'start' | 'complete';
      comment?: string;
      actualCost?: number;
      completionOdometer?: number;
      completionDate?: string;
    },
    actor: ActorContext,
    schoolId?: string
  ): Promise<void> {
    const sid = resolveSchool(schoolId);
    const now = new Date().toISOString();
    const actorRole = normalizeUserRole(actor.userRole);
    const isApprovalAction = input.action === 'approve' || input.action === 'reject';

    if (isApprovalAction && !hasPermission(actorRole, 'maintenance.approve')) {
      throw new Error(
        'Access Denied: Maintenance approvals/rejections are restricted to Principal or Finance Manager (separation of duties).'
      );
    }

    if (USE_MOCKS) {
      const req = mockOpsState.maintenanceRequests.find((m) => m.id === input.requestId);
      if (req && isApprovalAction) {
        const requiresPrincipal =
          req.priority === 'high' || req.priority === 'critical' || req.estimatedCost >= 10_000;
        if (requiresPrincipal && !hasPermission(actorRole, 'maintenance.approve_high')) {
          throw new Error(
            'Access Denied: High-priority or >= ₹10,000 maintenance requests require Principal approval.'
          );
        }
      }
      if (req) {
        req.status =
          input.action === 'approve'
            ? 'approved'
            : input.action === 'reject'
              ? 'rejected'
              : input.action === 'start'
                ? 'in_progress'
                : 'completed';
      }
      if (input.vehicleId) {
        const veh = mockOpsState.vehicles.find((v) => v.id === input.vehicleId);
        if (veh) {
          if (input.action === 'start') veh.status = 'maintenance';
          if (input.action === 'complete') {
            veh.status = 'available';
            if (input.completionOdometer != null) veh.odometerKm = input.completionOdometer;
          }
        }
      }
      return;
    }

    const client = getSupabaseClient();
    if (isApprovalAction) {
      const { data: existingReq, error: fetchErr } = await client
        .from('maintenance_requests')
        .select('priority, estimated_cost')
        .eq('id', input.requestId)
        .eq('school_id', sid)
        .maybeSingle();
      if (fetchErr) {
        throw new Error(`Failed to verify maintenance request: ${fetchErr.message}`);
      }
      const row = existingReq as { priority?: string; estimated_cost?: number } | null;
      const prio = (row?.priority ?? '').toLowerCase();
      const est = Number(row?.estimated_cost ?? 0);
      if ((prio === 'high' || prio === 'critical' || est >= 10_000) && !hasPermission(actorRole, 'maintenance.approve_high')) {
        throw new Error(
          'Access Denied: High-priority or >= ₹10,000 maintenance requests require Principal approval.'
        );
      }
    }
    const nextStatus =
      input.action === 'approve'
        ? 'approved'
        : input.action === 'reject'
          ? 'rejected'
          : input.action === 'start'
            ? 'in_progress'
            : 'completed';

    const updatePayload: Record<string, unknown> = { status: nextStatus };
    if (input.action === 'approve') {
      updatePayload.approved_by = toNullableUuid(actor.userId);
    }
    if (input.action === 'start') {
      updatePayload.scheduled_date = now.slice(0, 10);
    }
    if (input.action === 'complete') {
      updatePayload.completed_at = now;
      if (input.actualCost != null) {
        updatePayload.actual_cost = fromPaise(toPaise(input.actualCost));
      }
    }

    const { error: reqErr } = await client
      .from('maintenance_requests')
      .update(updatePayload as never)
      .eq('id', input.requestId)
      .eq('school_id', sid);

    if (reqErr) throw new Error(`Failed to update maintenance request: ${reqErr.message}`);

    if (input.vehicleId) {
      if (input.action === 'start') {
        await client
          .from('vehicles')
          .update({ status: 'maintenance' })
          .eq('id', input.vehicleId)
          .eq('school_id', sid);
      } else if (input.action === 'complete') {
        const vehUpdate: Record<string, unknown> = {
          status: 'available',
          last_service_date: input.completionDate || now.slice(0, 10),
        };
        if (input.completionOdometer != null && input.completionOdometer > 0) {
          vehUpdate.odometer_km = Math.round(input.completionOdometer);
        }
        await client
          .from('vehicles')
          .update(vehUpdate as never)
          .eq('id', input.vehicleId)
          .eq('school_id', sid);
      }
    }

    await client.from('audit_logs').insert({
      school_id: sid,
      actor_user_id: toNullableUuid(actor.userId),
      actor_type: 'user',
      action: `MAINTENANCE_${input.action.toUpperCase()}`,
      entity_type: 'maintenance_request',
      entity_id: input.requestId,
      after_state: {
        status: nextStatus,
        actual_cost: input.actualCost ?? null,
        completion_odometer: input.completionOdometer ?? null,
      },
      reason: input.comment || `Lifecycle transition: ${input.action}`,
    });
  },

  // -------------------------------------------------------------------------
  // 8. Daily Sweep (WF06) & Watchdog (WF07) + Workflow Monitor
  // -------------------------------------------------------------------------
  async triggerWf06Sweep(
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ runId: string; batchId: string }> {
    const sid = resolveSchool(schoolId);
    const payload = {
      school_id: sid,
      expiry_window_days: 30,
    };

    if (USE_MOCKS) {
      return createMockBridgeRun('WF06', payload, actor, sid, () => {
        mockOpsState.lastWf06At = new Date().toISOString();
        return {
          summary:
            'Daily Sweep (WF06): Ageing buckets refreshed, 3 fleet docs flagged within 30 days, digest updated.',
          expiry_window_days: 30,
          executive_digest: mockOpsState.digestBullets,
        };
      });
    }

    const res = await callWorkflowBridge('WF06', payload);
    return { runId: res.run_id, batchId: res.batch_id };
  },

  async triggerWf07Watchdog(
    actor: ActorContext,
    schoolId?: string
  ): Promise<{ runId: string; batchId: string }> {
    const sid = resolveSchool(schoolId);
    const payload = {
      school_id: sid,
      stale_minutes: 15,
    };

    if (USE_MOCKS) {
      return createMockBridgeRun('WF07', payload, actor, sid, () => ({
        summary: 'Watchdog sweep complete: 0 stale runs > 15m, 4 open operational alerts verified.',
        stale_minutes: 15,
        stale_runs_swept: 0,
      }));
    }

    const res = await callWorkflowBridge('WF07', payload);
    return { runId: res.run_id, batchId: res.batch_id };
  },

  async getLiveWorkflowRuns(schoolId?: string): Promise<WorkflowRun[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      const base = await mockAdapter.getWorkflowRuns();
      const bridgeRuns = Array.from(mockOpsState.mockBridgeRuns.values());
      return [...bridgeRuns, ...base].sort(
        (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
      );
    }

    const client = getSupabaseClient();
    const { data, error } = await client
      .from('workflow_runs')
      .select('*')
      .eq('school_id', sid)
      .order('started_at', { ascending: false })
      .limit(100);

    if (error) throw new Error(`Failed to fetch workflow runs: ${error.message}`);

    return (data ?? []).map((row) => mapWorkflowRunRow(row as WorkflowRunRow));
  },

  async getLiveAuditLogs(schoolId?: string): Promise<AuditLogEntry[]> {
    const sid = resolveSchool(schoolId);
    if (USE_MOCKS) {
      return mockAdapter.getAuditLogs({});
    }
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('audit_logs')
      .select('*')
      .eq('school_id', sid)
      .order('created_at', { ascending: false })
      .limit(120);

    if (error) throw new Error(`Failed to fetch audit logs: ${error.message}`);

    return (data ?? []).map((raw) => {
      const row = raw as unknown as {
        id: string;
        actor_user_id: string | null;
        actor_type: string;
        action: string;
        entity_type: string;
        entity_id: string;
        after_state: Record<string, unknown> | null;
        reason: string | null;
        created_at: string;
      };
      return {
        id: row.id,
        userId: row.actor_user_id ?? 'system',
        userName: row.actor_type === 'user' ? 'Authorized Reviewer' : 'Automation (n8n)',
        userRole: row.actor_type === 'user' ? 'USER' : 'Automation',
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id ?? '—',
        workflowEvent: null,
        timestamp: row.created_at,
        details: {
          ...(row.after_state ?? {}),
          ...(row.reason ? { reason: row.reason } : {}),
        },
      };
    });
  },
};
