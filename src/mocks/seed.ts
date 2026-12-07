import type {
  AuditLogEntry,
  FeeCategory,
  FeeInvoice,
  FeeInvoiceItem,
  Guardian,
  PaymentRecord,
  ReconciliationItem,
  ReminderItem,
  StudentDetail,
  WorkflowRun,
} from '@/api/types';
import { isValidIndianPhone } from '@/lib/formatters';

// Deterministic PRNG (Mulberry32)
function createRng(seed: number) {
  let a = seed;
  return function next() {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeUuid(index: number, prefix: string): string {
  const hex = index.toString(16).padStart(12, '0');
  return `${prefix}-0000-4000-8000-${hex}`;
}

const FIRST_NAMES = [
  'Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Ayaan', 'Krishna', 'Ishaan',
  'Ananya', 'Diya', 'Saanvi', 'Aadhya', 'Kiara', 'Myra', 'Pari', 'Ira', 'Riya', 'Navya',
  'Karthik', 'Rohan', 'Siddharth', 'Pranav', 'Nikhil', 'Tanvi', 'Meera', 'Sneha', 'Kavya', 'Pooja',
  'Dev', 'Harsh', 'Yash', 'Manav', 'Kunal', 'Nisha', 'Shreya', 'Aditi', 'Nandini', 'Ritika',
];

const LAST_NAMES = [
  'Sharma', 'Reddy', 'Patel', 'Nair', 'Iyer', 'Kulkarni', 'Deshmukh', 'Verma', 'Rao', 'Gupta',
  'Choudhary', 'Joshi', 'Mehta', 'Menon', 'Agarwal', 'Bhat', 'Kapoor', 'Malhotra', 'Singh', 'Kaur',
  'Subramanian', 'Krishnamurthy', 'Chatterjee', 'Banerjee', 'Srinivasan', 'Jain', 'Tiwari', 'Mishra',
];

export const FEE_CATEGORIES: FeeCategory[] = [
  { id: 'cat-tuition', name: 'Tuition', description: 'Annual academic tuition & classroom instruction' },
  { id: 'cat-transport', name: 'Transport', description: 'AC school bus route & GPS tracking' },
  { id: 'cat-lab', name: 'Lab', description: 'Science, robotics & computer laboratory fees' },
  { id: 'cat-activity', name: 'Activity', description: 'Sports, arts, clubs & co-curriculars' },
  { id: 'cat-exam', name: 'Exam', description: 'Board & internal assessment examination fees' },
];

export interface MockDatabaseState {
  schoolId: string;
  schoolName: string;
  academicYear: string;
  lastUpdated: string;
  students: StudentDetail[];
  reconciliations: ReconciliationItem[];
  reminders: ReminderItem[];
  workflowRuns: WorkflowRun[];
  auditLogs: AuditLogEntry[];
  lastAnalysisAt: string;
}

export function createInitialSeed(): MockDatabaseState {
  const rng = createRng(20261205);
  const schoolId = '7d1f8c2a-4b3e-4c9a-9f12-000000000001';
  const sections: Array<'A' | 'B' | 'C'> = ['A', 'B', 'C'];

  const students: StudentDetail[] = [];

  // 200 students across Grades 6..12
  for (let i = 1; i <= 200; i++) {
    const firstName = FIRST_NAMES[(i * 7 + Math.floor(rng() * 10)) % FIRST_NAMES.length];
    const lastName = LAST_NAMES[(i * 11 + Math.floor(rng() * 7)) % LAST_NAMES.length];
    const studentName = `${firstName} ${lastName}`;
    const grade = 6 + ((i - 1) % 7); // 6 to 12 evenly
    const section = sections[(i - 1) % 3];
    const studentId = makeUuid(i, '11111111');
    const admissionNumber = `GIS-2026-${String(i).padStart(4, '0')}`;

    const guardianFirst = FIRST_NAMES[(i * 13 + 3) % FIRST_NAMES.length];
    const guardianName = `${guardianFirst} ${lastName}`;

    // ~75% granted, ~15% pending, ~10% revoked
    const cRoll = rng();
    const consentStatus: Guardian['consentStatus'] =
      cRoll < 0.75 ? 'granted' : cRoll < 0.9 ? 'pending' : 'revoked';

    // 10 invalid phone numbers for testing business rule
    const isInvalidPhone = i % 20 === 0;
    const phoneDigits = isInvalidPhone
      ? `98${String(100 + i)}`
      : `+91 9${Math.floor(100000000 + rng() * 899999999)}`;

    const guardian: Guardian = {
      id: makeUuid(i, '22222222'),
      studentId,
      name: guardianName,
      relation: i % 2 === 0 ? 'Father' : 'Mother',
      contact: phoneDigits,
      email: `${guardianFirst.toLowerCase()}.${lastName.toLowerCase()}${i}@example.in`,
      consentStatus,
      isContactValid: isValidIndianPhone(phoneDigits),
    };

    students.push({
      id: studentId,
      schoolId,
      admissionNumber,
      name: studentName,
      grade,
      section,
      guardianName: guardian.name,
      guardianPhone: guardian.contact,
      consentStatus: guardian.consentStatus,
      isContactValid: guardian.isContactValid,
      totalDemand: 0,
      totalPaid: 0,
      outstandingBalance: 0,
      status: 'paid',
      maxOverdueDays: 0,
      lastReminderSentAt: null,
      guardian,
      invoices: [],
      payments: [],
    });
  }

  // Create 300 invoices across 200 students (100 students get 2 invoices, 100 get 1 invoice)
  const allInvoices: FeeInvoice[] = [];
  let invoiceSeq = 1;

  for (let i = 0; i < 200; i++) {
    const st = students[i];
    const hasSecond = i < 100;

    // Primary Annual Tuition + Exam + Activity invoice
    const tuitionAmt = 78000 + (st.grade - 6) * 4500;
    const labAmt = st.grade >= 9 ? 9000 : 6000;
    const examAmt = 5000;
    const activityAmt = 6000;

    const inv1Id = makeUuid(invoiceSeq, '33333333');
    const items1: FeeInvoiceItem[] = [
      { id: makeUuid(invoiceSeq * 10 + 1, '44444444'), invoiceId: inv1Id, categoryId: 'cat-tuition', categoryName: 'Tuition', amount: tuitionAmt },
      { id: makeUuid(invoiceSeq * 10 + 2, '44444444'), invoiceId: inv1Id, categoryId: 'cat-lab', categoryName: 'Lab', amount: labAmt },
      { id: makeUuid(invoiceSeq * 10 + 3, '44444444'), invoiceId: inv1Id, categoryId: 'cat-activity', categoryName: 'Activity', amount: activityAmt },
      { id: makeUuid(invoiceSeq * 10 + 4, '44444444'), invoiceId: inv1Id, categoryId: 'cat-exam', categoryName: 'Exam', amount: examAmt },
    ];
    const total1 = items1.reduce((acc, it) => acc + it.amount, 0);

    allInvoices.push({
      id: inv1Id,
      studentId: st.id,
      invoiceNumber: `INV-2627-${String(invoiceSeq).padStart(4, '0')}`,
      termLabel: 'Annual Academic Fee 2026-27',
      dueDate: '2026-09-15',
      totalAmount: total1,
      paidAmount: 0,
      outstandingAmount: total1,
      status: 'paid',
      overdueDays: 0,
      items: items1,
    });
    invoiceSeq++;

    if (hasSecond) {
      const inv2Id = makeUuid(invoiceSeq, '33333333');
      const transportAmt = 24000;
      const items2: FeeInvoiceItem[] = [
        { id: makeUuid(invoiceSeq * 10 + 1, '44444444'), invoiceId: inv2Id, categoryId: 'cat-transport', categoryName: 'Transport', amount: transportAmt },
      ];
      allInvoices.push({
        id: inv2Id,
        studentId: st.id,
        invoiceNumber: `INV-2627-${String(invoiceSeq).padStart(4, '0')}`,
        termLabel: 'Transport & Route Fee 2026-27',
        dueDate: '2026-10-10',
        totalAmount: transportAmt,
        paidAmount: 0,
        outstandingAmount: transportAmt,
        status: 'paid',
        overdueDays: 0,
        items: items2,
      });
      invoiceSeq++;
    }
  }

  // Reconcile total demand to EXACTLY ₹2,40,00,000 (24,000,000)
  const targetDemand = 24_000_000;
  const currentDemand = allInvoices.reduce((s, inv) => s + inv.totalAmount, 0);
  const demandDelta = targetDemand - currentDemand;
  // Adjust last primary invoice's Tuition item
  const adjustInv = allInvoices[allInvoices.length - 1];
  adjustInv.items[0].amount += demandDelta;
  adjustInv.totalAmount += demandDelta;
  adjustInv.outstandingAmount = adjustInv.totalAmount;

  // Assign statuses & paidAmounts to hit EXACTLY ₹1,86,00,000 collected (77.5%)
  const targetCollected = 18_600_000;
  const dueDates = ['2026-11-20', '2026-10-22', '2026-09-20', '2026-08-15']; // maps to 0-30, 31-60, 61-90, 90+ from 2026-12-05
  const overdueDaysPool = [15, 44, 76, 112];

  let runningCollected = 0;
  const partialIndices: number[] = [];

  for (let idx = 0; idx < allInvoices.length; idx++) {
    const inv = allInvoices[idx];
    const roll = (idx * 17 + Math.floor(rng() * 13)) % 100;

    if (roll < 64) {
      // Paid
      inv.status = 'paid';
      inv.paidAmount = inv.totalAmount;
      inv.outstandingAmount = 0;
      inv.overdueDays = 0;
    } else if (roll < 84) {
      // Partial
      inv.status = 'partial';
      const bucketIdx = idx % 4;
      inv.dueDate = dueDates[bucketIdx];
      inv.overdueDays = overdueDaysPool[bucketIdx];
      const paid = Math.round((inv.totalAmount * 0.5) / 500) * 500;
      inv.paidAmount = paid;
      inv.outstandingAmount = inv.totalAmount - paid;
      partialIndices.push(idx);
    } else {
      // Overdue
      inv.status = 'overdue';
      const bucketIdx = (idx + 1) % 4;
      inv.dueDate = dueDates[bucketIdx];
      inv.overdueDays = overdueDaysPool[bucketIdx];
      inv.paidAmount = 0;
      inv.outstandingAmount = inv.totalAmount;
    }
    runningCollected += inv.paidAmount;
  }

  // Adjust paid amounts across partial/overdue invoices so total collected === 18,600,000 exactly
  let collectDelta = targetCollected - runningCollected;
  for (let k = 0; k < allInvoices.length && collectDelta !== 0; k++) {
    const inv = allInvoices[k];
    if (collectDelta > 0 && inv.outstandingAmount > 0) {
      const add = Math.min(collectDelta, inv.outstandingAmount);
      inv.paidAmount += add;
      inv.outstandingAmount -= add;
      inv.status = inv.outstandingAmount === 0 ? 'paid' : 'partial';
      if (inv.status === 'paid') inv.overdueDays = 0;
      collectDelta -= add;
    } else if (collectDelta < 0 && inv.paidAmount > 0) {
      const sub = Math.min(-collectDelta, inv.paidAmount);
      inv.paidAmount -= sub;
      inv.outstandingAmount += sub;
      inv.status = inv.paidAmount === 0 ? 'overdue' : 'partial';
      if (inv.overdueDays === 0) inv.overdueDays = 22;
      collectDelta += sub;
    }
  }

  // Attach invoices & payments to students
  const studentMap = new Map(students.map((s) => [s.id, s]));
  let paymentSeq = 1;
  const paymentMonths = ['2026-06-14', '2026-07-18', '2026-08-12', '2026-09-10', '2026-10-15', '2026-11-19'];
  const modes: PaymentRecord['mode'][] = ['UPI', 'NEFT', 'IMPS', 'RTGS'];

  for (const inv of allInvoices) {
    const st = studentMap.get(inv.studentId)!;
    st.invoices.push(inv);

    if (inv.paidAmount > 0) {
      const payDate = paymentMonths[paymentSeq % paymentMonths.length];
      st.payments.push({
        id: makeUuid(paymentSeq, '55555555'),
        studentId: st.id,
        transactionReference: `UTR26${String(104000 + paymentSeq)}`,
        amount: inv.paidAmount,
        paymentDate: payDate,
        mode: modes[paymentSeq % modes.length],
        verified: true,
        allocations: [
          {
            invoiceId: inv.id,
            invoiceNumber: inv.invoiceNumber,
            allocatedAmount: inv.paidAmount,
          },
        ],
      });
      paymentSeq++;
    }
  }

  // Compute student aggregates
  for (const st of students) {
    st.totalDemand = st.invoices.reduce((s, inv) => s + inv.totalAmount, 0);
    st.totalPaid = st.invoices.reduce((s, inv) => s + inv.paidAmount, 0);
    st.outstandingBalance = st.totalDemand - st.totalPaid;
    st.maxOverdueDays = Math.max(0, ...st.invoices.map((inv) => inv.overdueDays));
    if (st.outstandingBalance === 0) {
      st.status = 'paid';
    } else if (st.totalPaid > 0) {
      st.status = 'partial';
    } else {
      st.status = 'overdue';
    }
  }

  // 150 Bank Transactions (95 exact, 22 possible, 20 unmatched, 13 duplicate)
  const reconciliations: ReconciliationItem[] = [];
  const overdueStudents = students.filter((s) => s.outstandingBalance > 0);
  const paidStudents = students.filter((s) => s.totalPaid > 0);

  for (let t = 1; t <= 150; t++) {
    const id = makeUuid(t, '66666666');
    const bankTransactionId = makeUuid(t, '77777777');
    const day = String(1 + (t % 28)).padStart(2, '0');
    const month = t % 2 === 0 ? '11' : '12';
    const txDate = `2026-${month === '12' && Number(day) > 5 ? '11' : month}-${day}`;

    if (t <= 95) {
      const st = paidStudents[t % paidStudents.length];
      const inv = st.invoices[0];
      reconciliations.push({
        id,
        bankTransactionId,
        bankReference: `HDFCN26${String(500000 + t)}`,
        transactionDate: txDate,
        amount: inv.paidAmount || inv.totalAmount,
        description: `NEFT/${st.admissionNumber}/${st.name.toUpperCase()}`,
        matchStatus: 'exact',
        confidence: 100,
        deterministicReason: 'Exact match on admission number and invoice amount',
        aiSuggestion: `Deterministic rule matched ${st.admissionNumber} with 100% reference & amount parity.`,
        suggestedStudentId: st.id,
        suggestedStudentName: st.name,
        suggestedAdmissionNo: st.admissionNumber,
        suggestedInvoiceId: inv.id,
        suggestedInvoiceNumber: inv.invoiceNumber,
        suggestedInvoiceBalance: inv.outstandingAmount,
        reviewedBy: 'System (Deterministic)',
        reviewedAt: `${txDate}T14:30:00Z`,
        reviewNote: 'Auto-verified exact match',
        decision: 'approved',
      });
    } else if (t <= 117) {
      // 22 Possible matches
      const st = overdueStudents[(t - 95) % overdueStudents.length] ?? students[t % students.length];
      const inv = st.invoices.find((i) => i.outstandingAmount > 0) ?? st.invoices[0];
      const deltaAmt = t % 2 === 0 ? -500 : 0;
      const txAmount = Math.max(5000, (inv.outstandingAmount || inv.totalAmount) + deltaAmt);
      reconciliations.push({
        id,
        bankTransactionId,
        bankReference: `UPI/2633${String(80000 + t)}`,
        transactionDate: txDate,
        amount: txAmount,
        description: `UPI/${st.guardianName.split(' ')[0].toUpperCase()} FEE G${st.grade}`,
        matchStatus: 'possible',
        confidence: t % 2 === 0 ? 84 : 76,
        deterministicReason:
          t % 2 === 0
            ? `Guardian name & Grade ${st.grade} match; amount differs by ₹500`
            : 'Partial narration match on guardian first name; missing admission number',
        aiSuggestion: `AI suggestion: Likely ${st.name} (${st.admissionNumber}) based on guardian "${st.guardianName}" and Grade ${st.grade} fee pattern.`,
        suggestedStudentId: st.id,
        suggestedStudentName: st.name,
        suggestedAdmissionNo: st.admissionNumber,
        suggestedInvoiceId: inv.id,
        suggestedInvoiceNumber: inv.invoiceNumber,
        suggestedInvoiceBalance: inv.outstandingAmount,
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        decision: null,
      });
    } else if (t <= 137) {
      // 20 Unmatched
      reconciliations.push({
        id,
        bankTransactionId,
        bankReference: `IMPS/2634${String(10000 + t)}`,
        transactionDate: txDate,
        amount: 12000 + (t % 5) * 4500,
        description: `IMPS/SELF TRANSFER REF ${9000 + t}`,
        matchStatus: 'unmatched',
        confidence: 18,
        deterministicReason: 'No admission number, invoice ID, or guardian match found',
        aiSuggestion: 'AI suggestion: Unidentified sender narration. Verify bank slip or assign manually.',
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
    } else {
      // 13 Duplicate
      const orig = reconciliations[t - 137];
      reconciliations.push({
        id,
        bankTransactionId,
        bankReference: orig.bankReference,
        transactionDate: orig.transactionDate,
        amount: orig.amount,
        description: `${orig.description} [DUP]`,
        matchStatus: 'duplicate',
        confidence: 98,
        deterministicReason: `Duplicate bank reference ${orig.bankReference} already recorded`,
        aiSuggestion: 'AI suggestion: Exact bank reference & amount already posted. Do not double-credit.',
        suggestedStudentId: orig.suggestedStudentId,
        suggestedStudentName: orig.suggestedStudentName,
        suggestedAdmissionNo: orig.suggestedAdmissionNo,
        suggestedInvoiceId: orig.suggestedInvoiceId,
        suggestedInvoiceNumber: orig.suggestedInvoiceNumber,
        suggestedInvoiceBalance: orig.suggestedInvoiceBalance,
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        decision: null,
      });
    }
  }

  // Initial Reminders
  const reminders: ReminderItem[] = [];
  for (let r = 0; r < 14; r++) {
    const st = overdueStudents[r % overdueStudents.length];
    const id = makeUuid(r + 1, '88888888');
    let status: ReminderItem['status'] = 'pending_approval';
    let blockReason: string | null = null;
    let failureReason: string | null = null;
    let sentAt: string | null = null;
    let approvedBy: string | null = null;

    if (!st.isContactValid) {
      status = 'blocked';
      blockReason = 'Invalid guardian phone number (must be a valid 10-digit Indian mobile number).';
    } else if (st.consentStatus !== 'granted') {
      status = 'blocked';
      blockReason = `Guardian messaging consent is "${st.consentStatus}". Explicit opt-in required.`;
    } else if (r < 4) {
      status = 'sent';
      approvedBy = 'Dr. Kavitha Subramanian';
      sentAt = '2026-12-03T11:20:00Z';
      st.lastReminderSentAt = sentAt;
    } else if (r === 5) {
      status = 'failed';
      approvedBy = 'Dr. Kavitha Subramanian';
      failureReason = 'WhatsApp Test Gateway timeout (error 504).';
    } else if (r >= 10) {
      status = 'draft';
    }

    reminders.push({
      id,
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
      messagePreview: `Dear ${st.guardianName}, this is a gentle fee reminder from Greenfield International School for ${st.name} (${st.admissionNumber}, Grade ${st.grade}-${st.section}). An amount of ₹${st.outstandingBalance.toLocaleString('en-IN')} is pending (${st.maxOverdueDays} days overdue). Please ignore if already paid.`,
      createdAt: '2026-12-04T09:15:00Z',
      approvedBy,
      sentAt,
      failureReason,
    });
  }

  // Initial Workflow Runs (WF01 - WF07)
  const workflowRuns: WorkflowRun[] = [
    {
      id: makeUuid(1, '99999999'),
      workflowCode: 'WF02',
      workflowName: 'Payment Reconciliation',
      status: 'success',
      referenceId: 'RUN-WF02-261205-01',
      triggeredBy: 'Rajeshwar Rao (Finance Manager)',
      startedAt: '2026-12-05T08:30:00Z',
      completedAt: '2026-12-05T08:30:04Z',
      durationMs: 4120,
      errorMessage: null,
      summary: 'Processed 150 bank transactions: 95 exact, 22 possible, 20 unmatched, 13 duplicates.',
      steps: [
        { name: 'Parse & normalize bank CSV', status: 'completed', durationMs: 620 },
        { name: 'Deterministic ledger matching', status: 'completed', durationMs: 1840 },
        { name: 'AI explanation for ambiguous rows', status: 'completed', durationMs: 1410 },
        { name: 'Persist reconciliation queue', status: 'completed', durationMs: 250 },
      ],
    },
    {
      id: makeUuid(2, '99999999'),
      workflowCode: 'WF03',
      workflowName: 'Outstanding Fee Analysis',
      status: 'success',
      referenceId: 'RUN-WF03-261205-02',
      triggeredBy: 'Dr. Kavitha Subramanian (Principal)',
      startedAt: '2026-12-05T07:45:00Z',
      completedAt: '2026-12-05T07:45:03Z',
      durationMs: 2890,
      errorMessage: null,
      summary: 'Computed ageing buckets across 200 students; flagged 32 high-priority overdue accounts.',
      steps: [
        { name: 'Aggregate invoice balances', status: 'completed', durationMs: 850 },
        { name: 'Calculate ageing buckets (0-30/31-60/61-90/90+)', status: 'completed', durationMs: 740 },
        { name: 'Rank priority follow-ups', status: 'completed', durationMs: 1300 },
      ],
    },
    {
      id: makeUuid(3, '99999999'),
      workflowCode: 'WF04',
      workflowName: 'Collection Reminder',
      status: 'failed',
      referenceId: 'RUN-WF04-261204-09',
      triggeredBy: 'Ananya Deshmukh (Administrator)',
      startedAt: '2026-12-04T16:10:00Z',
      completedAt: '2026-12-04T16:10:12Z',
      durationMs: 12040,
      errorMessage: 'WhatsApp Test Channel returned HTTP 504 Gateway Timeout for 1 message.',
      summary: '4 reminders delivered, 1 failed (retryable).',
      steps: [
        { name: 'Validate guardian consent & phone', status: 'completed', durationMs: 310 },
        { name: 'Check duplicate send guard', status: 'completed', durationMs: 190 },
        { name: 'Dispatch via Test Channel', status: 'failed', durationMs: 11540, detail: 'Timeout on 1 recipient' },
      ],
    },
    {
      id: makeUuid(4, '99999999'),
      workflowCode: 'WF06',
      workflowName: 'Daily Collection Report',
      status: 'success',
      referenceId: 'RUN-WF06-261204-01',
      triggeredBy: 'System Schedule',
      startedAt: '2026-12-04T18:00:00Z',
      completedAt: '2026-12-04T18:00:02Z',
      durationMs: 1980,
      errorMessage: null,
      summary: 'Generated daily collection & ageing summary for AY 2026-27.',
      steps: [
        { name: 'Query daily collections', status: 'completed', durationMs: 720 },
        { name: 'Compile ageing breakdown', status: 'completed', durationMs: 840 },
        { name: 'Publish report snapshot', status: 'completed', durationMs: 420 },
      ],
    },
    {
      id: makeUuid(5, '99999999'),
      workflowCode: 'WF07',
      workflowName: 'Exception Management',
      status: 'success',
      referenceId: 'RUN-WF07-261205-03',
      triggeredBy: 'System Schedule',
      startedAt: '2026-12-05T09:00:00Z',
      completedAt: '2026-12-05T09:00:01Z',
      durationMs: 1120,
      errorMessage: null,
      summary: 'Indexed 20 unmatched, 13 duplicate transactions, and 1 failed reminder.',
      steps: [
        { name: 'Scan reconciliation exceptions', status: 'completed', durationMs: 540 },
        { name: 'Scan reminder delivery failures', status: 'completed', durationMs: 580 },
      ],
    },
  ];

  // Initial Audit Logs
  const auditLogs: AuditLogEntry[] = [
    {
      id: makeUuid(1, 'aaaaaaaa'),
      userId: 'usr-finance-002',
      userName: 'Rajeshwar Rao',
      userRole: 'Finance Manager',
      action: 'RECONCILIATION_RUN_COMPLETED',
      entityType: 'workflow_run',
      entityId: workflowRuns[0].id,
      workflowEvent: 'WF02',
      timestamp: '2026-12-05T08:30:04Z',
      details: { processed: 150, exact: 95, possible: 22, unmatched: 20, duplicate: 13 },
    },
    {
      id: makeUuid(2, 'aaaaaaaa'),
      userId: 'usr-principal-001',
      userName: 'Dr. Kavitha Subramanian',
      userRole: 'Principal',
      action: 'COLLECTION_ANALYSIS_RUN',
      entityType: 'workflow_run',
      entityId: workflowRuns[1].id,
      workflowEvent: 'WF03',
      timestamp: '2026-12-05T07:45:03Z',
      details: { totalStudents: 200, totalOutstanding: 5400000 },
    },
    {
      id: makeUuid(3, 'aaaaaaaa'),
      userId: 'usr-principal-001',
      userName: 'Dr. Kavitha Subramanian',
      userRole: 'Principal',
      action: 'REMINDER_BATCH_APPROVED',
      entityType: 'reminder',
      entityId: reminders[0].id,
      workflowEvent: 'WF04',
      timestamp: '2026-12-03T11:20:00Z',
      details: { count: 4, channel: 'WhatsApp (Test)', mode: 'controlled_demo' },
    },
  ];

  return {
    schoolId,
    schoolName: 'Greenfield International School',
    academicYear: 'AY 2026-27',
    lastUpdated: '2026-12-05T12:30:00+05:30',
    students,
    reconciliations,
    reminders,
    workflowRuns,
    auditLogs,
    lastAnalysisAt: '2026-12-05T07:45:03Z',
  };
}
