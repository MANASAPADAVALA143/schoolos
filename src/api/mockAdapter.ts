import { createInitialSeed, FEE_CATEGORIES, type MockDatabaseState } from '@/mocks/seed';
import type {
  AuditLogEntry,
  BankCsvRowInput,
  CollectionIntelligenceData,
  DashboardSummary,
  ExceptionsSummary,
  FeeImportRowInput,
  FeeInvoice,
  MatchStatus,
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
import { formatINR } from '@/lib/formatters';

let db: MockDatabaseState = createInitialSeed();

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function latency() {
  return sleep(350 + Math.floor(Math.random() * 400));
}

function genId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function recalcStudent(st: StudentDetail) {
  st.totalDemand = st.invoices.reduce((s, inv) => s + inv.totalAmount, 0);
  st.totalPaid = st.invoices.reduce((s, inv) => s + inv.paidAmount, 0);
  st.outstandingBalance = Math.max(0, st.totalDemand - st.totalPaid);
  st.maxOverdueDays = Math.max(0, ...st.invoices.filter((i) => i.outstandingAmount > 0).map((i) => i.overdueDays));
  if (st.outstandingBalance === 0) {
    st.status = 'paid';
  } else if (st.totalPaid > 0) {
    st.status = 'partial';
  } else {
    st.status = 'overdue';
  }
}

export function appendMockAuditLog(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>) {
  db.auditLogs.unshift({
    ...entry,
    id: genId('aud'),
    timestamp: new Date().toISOString(),
  });
}

function toStudentSummary(st: StudentDetail): StudentSummary {
  return {
    id: st.id,
    schoolId: st.schoolId,
    admissionNumber: st.admissionNumber,
    name: st.name,
    grade: st.grade,
    section: st.section,
    guardianId: st.guardian.id,
    guardianName: st.guardianName,
    guardianRelation: st.guardian.relation,
    guardianPhone: st.guardianPhone,
    guardianEmail: st.guardian.email,
    consentStatus: st.consentStatus,
    isContactValid: st.isContactValid,
    totalDemand: st.totalDemand,
    totalPaid: st.totalPaid,
    outstandingBalance: st.outstandingBalance,
    status: st.status,
    maxOverdueDays: st.maxOverdueDays,
    lastReminderSentAt: st.lastReminderSentAt,
  };
}

export const mockAdapter = {
  async getDashboardSummary(): Promise<DashboardSummary> {
    await latency();
    let totalDemand = 0;
    let totalCollected = 0;

    const gradeMap = new Map<number, { demand: number; collected: number; outstanding: number }>();
    for (let g = 6; g <= 12; g++) {
      gradeMap.set(g, { demand: 0, collected: 0, outstanding: 0 });
    }

    const catMap = new Map<
      string,
      { demand: number; collected: number; outstanding: number }
    >();
    for (const c of FEE_CATEGORIES) {
      catMap.set(c.name, { demand: 0, collected: 0, outstanding: 0 });
    }

    const buckets = {
      '0-30': { amount: 0, students: new Set<string>() },
      '31-60': { amount: 0, students: new Set<string>() },
      '61-90': { amount: 0, students: new Set<string>() },
      '90+': { amount: 0, students: new Set<string>() },
    };

    for (const st of db.students) {
      totalDemand += st.totalDemand;
      totalCollected += st.totalPaid;
      const gm = gradeMap.get(st.grade)!;
      gm.demand += st.totalDemand;
      gm.collected += st.totalPaid;
      gm.outstanding += st.outstandingBalance;

      for (const inv of st.invoices) {
        const paidRatio = inv.totalAmount > 0 ? inv.paidAmount / inv.totalAmount : 1;
        for (const item of inv.items) {
          const cm = catMap.get(item.categoryName);
          if (cm) {
            const itemPaid = Math.round(item.amount * paidRatio);
            cm.demand += item.amount;
            cm.collected += itemPaid;
            cm.outstanding += item.amount - itemPaid;
          }
        }
        if (inv.outstandingAmount > 0) {
          const bKey =
            inv.overdueDays <= 30
              ? '0-30'
              : inv.overdueDays <= 60
                ? '31-60'
                : inv.overdueDays <= 90
                  ? '61-90'
                  : '90+';
          buckets[bKey].amount += inv.outstandingAmount;
          buckets[bKey].students.add(st.id);
        }
      }
    }

    const totalOutstanding = Math.max(0, totalDemand - totalCollected);
    const collectionRate = totalDemand > 0 ? Number(((totalCollected / totalDemand) * 100).toFixed(1)) : 0;

    // Monthly trend scaled around current totalCollected
    const scale = totalCollected / 18_600_000;
    const baseMonthly = [
      { month: 'Jun', collected: 3_400_000, target: 3_800_000 },
      { month: 'Jul', collected: 3_100_000, target: 3_500_000 },
      { month: 'Aug', collected: 2_850_000, target: 3_200_000 },
      { month: 'Sep', collected: 3_250_000, target: 3_400_000 },
      { month: 'Oct', collected: 2_600_000, target: 3_000_000 },
      { month: 'Nov', collected: 2_200_000, target: 2_800_000 },
      { month: 'Dec', collected: 1_200_000, target: 2_300_000 },
    ];
    const monthlyTrend = baseMonthly.map((m) => ({
      month: m.month,
      collected: Math.round(m.collected * scale),
      target: m.target,
    }));

    const unmatchedCount = db.reconciliations.filter((r) => r.matchStatus === 'unmatched' && !r.decision).length;
    const duplicateCount = db.reconciliations.filter((r) => r.matchStatus === 'duplicate' && !r.decision).length;
    const possibleMatchesCount = db.reconciliations.filter((r) => r.matchStatus === 'possible' && !r.decision).length;
    const failedRemindersCount = db.reminders.filter((r) => r.status === 'failed').length;
    const blockedRemindersCount = db.reminders.filter((r) => r.status === 'blocked').length;

    const collectionByGrade = Array.from(gradeMap.entries()).map(([grade, v]) => ({
      grade: `Grade ${grade}`,
      demand: v.demand,
      collected: v.collected,
      outstanding: v.outstanding,
    }));

    const collectionByCategory = FEE_CATEGORIES.map((c) => {
      const v = catMap.get(c.name)!;
      const rate = v.demand > 0 ? Number(((v.collected / v.demand) * 100).toFixed(1)) : 0;
      return {
        category: c.name,
        demand: v.demand,
        collected: v.collected,
        outstanding: v.outstanding,
        collectionRate: rate,
      };
    });

    const ageingBuckets = [
      { bucket: '0-30' as const, label: '0–30 Days', amount: buckets['0-30'].amount, studentCount: buckets['0-30'].students.size },
      { bucket: '31-60' as const, label: '31–60 Days', amount: buckets['31-60'].amount, studentCount: buckets['31-60'].students.size },
      { bucket: '61-90' as const, label: '61–90 Days', amount: buckets['61-90'].amount, studentCount: buckets['61-90'].students.size },
      { bucket: '90+' as const, label: '90+ Days', amount: buckets['90+'].amount, studentCount: buckets['90+'].students.size },
    ];

    const topBucket = [...ageingBuckets].sort((a, b) => b.amount - a.amount)[0];

    db.lastUpdated = new Date().toISOString();

    return {
      schoolName: db.schoolName,
      academicYear: db.academicYear,
      lastUpdated: db.lastUpdated,
      kpis: {
        totalDemand,
        totalCollected,
        totalOutstanding,
        collectionRate,
      },
      monthlyTrend,
      collectionByGrade,
      collectionByCategory,
      ageingBuckets,
      exceptions: {
        unmatchedCount,
        duplicateCount,
        failedRemindersCount,
        blockedRemindersCount,
        possibleMatchesCount,
      },
      recentWorkflowRuns: db.workflowRuns.slice(0, 5),
      managementInsight: `Collection rate stands at ${collectionRate}% (${formatINR(totalCollected)} of ${formatINR(totalDemand)}). ${possibleMatchesCount} ambiguous bank credits await Finance Manager review, while the ${topBucket.label} ageing bucket accounts for ${formatINR(topBucket.amount)} across ${topBucket.studentCount} students — prioritizing approved reminders here offers the fastest liquidity recovery.`,
    };
  },

  async getStudents(params: {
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
  }): Promise<StudentsListResponse> {
    await latency();
    let list = db.students.map(toStudentSummary);

    if (params.search && params.search.trim()) {
      const q = params.search.trim().toLowerCase();
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.admissionNumber.toLowerCase().includes(q) ||
          s.guardianName.toLowerCase().includes(q) ||
          s.guardianPhone.toLowerCase().includes(q)
      );
    }
    if (params.grade && params.grade !== 'all') {
      list = list.filter((s) => String(s.grade) === params.grade);
    }
    if (params.section && params.section !== 'all') {
      list = list.filter((s) => s.section === params.section);
    }
    if (params.status && params.status !== 'all') {
      list = list.filter((s) => s.status === params.status);
    }

    const consentSummary = {
      granted: list.filter((s) => s.consentStatus === 'granted').length,
      pending: list.filter((s) => s.consentStatus === 'pending').length,
      revoked: list.filter((s) => s.consentStatus === 'revoked').length,
      invalidContact: list.filter((s) => !s.isContactValid).length,
    };

    if (params.consentStatus && params.consentStatus !== 'all') {
      list = list.filter((s) => s.consentStatus === params.consentStatus);
    }
    if (params.contactHealth === 'valid') {
      list = list.filter((s) => s.isContactValid);
    } else if (params.contactHealth === 'invalid') {
      list = list.filter((s) => !s.isContactValid);
    }
    if (typeof params.minBalance === 'number') {
      list = list.filter((s) => s.outstandingBalance >= params.minBalance!);
    }
    if (typeof params.maxBalance === 'number') {
      list = list.filter((s) => s.outstandingBalance <= params.maxBalance!);
    }

    const sortBy = params.sortBy ?? 'outstandingBalance';
    const sortDir = params.sortDir ?? 'desc';
    list.sort((a, b) => {
      const va = a[sortBy];
      const vb = b[sortBy];
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortDir === 'asc' ? va - vb : vb - va;
      }
      return sortDir === 'asc'
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });

    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 15;
    const start = (page - 1) * pageSize;

    return {
      items: list.slice(start, start + pageSize),
      total: list.length,
      page,
      pageSize,
      consentSummary,
    };
  },

  async getStudentById(id: string): Promise<StudentDetail> {
    await latency();
    const found = db.students.find((s) => s.id === id);
    if (!found) {
      throw new Error('Student record not found');
    }
    return structuredClone(found);
  },

  async importFees(
    rows: FeeImportRowInput[],
    actor: { userId: string; userName: string; userRole: string }
  ): Promise<WorkflowTriggerResponse> {
    await latency();
    const runId = genId('run-wf01');
    const run: WorkflowRun = {
      id: runId,
      workflowCode: 'WF01',
      workflowName: 'Fee Data Import',
      status: 'running',
      referenceId: `RUN-WF01-${Date.now().toString().slice(-6)}`,
      triggeredBy: `${actor.userName} (${actor.userRole})`,
      startedAt: new Date().toISOString(),
      completedAt: null,
      durationMs: null,
      errorMessage: null,
      summary: `Importing ${rows.length} fee records...`,
      steps: [
        { name: 'Validate CSV schema & required columns', status: 'completed', durationMs: 280 },
        { name: 'Check duplicate admission numbers', status: 'running', durationMs: null },
        { name: 'Post invoices to student ledgers', status: 'pending', durationMs: null },
      ],
    };
    db.workflowRuns.unshift(run);
    appendMockAuditLog({
      ...actor,
      action: 'FEE_IMPORT_STARTED',
      entityType: 'workflow_run',
      entityId: runId,
      workflowEvent: 'WF01',
      details: { rowCount: rows.length },
    });

    setTimeout(() => {
      let created = 0;
      for (const row of rows) {
        const st = db.students.find(
          (s) => s.admissionNumber.toLowerCase() === row.admissionNumber.trim().toLowerCase()
        );
        if (st && row.amount > 0) {
          const invId = genId('inv');
          const inv: FeeInvoice = {
            id: invId,
            studentId: st.id,
            invoiceNumber: `INV-IMP-${Math.floor(1000 + Math.random() * 9000)}`,
            termLabel: `Imported ${row.category} Fee`,
            dueDate: row.dueDate || '2026-12-20',
            totalAmount: row.amount,
            paidAmount: 0,
            outstandingAmount: row.amount,
            status: 'overdue',
            overdueDays: 5,
            items: [
              {
                id: genId('item'),
                invoiceId: invId,
                categoryId: 'cat-tuition',
                categoryName: 'Tuition',
                amount: row.amount,
              },
            ],
          };
          st.invoices.push(inv);
          recalcStudent(st);
          created++;
        }
      }
      run.status = 'success';
      run.completedAt = new Date().toISOString();
      run.durationMs = 2150;
      run.summary = `Imported ${created} fee invoice(s) into student ledgers.`;
      run.steps = [
        { name: 'Validate CSV schema & required columns', status: 'completed', durationMs: 280 },
        { name: 'Check duplicate admission numbers', status: 'completed', durationMs: 650 },
        { name: 'Post invoices to student ledgers', status: 'completed', durationMs: 1220 },
      ];
      appendMockAuditLog({
        ...actor,
        action: 'FEE_IMPORT_COMPLETED',
        entityType: 'workflow_run',
        entityId: runId,
        workflowEvent: 'WF01',
        details: { createdInvoices: created },
      });
    }, 2100);

    return { runId, status: 'running' };
  },

  async runReconciliation(
    transactions: BankCsvRowInput[],
    actor: { userId: string; userName: string; userRole: string }
  ): Promise<WorkflowTriggerResponse> {
    await latency();
    const runId = genId('run-wf02');
    const run: WorkflowRun = {
      id: runId,
      workflowCode: 'WF02',
      workflowName: 'Payment Reconciliation',
      status: 'running',
      referenceId: `RUN-WF02-${Date.now().toString().slice(-6)}`,
      triggeredBy: `${actor.userName} (${actor.userRole})`,
      startedAt: new Date().toISOString(),
      completedAt: null,
      durationMs: null,
      errorMessage: null,
      summary: `Reconciling ${transactions.length} uploaded bank transactions...`,
      steps: [
        { name: 'Normalize bank references & amounts', status: 'completed', durationMs: 340 },
        { name: 'Deterministic ledger matching', status: 'running', durationMs: null },
        { name: 'AI explanation for ambiguous rows', status: 'pending', durationMs: null },
        { name: 'Update reconciliation queue', status: 'pending', durationMs: null },
      ],
    };
    db.workflowRuns.unshift(run);
    appendMockAuditLog({
      ...actor,
      action: 'RECONCILIATION_STARTED',
      entityType: 'workflow_run',
      entityId: runId,
      workflowEvent: 'WF02',
      details: { transactionCount: transactions.length },
    });

    setTimeout(() => {
      let exactCount = 0;
      let possibleCount = 0;
      let unmatchedCount = 0;
      let duplicateCount = 0;

      for (const tx of transactions) {
        const refNorm = tx.bankReference.trim().toUpperCase();
        const isDup = db.reconciliations.some((r) => r.bankReference.toUpperCase() === refNorm);

        if (isDup) {
          duplicateCount++;
          db.reconciliations.unshift({
            id: genId('rec'),
            bankTransactionId: genId('btx'),
            bankReference: tx.bankReference,
            transactionDate: tx.transactionDate,
            amount: tx.amount,
            description: tx.description,
            matchStatus: 'duplicate',
            confidence: 99,
            deterministicReason: `Duplicate bank reference ${tx.bankReference} already exists in ledger.`,
            aiSuggestion: 'AI suggestion: Duplicate UTR detected. Do not post again.',
            suggestedStudentId: null,
            suggestedStudentName: null,
            suggestedAdmissionNo: null,
            suggestedInvoiceId: null,
            suggestedInvoiceNumber: null,
            suggestedInvoiceBalance: null,
            reviewedBy: null,
            reviewedAt: null,
            reviewNote: null,
            decision: null,
          });
          continue;
        }

        // Try exact admission number match in description
        const admMatch = tx.description.match(/GIS-2026-\d{4}/i);
        const matchedStudent = admMatch
          ? db.students.find((s) => s.admissionNumber.toUpperCase() === admMatch[0].toUpperCase())
          : undefined;

        if (matchedStudent) {
          const openInv =
            matchedStudent.invoices.find((i) => i.outstandingAmount === tx.amount) ??
            matchedStudent.invoices.find((i) => i.outstandingAmount > 0);

          if (openInv && openInv.outstandingAmount === tx.amount) {
            // Exact match -> auto-post!
            exactCount++;
            openInv.paidAmount += tx.amount;
            openInv.outstandingAmount = 0;
            openInv.status = 'paid';
            openInv.overdueDays = 0;
            matchedStudent.payments.unshift({
              id: genId('pay'),
              studentId: matchedStudent.id,
              transactionReference: tx.bankReference,
              amount: tx.amount,
              paymentDate: tx.transactionDate,
              mode: 'NEFT',
              verified: true,
              allocations: [
                { invoiceId: openInv.id, invoiceNumber: openInv.invoiceNumber, allocatedAmount: tx.amount },
              ],
            });
            recalcStudent(matchedStudent);

            db.reconciliations.unshift({
              id: genId('rec'),
              bankTransactionId: genId('btx'),
              bankReference: tx.bankReference,
              transactionDate: tx.transactionDate,
              amount: tx.amount,
              description: tx.description,
              matchStatus: 'exact',
              confidence: 100,
              deterministicReason: 'Exact match on admission number & outstanding invoice balance',
              aiSuggestion: `Matched ${matchedStudent.name} (${matchedStudent.admissionNumber}) cleanly.`,
              suggestedStudentId: matchedStudent.id,
              suggestedStudentName: matchedStudent.name,
              suggestedAdmissionNo: matchedStudent.admissionNumber,
              suggestedInvoiceId: openInv.id,
              suggestedInvoiceNumber: openInv.invoiceNumber,
              suggestedInvoiceBalance: 0,
              reviewedBy: 'System (Deterministic)',
              reviewedAt: new Date().toISOString(),
              reviewNote: 'Auto-posted exact match',
              decision: 'approved',
            });
          } else {
            // Possible match (admission number found, amount differs) -> NEVER auto-post
            possibleCount++;
            db.reconciliations.unshift({
              id: genId('rec'),
              bankTransactionId: genId('btx'),
              bankReference: tx.bankReference,
              transactionDate: tx.transactionDate,
              amount: tx.amount,
              description: tx.description,
              matchStatus: 'possible',
              confidence: 82,
              deterministicReason: 'Admission number matched, but amount differs from open invoice balance',
              aiSuggestion: `AI suggestion: Partial or excess payment for ${matchedStudent.name}. Finance approval required.`,
              suggestedStudentId: matchedStudent.id,
              suggestedStudentName: matchedStudent.name,
              suggestedAdmissionNo: matchedStudent.admissionNumber,
              suggestedInvoiceId: openInv?.id ?? null,
              suggestedInvoiceNumber: openInv?.invoiceNumber ?? null,
              suggestedInvoiceBalance: openInv?.outstandingAmount ?? matchedStudent.outstandingBalance,
              reviewedBy: null,
              reviewedAt: null,
              reviewNote: null,
              decision: null,
            });
          }
        } else {
          // Try guardian name fuzzy match
          const descLower = tx.description.toLowerCase();
          const fuzzyStudent = db.students.find(
            (s) =>
              s.outstandingBalance > 0 &&
              descLower.includes(s.guardianName.split(' ')[0].toLowerCase())
          );

          if (fuzzyStudent) {
            possibleCount++;
            const openInv = fuzzyStudent.invoices.find((i) => i.outstandingAmount > 0);
            db.reconciliations.unshift({
              id: genId('rec'),
              bankTransactionId: genId('btx'),
              bankReference: tx.bankReference,
              transactionDate: tx.transactionDate,
              amount: tx.amount,
              description: tx.description,
              matchStatus: 'possible',
              confidence: 74,
              deterministicReason: `Guardian first name found in narration; missing admission number`,
              aiSuggestion: `AI suggestion: Candidate ${fuzzyStudent.name} (${fuzzyStudent.admissionNumber}) via guardian "${fuzzyStudent.guardianName}".`,
              suggestedStudentId: fuzzyStudent.id,
              suggestedStudentName: fuzzyStudent.name,
              suggestedAdmissionNo: fuzzyStudent.admissionNumber,
              suggestedInvoiceId: openInv?.id ?? null,
              suggestedInvoiceNumber: openInv?.invoiceNumber ?? null,
              suggestedInvoiceBalance: openInv?.outstandingAmount ?? fuzzyStudent.outstandingBalance,
              reviewedBy: null,
              reviewedAt: null,
              reviewNote: null,
              decision: null,
            });
          } else {
            unmatchedCount++;
            db.reconciliations.unshift({
              id: genId('rec'),
              bankTransactionId: genId('btx'),
              bankReference: tx.bankReference,
              transactionDate: tx.transactionDate,
              amount: tx.amount,
              description: tx.description,
              matchStatus: 'unmatched',
              confidence: 15,
              deterministicReason: 'No admission number, invoice ID, or guardian match found',
              aiSuggestion: 'AI suggestion: Unidentified transfer. Please verify bank advice or assign manually.',
              suggestedStudentId: null,
              suggestedStudentName: null,
              suggestedAdmissionNo: null,
              suggestedInvoiceId: null,
              suggestedInvoiceNumber: null,
              suggestedInvoiceBalance: null,
              reviewedBy: null,
              reviewedAt: null,
              reviewNote: null,
              decision: null,
            });
          }
        }
      }

      run.status = 'success';
      run.completedAt = new Date().toISOString();
      run.durationMs = 2350;
      run.summary = `Reconciled ${transactions.length} rows: ${exactCount} exact, ${possibleCount} possible, ${unmatchedCount} unmatched, ${duplicateCount} duplicate.`;
      run.steps = [
        { name: 'Normalize bank references & amounts', status: 'completed', durationMs: 340 },
        { name: 'Deterministic ledger matching', status: 'completed', durationMs: 920 },
        { name: 'AI explanation for ambiguous rows', status: 'completed', durationMs: 780 },
        { name: 'Update reconciliation queue', status: 'completed', durationMs: 310 },
      ];
      appendMockAuditLog({
        ...actor,
        action: 'RECONCILIATION_COMPLETED',
        entityType: 'workflow_run',
        entityId: runId,
        workflowEvent: 'WF02',
        details: { exactCount, possibleCount, unmatchedCount, duplicateCount },
      });
    }, 2200);

    return { runId, status: 'running' };
  },

  async getReconciliationTransactions(status?: MatchStatus): Promise<{
    items: ReconciliationItem[];
    counts: Record<MatchStatus, number>;
  }> {
    await latency();
    const counts: Record<MatchStatus, number> = {
      exact: db.reconciliations.filter((r) => r.matchStatus === 'exact').length,
      possible: db.reconciliations.filter((r) => r.matchStatus === 'possible' && !r.decision).length,
      unmatched: db.reconciliations.filter((r) => r.matchStatus === 'unmatched' && !r.decision).length,
      duplicate: db.reconciliations.filter((r) => r.matchStatus === 'duplicate' && !r.decision).length,
    };

    const items = status
      ? db.reconciliations.filter((r) => {
          if (status === 'exact') return r.matchStatus === 'exact';
          return r.matchStatus === status && !r.decision;
        })
      : db.reconciliations;

    return { items: structuredClone(items), counts };
  },

  async reviewReconciliation(
    id: string,
    payload: { decision: 'approve' | 'reject' | 'assign'; studentId?: string; note: string },
    actor: { userId: string; userName: string; userRole: string }
  ): Promise<ReconciliationItem> {
    await latency();
    const normRole = actor.userRole.toUpperCase().replace(/[\s-]+/g, '_');
    if (normRole !== 'FINANCE_MANAGER' && normRole !== 'PRINCIPAL') {
      throw new Error('Forbidden: Reconciliation approval permission required.');
    }
    const rec = db.reconciliations.find((r) => r.id === id);
    if (!rec) throw new Error('Reconciliation record not found');

    const now = new Date().toISOString();
    rec.reviewedBy = actor.userName;
    rec.reviewedAt = now;
    rec.reviewNote = payload.note;

    if (payload.decision === 'reject') {
      rec.decision = 'rejected';
      appendMockAuditLog({
        ...actor,
        action: 'RECONCILIATION_REJECTED',
        entityType: 'reconciliation',
        entityId: rec.id,
        workflowEvent: 'WF02',
        details: { bankReference: rec.bankReference, amount: rec.amount, note: payload.note },
      });
      return structuredClone(rec);
    }

    const targetStudentId = payload.decision === 'assign' ? payload.studentId : rec.suggestedStudentId;
    const st = db.students.find((s) => s.id === targetStudentId);
    if (!st) throw new Error('Target student not found for posting');

    // Allocate payment across student's open invoices (WF05 style)
    let remaining = rec.amount;
    const allocations: Array<{ invoiceId: string; invoiceNumber: string; allocatedAmount: number }> = [];

    for (const inv of st.invoices) {
      if (remaining <= 0) break;
      if (inv.outstandingAmount > 0) {
        const alloc = Math.min(remaining, inv.outstandingAmount);
        inv.paidAmount += alloc;
        inv.outstandingAmount -= alloc;
        inv.status = inv.outstandingAmount === 0 ? 'paid' : 'partial';
        if (inv.status === 'paid') inv.overdueDays = 0;
        remaining -= alloc;
        allocations.push({
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber,
          allocatedAmount: alloc,
        });
      }
    }

    st.payments.unshift({
      id: genId('pay'),
      studentId: st.id,
      transactionReference: rec.bankReference,
      amount: rec.amount,
      paymentDate: rec.transactionDate,
      mode: 'NEFT',
      verified: true,
      allocations,
    });
    recalcStudent(st);

    rec.decision = payload.decision === 'assign' ? 'assigned' : 'approved';
    rec.matchStatus = 'exact';
    rec.suggestedStudentId = st.id;
    rec.suggestedStudentName = st.name;
    rec.suggestedAdmissionNo = st.admissionNumber;

    appendMockAuditLog({
      ...actor,
      action: payload.decision === 'assign' ? 'RECONCILIATION_MANUAL_ASSIGN' : 'RECONCILIATION_APPROVED',
      entityType: 'reconciliation',
      entityId: rec.id,
      workflowEvent: 'WF05',
      details: {
        bankReference: rec.bankReference,
        amount: rec.amount,
        studentId: st.id,
        admissionNumber: st.admissionNumber,
        allocations,
        note: payload.note,
      },
    });

    return structuredClone(rec);
  },

  async runCollectionAnalysis(actor: {
    userId: string;
    userName: string;
    userRole: string;
  }): Promise<WorkflowTriggerResponse> {
    await latency();
    const runId = genId('run-wf03');
    const run: WorkflowRun = {
      id: runId,
      workflowCode: 'WF03',
      workflowName: 'Outstanding Fee Analysis',
      status: 'running',
      referenceId: `RUN-WF03-${Date.now().toString().slice(-6)}`,
      triggeredBy: `${actor.userName} (${actor.userRole})`,
      startedAt: new Date().toISOString(),
      completedAt: null,
      durationMs: null,
      errorMessage: null,
      summary: 'Analyzing overdue balances and ageing buckets...',
      steps: [
        { name: 'Scan 200 student fee ledgers', status: 'completed', durationMs: 390 },
        { name: 'Compute ageing buckets by grade', status: 'running', durationMs: null },
        { name: 'Generate follow-up recommendations', status: 'pending', durationMs: null },
      ],
    };
    db.workflowRuns.unshift(run);
    appendMockAuditLog({
      ...actor,
      action: 'COLLECTION_ANALYSIS_STARTED',
      entityType: 'workflow_run',
      entityId: runId,
      workflowEvent: 'WF03',
      details: {},
    });

    setTimeout(() => {
      db.lastAnalysisAt = new Date().toISOString();
      const overdueCount = db.students.filter((s) => s.outstandingBalance > 0).length;
      run.status = 'success';
      run.completedAt = db.lastAnalysisAt;
      run.durationMs = 2050;
      run.summary = `Completed analysis: ${overdueCount} accounts with pending balances ranked by risk.`;
      run.steps = [
        { name: 'Scan 200 student fee ledgers', status: 'completed', durationMs: 390 },
        { name: 'Compute ageing buckets by grade', status: 'completed', durationMs: 780 },
        { name: 'Generate follow-up recommendations', status: 'completed', durationMs: 880 },
      ];
      appendMockAuditLog({
        ...actor,
        action: 'COLLECTION_ANALYSIS_COMPLETED',
        entityType: 'workflow_run',
        entityId: runId,
        workflowEvent: 'WF03',
        details: { overdueAccounts: overdueCount },
      });
    }, 2000);

    return { runId, status: 'running' };
  },

  async getCollectionIntelligence(): Promise<CollectionIntelligenceData> {
    await latency();
    const overdueStudents = db.students
      .filter((s) => s.outstandingBalance > 0)
      .map((s) => {
        const bucket: '0-30' | '31-60' | '61-90' | '90+' =
          s.maxOverdueDays <= 30
            ? '0-30'
            : s.maxOverdueDays <= 60
              ? '31-60'
              : s.maxOverdueDays <= 90
                ? '61-90'
                : '90+';
        const priorityScore = Math.round(
          (s.outstandingBalance / 1000) * 0.65 + s.maxOverdueDays * 0.85
        );
        let recommendedAction = 'Send WhatsApp Reminder';
        let reason = `₹${s.outstandingBalance.toLocaleString('en-IN')} overdue by ${s.maxOverdueDays} days.`;
        if (!s.isContactValid) {
          recommendedAction = 'Update Guardian Phone';
          reason = `Invalid mobile number on file (${s.guardianPhone}). Update before messaging.`;
        } else if (s.consentStatus !== 'granted') {
          recommendedAction = 'Request Consent / Phone Call';
          reason = `Consent status is "${s.consentStatus}". Accounts desk call recommended.`;
        } else if (s.maxOverdueDays > 90) {
          recommendedAction = 'Principal Escalation & Reminder';
          reason = `90+ days overdue (${s.maxOverdueDays}d) with ${formatINR(s.outstandingBalance)} balance.`;
        }

        return {
          studentId: s.id,
          admissionNumber: s.admissionNumber,
          name: s.name,
          grade: s.grade,
          section: s.section,
          guardianName: s.guardianName,
          consentStatus: s.consentStatus,
          isContactValid: s.isContactValid,
          outstandingAmount: s.outstandingBalance,
          overdueDays: s.maxOverdueDays,
          priorityScore,
          ageingBucket: bucket,
          recommendedAction,
          reason,
          lastReminderSentAt: s.lastReminderSentAt,
        };
      })
      .sort((a, b) => b.priorityScore - a.priorityScore);

    const heatmapMap = new Map<
      number,
      { b0_30: number; b31_60: number; b61_90: number; b90Plus: number; total: number }
    >();
    for (let g = 6; g <= 12; g++) {
      heatmapMap.set(g, { b0_30: 0, b31_60: 0, b61_90: 0, b90Plus: 0, total: 0 });
    }
    for (const acc of overdueStudents) {
      const row = heatmapMap.get(acc.grade)!;
      if (acc.ageingBucket === '0-30') row.b0_30 += acc.outstandingAmount;
      else if (acc.ageingBucket === '31-60') row.b31_60 += acc.outstandingAmount;
      else if (acc.ageingBucket === '61-90') row.b61_90 += acc.outstandingAmount;
      else row.b90Plus += acc.outstandingAmount;
      row.total += acc.outstandingAmount;
    }

    const gradeAgeingHeatmap = Array.from(heatmapMap.entries()).map(([g, v]) => ({
      grade: `Grade ${g}`,
      ...v,
    }));

    return {
      lastAnalyzedAt: db.lastAnalysisAt,
      priorityAccounts: overdueStudents,
      gradeAgeingHeatmap,
    };
  },

  async previewReminders(
    studentIds: string[],
    actor: { userId: string; userName: string; userRole: string }
  ): Promise<{ created: ReminderItem[] }> {
    await latency();
    const created: ReminderItem[] = [];

    for (const sid of studentIds) {
      const st = db.students.find((s) => s.id === sid);
      if (!st) continue;

      let status: ReminderItem['status'] = 'pending_approval';
      let blockReason: string | null = null;

      if (!st.isContactValid) {
        status = 'blocked';
        blockReason = 'Invalid guardian phone number (must be 10-digit Indian mobile).';
      } else if (st.consentStatus !== 'granted') {
        status = 'blocked';
        blockReason = `Guardian consent is "${st.consentStatus}". Messaging blocked.`;
      } else if (st.lastReminderSentAt) {
        status = 'blocked';
        blockReason = `Duplicate guard: reminder already sent on ${st.lastReminderSentAt.slice(0, 10)}.`;
      }

      const item: ReminderItem = {
        id: genId('rem'),
        studentId: st.id,
        studentName: st.name,
        admissionNumber: st.admissionNumber,
        grade: st.grade,
        section: st.section,
        guardianName: st.guardianName,
        guardianContact: st.guardianPhone,
        consentStatus: st.consentStatus,
        isContactValid: st.isContactValid,
        outstandingAmount: st.outstandingBalance,
        overdueDays: st.maxOverdueDays,
        channel: 'WhatsApp (Test)',
        status,
        blockReason,
        messagePreview: `Dear ${st.guardianName}, this is a fee reminder from Greenfield International School for ${st.name} (${st.admissionNumber}, Grade ${st.grade}-${st.section}). Outstanding fee: ₹${st.outstandingBalance.toLocaleString('en-IN')} (${st.maxOverdueDays} days overdue).`,
        createdAt: new Date().toISOString(),
        approvedBy: null,
        sentAt: null,
        failureReason: null,
      };
      db.reminders.unshift(item);
      created.push(item);
    }

    appendMockAuditLog({
      ...actor,
      action: 'REMINDER_PREVIEW_PREPARED',
      entityType: 'reminder',
      entityId: created[0]?.id ?? 'batch',
      workflowEvent: 'WF04',
      details: { requestedCount: studentIds.length, createdCount: created.length },
    });

    return { created };
  },

  async getReminders(status?: ReminderStatus): Promise<ReminderItem[]> {
    await latency();
    const items = status ? db.reminders.filter((r) => r.status === status) : db.reminders;
    return structuredClone(items);
  },

  async approveSendReminders(
    reminderIds: string[],
    actor: { userId: string; userName: string; userRole: string }
  ): Promise<WorkflowTriggerResponse> {
    await latency();
    const normRole = actor.userRole.toUpperCase().replace(/[\s-]+/g, '_');
    if (normRole !== 'FINANCE_MANAGER' && normRole !== 'PRINCIPAL') {
      throw new Error('Forbidden: Only Finance Manager (routine) or Principal (escalated) can approve and send reminders.');
    }

    const runId = genId('run-wf04');
    const run: WorkflowRun = {
      id: runId,
      workflowCode: 'WF04',
      workflowName: 'Collection Reminder',
      status: 'running',
      referenceId: `RUN-WF04-${Date.now().toString().slice(-6)}`,
      triggeredBy: `${actor.userName} (${actor.userRole})`,
      startedAt: new Date().toISOString(),
      completedAt: null,
      durationMs: null,
      errorMessage: null,
      summary: `Dispatching ${reminderIds.length} approved test reminder(s)...`,
      steps: [
        { name: 'Verify approval & consent', status: 'completed', durationMs: 210 },
        { name: 'Check duplicate send lock', status: 'completed', durationMs: 140 },
        { name: 'Send via Test WhatsApp Channel', status: 'running', durationMs: null },
      ],
    };
    db.workflowRuns.unshift(run);

    setTimeout(() => {
      let sent = 0;
      let blocked = 0;
      const now = new Date().toISOString();

      for (const rid of reminderIds) {
        const rem = db.reminders.find((r) => r.id === rid);
        if (!rem) continue;
        const st = db.students.find((s) => s.id === rem.studentId);
        if (!rem.isContactValid || rem.consentStatus !== 'granted' || rem.status === 'sent' || st?.lastReminderSentAt) {
          rem.status = 'blocked';
          rem.blockReason = rem.blockReason || 'Blocked by consent, contact, or duplicate guard.';
          blocked++;
          continue;
        }
        rem.status = 'sent';
        rem.approvedBy = actor.userName;
        rem.sentAt = now;
        rem.failureReason = null;
        if (st) st.lastReminderSentAt = now;
        sent++;
      }

      run.status = 'success';
      run.completedAt = now;
      run.durationMs = 1950;
      run.summary = `Sent ${sent} test reminder(s); ${blocked} blocked by guardrails.`;
      run.steps = [
        { name: 'Verify approval & consent', status: 'completed', durationMs: 210 },
        { name: 'Check duplicate send lock', status: 'completed', durationMs: 140 },
        { name: 'Send via Test WhatsApp Channel', status: 'completed', durationMs: 1600 },
      ];

      appendMockAuditLog({
        ...actor,
        action: 'REMINDER_BATCH_SENT',
        entityType: 'workflow_run',
        entityId: runId,
        workflowEvent: 'WF04',
        details: { sent, blocked, channel: 'WhatsApp (Test)' },
      });
    }, 1900);

    return { runId, status: 'running' };
  },

  async approveReminder(
    reminderId: string,
    approvedByEmail: string,
    actor?: { userId: string; userName: string; userRole: string }
  ): Promise<void> {
    await latency();
    const rem = db.reminders.find((r) => r.id === reminderId);
    if (!rem) throw new Error('Reminder not found');
    rem.status = 'approved';
    rem.statusDb = 'APPROVED';
    rem.approvedBy = approvedByEmail;
    appendMockAuditLog({
      userId: actor?.userId ?? '00000000-0000-0000-0000-000000000099',
      userName: actor?.userName ?? approvedByEmail,
      userRole: actor?.userRole ?? 'Principal',
      action: 'REMINDER_APPROVED',
      entityType: 'reminder',
      entityId: reminderId,
      workflowEvent: 'WF04',
      details: { studentName: rem.studentName, approvedBy: approvedByEmail },
    });
  },

  async rejectReminder(
    reminderId: string,
    actor: { userId: string; userName: string; userRole: string },
    reason?: string
  ): Promise<void> {
    await latency();
    const rem = db.reminders.find((r) => r.id === reminderId);
    if (!rem) throw new Error('Reminder not found');
    const cleanReason = reason?.trim() || 'Rejected during approval review';
    rem.status = 'rejected';
    rem.statusDb = 'REJECTED';
    rem.approvedBy = null;
    rem.blockReason = `Rejected by ${actor.userName} (${actor.userRole}): ${cleanReason}`;
    appendMockAuditLog({
      ...actor,
      action: 'REMINDER_REJECTED',
      entityType: 'reminder',
      entityId: reminderId,
      workflowEvent: 'WF04',
      details: { studentName: rem.studentName, reason: cleanReason },
    });
  },

  async generateDailyReport(
    date: string,
    actor: { userId: string; userName: string; userRole: string }
  ): Promise<WorkflowTriggerResponse> {
    await latency();
    const runId = genId('run-wf06');
    const run: WorkflowRun = {
      id: runId,
      workflowCode: 'WF06',
      workflowName: 'Daily Collection Report',
      status: 'running',
      referenceId: `RUN-WF06-${Date.now().toString().slice(-6)}`,
      triggeredBy: `${actor.userName} (${actor.userRole})`,
      startedAt: new Date().toISOString(),
      completedAt: null,
      durationMs: null,
      errorMessage: null,
      summary: `Generating daily financial report for ${date}...`,
      steps: [
        { name: 'Aggregate verified payments', status: 'completed', durationMs: 320 },
        { name: 'Compile ageing summary', status: 'running', durationMs: null },
        { name: 'Finalize management snapshot', status: 'pending', durationMs: null },
      ],
    };
    db.workflowRuns.unshift(run);

    setTimeout(() => {
      run.status = 'success';
      run.completedAt = new Date().toISOString();
      run.durationMs = 1750;
      run.summary = `Daily Collection Report generated for ${date}.`;
      run.steps = [
        { name: 'Aggregate verified payments', status: 'completed', durationMs: 320 },
        { name: 'Compile ageing summary', status: 'completed', durationMs: 740 },
        { name: 'Finalize management snapshot', status: 'completed', durationMs: 690 },
      ];
      appendMockAuditLog({
        ...actor,
        action: 'DAILY_REPORT_GENERATED',
        entityType: 'workflow_run',
        entityId: runId,
        workflowEvent: 'WF06',
        details: { reportDate: date },
      });
    }, 1700);

    return { runId, status: 'running' };
  },

  async getReportData(type: 'daily' | 'ageing', date: string): Promise<ReportData> {
    await latency();
    const summaryData = await this.getDashboardSummary();
    if (type === 'daily') {
      return {
        reportType: 'daily',
        generatedAt: new Date().toISOString(),
        selectedDate: date,
        summary: {
          totalAmount: summaryData.kpis.totalCollected,
          recordCount: summaryData.collectionByGrade.length,
          collectionRate: summaryData.kpis.collectionRate,
        },
        chartData: summaryData.collectionByGrade.map((g) => ({
          label: g.grade,
          primary: g.collected,
          secondary: g.outstanding,
        })),
        rows: summaryData.collectionByGrade.map((g, idx) => ({
          id: `rep-g-${idx}`,
          col1: g.grade,
          col2: `Demand: ${formatINR(g.demand)}`,
          col3: `Outstanding: ${formatINR(g.outstanding)}`,
          amount: g.collected,
          status: `${g.demand > 0 ? ((g.collected / g.demand) * 100).toFixed(1) : 0}% Collected`,
        })),
      };
    }

    return {
      reportType: 'ageing',
      generatedAt: new Date().toISOString(),
      selectedDate: date,
      summary: {
        totalAmount: summaryData.kpis.totalOutstanding,
        recordCount: summaryData.ageingBuckets.reduce((s, b) => s + b.studentCount, 0),
        collectionRate: summaryData.kpis.collectionRate,
      },
      chartData: summaryData.ageingBuckets.map((b) => ({
        label: b.label,
        primary: b.amount,
      })),
      rows: summaryData.ageingBuckets.map((b, idx) => ({
        id: `rep-a-${idx}`,
        col1: b.label,
        col2: `${b.studentCount} Students`,
        col3: `${summaryData.kpis.totalOutstanding > 0 ? ((b.amount / summaryData.kpis.totalOutstanding) * 100).toFixed(1) : 0}% of Outstanding`,
        amount: b.amount,
        status: b.bucket === '90+' ? 'Critical' : b.bucket === '61-90' ? 'High' : 'Monitor',
      })),
    };
  },

  async getExceptions(): Promise<ExceptionsSummary> {
    await latency();
    return {
      unmatchedTransactions: structuredClone(
        db.reconciliations.filter((r) => r.matchStatus === 'unmatched' && !r.decision)
      ),
      duplicateTransactions: structuredClone(
        db.reconciliations.filter((r) => r.matchStatus === 'duplicate' && !r.decision)
      ),
      failedReminders: structuredClone(db.reminders.filter((r) => r.status === 'failed')),
      blockedReminders: structuredClone(db.reminders.filter((r) => r.status === 'blocked')),
    };
  },

  async getWorkflowRuns(): Promise<WorkflowRun[]> {
    await latency();
    return structuredClone(db.workflowRuns);
  },

  async getWorkflowRunById(id: string): Promise<WorkflowRun> {
    await sleep(220);
    const run = db.workflowRuns.find((r) => r.id === id);
    if (!run) throw new Error('Workflow run not found');
    return structuredClone(run);
  },

  async retryWorkflowRun(
    id: string,
    actor: { userId: string; userName: string; userRole: string }
  ): Promise<WorkflowTriggerResponse> {
    await latency();
    const orig = db.workflowRuns.find((r) => r.id === id);
    if (!orig) throw new Error('Workflow run not found');

    orig.status = 'running';
    orig.errorMessage = null;
    orig.startedAt = new Date().toISOString();
    orig.completedAt = null;
    orig.durationMs = null;

    appendMockAuditLog({
      ...actor,
      action: 'WORKFLOW_RETRY_TRIGGERED',
      entityType: 'workflow_run',
      entityId: orig.id,
      workflowEvent: orig.workflowCode,
      details: { referenceId: orig.referenceId },
    });

    setTimeout(() => {
      orig.status = 'success';
      orig.completedAt = new Date().toISOString();
      orig.durationMs = 1850;
      orig.summary = `${orig.workflowName} retry completed successfully.`;
      orig.steps = orig.steps.map((s) => ({
        ...s,
        status: 'completed',
        durationMs: s.durationMs ?? 450,
      }));
      // Also recover failed reminder if WF04
      if (orig.workflowCode === 'WF04') {
        for (const rem of db.reminders) {
          if (rem.status === 'failed') {
            rem.status = 'sent';
            rem.sentAt = new Date().toISOString();
            rem.failureReason = null;
          }
        }
      }
    }, 1800);

    return { runId: orig.id, status: 'running' };
  },

  async getAuditLogs(params?: {
    search?: string;
    role?: string;
    workflowEvent?: string;
    action?: string;
  }): Promise<AuditLogEntry[]> {
    await latency();
    let list = [...db.auditLogs];
    if (params?.search && params.search.trim()) {
      const q = params.search.trim().toLowerCase();
      list = list.filter(
        (l) =>
          l.userName.toLowerCase().includes(q) ||
          l.action.toLowerCase().includes(q) ||
          l.entityType.toLowerCase().includes(q) ||
          l.entityId.toLowerCase().includes(q)
      );
    }
    if (params?.role && params.role !== 'all') {
      list = list.filter((l) => l.userRole === params.role);
    }
    if (params?.workflowEvent && params.workflowEvent !== 'all') {
      list = list.filter((l) => l.workflowEvent === params.workflowEvent);
    }
    return structuredClone(list);
  },

  async verifyPayment(
    payload: { studentId: string; transactionReference: string; amount: number },
    actor: { userId: string; userName: string; userRole: string }
  ): Promise<WorkflowTriggerResponse> {
    await latency();
    const runId = genId('run-wf05');
    const run: WorkflowRun = {
      id: runId,
      workflowCode: 'WF05',
      workflowName: 'Payment Update',
      status: 'running',
      referenceId: `RUN-WF05-${Date.now().toString().slice(-6)}`,
      triggeredBy: `${actor.userName} (${actor.userRole})`,
      startedAt: new Date().toISOString(),
      completedAt: null,
      durationMs: null,
      errorMessage: null,
      summary: `Verifying payment ${payload.transactionReference}...`,
      steps: [
        { name: 'Check transaction uniqueness', status: 'completed', durationMs: 220 },
        { name: 'Allocate payment to open invoices', status: 'running', durationMs: null },
        { name: 'Recalculate student balance', status: 'pending', durationMs: null },
      ],
    };
    db.workflowRuns.unshift(run);

    setTimeout(() => {
      run.status = 'success';
      run.completedAt = new Date().toISOString();
      run.durationMs = 1400;
      run.summary = `Verified payment ${payload.transactionReference} for ${formatINR(payload.amount)}.`;
      run.steps = run.steps.map((s) => ({ ...s, status: 'completed', durationMs: s.durationMs ?? 450 }));
      appendMockAuditLog({
        ...actor,
        action: 'PAYMENT_VERIFIED',
        entityType: 'payment',
        entityId: payload.transactionReference,
        workflowEvent: 'WF05',
        details: payload,
      });
    }, 1400);

    return { runId, status: 'running' };
  },
};
