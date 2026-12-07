import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const cwd = process.cwd();
const envPath = path.join(cwd, '.env');
if (!fs.existsSync(envPath)) {
  throw new Error(`Missing .env at ${envPath}`);
}

const env = Object.fromEntries(
  fs
    .readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => {
      const idx = line.indexOf('=');
      return [line.slice(0, idx).trim(), line.slice(idx + 1).trim()];
    })
);

const SUPABASE_URL = env.VITE_SUPABASE_URL;
const SUPABASE_KEY = env.VITE_SUPABASE_ANON_KEY;
const SCHOOL_ID = env.VITE_DEFAULT_SCHOOL_ID || '00000000-0000-0000-0000-000000000001';
const DEMO_EMAIL = env.VITE_DEMO_EMAIL;
const DEMO_PASSWORD = env.VITE_DEMO_PASSWORD;

if (!SUPABASE_URL || !SUPABASE_KEY || !DEMO_EMAIL || !DEMO_PASSWORD) {
  throw new Error('Missing required Supabase or Demo Principal env vars in .env');
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const createdWorkflowRunIds = [];
const results = [];
let authUserId = null;

async function triggerAndWait(workflowName, payload, actorRole, timeoutMs = 25000) {
  const { data: inserted, error: insertErr } = await supabase
    .from('workflow_runs')
    .insert({
      school_id: SCHOOL_ID,
      workflow_name: workflowName,
      status: 'PENDING',
      payload: {
        ...payload,
        _actor_role: actorRole,
      },
      triggered_by: authUserId,
    })
    .select('*')
    .single();

  if (insertErr) {
    throw new Error(insertErr.message);
  }

  createdWorkflowRunIds.push(inserted.id);

  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1500));
    const { data: row, error: pollErr } = await supabase
      .from('workflow_runs')
      .select('*')
      .eq('id', inserted.id)
      .single();

    if (pollErr) {
      throw new Error(`Polling error: ${pollErr.message}`);
    }
    if (row.status === 'COMPLETED' || row.status === 'FAILED') {
      return row;
    }
  }

  throw new Error(
    `Timeout after ${Math.round(timeoutMs / 1000)}s waiting for ${workflowName} (run ${inserted.id} stayed PENDING — verify n8n workflows are active & pg_net trigger URL matches)`
  );
}

async function runCase(id, name, fn) {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  try {
    const detail = await fn();
    const durationMs = Date.now() - t0;
    results.push({ id, name, status: 'PASS', durationMs, startedAt, detail: detail ?? 'OK' });
    console.log(`[PASS] ${id} - ${name} (${durationMs}ms)${detail ? ` -> ${detail}` : ''}`);
  } catch (err) {
    const durationMs = Date.now() - t0;
    const message = err instanceof Error ? err.message : String(err);
    results.push({ id, name, status: 'FAIL', durationMs, startedAt, detail: message });
    console.log(`[FAIL] ${id} - ${name} (${durationMs}ms) -> ${message}`);
  }
}

async function getTestStudentByAdm(admNo) {
  const { data } = await supabase
    .from('students')
    .select('*, guardians(*), fee_invoices(*)')
    .eq('school_id', SCHOOL_ID)
    .eq('admission_number', admNo)
    .maybeSingle();
  return data;
}

async function cleanupTestRows() {
  console.log('\nCleaning up synthetic test rows (ADM-TEST-%, UTR-TEST-%)...');
  try {
    const { data: testStudents } = await supabase
      .from('students')
      .select('id')
      .eq('school_id', SCHOOL_ID)
      .like('admission_number', 'ADM-TEST-%');

    const studentIds = (testStudents ?? []).map((s) => s.id);
    if (studentIds.length > 0) {
      await supabase.from('reminders').delete().in('student_id', studentIds);
      const { data: testPayments } = await supabase
        .from('payments')
        .select('id')
        .in('student_id', studentIds);
      const paymentIds = (testPayments ?? []).map((p) => p.id);
      if (paymentIds.length > 0) {
        await supabase.from('payment_allocations').delete().in('payment_id', paymentIds);
        await supabase.from('reconciliations').delete().in('payment_id', paymentIds);
        await supabase.from('payments').delete().in('id', paymentIds);
      }
      await supabase.from('fee_invoices').delete().in('student_id', studentIds);
      await supabase.from('guardians').delete().in('student_id', studentIds);
      await supabase.from('students').delete().in('id', studentIds);
    }

    const { data: testTxs } = await supabase
      .from('bank_transactions')
      .select('id')
      .eq('school_id', SCHOOL_ID)
      .like('bank_reference', 'UTR-TEST-%');
    const txIds = (testTxs ?? []).map((t) => t.id);
    if (txIds.length > 0) {
      await supabase.from('reconciliations').delete().in('bank_transaction_id', txIds);
      await supabase.from('bank_transactions').delete().in('id', txIds);
    }

    await supabase
      .from('payments')
      .delete()
      .eq('school_id', SCHOOL_ID)
      .like('transaction_reference', 'UTR-TEST-%');

    if (createdWorkflowRunIds.length > 0) {
      await supabase.from('workflow_runs').delete().in('id', createdWorkflowRunIds);
    }
  } catch (err) {
    console.warn('Cleanup warning:', err instanceof Error ? err.message : String(err));
  }
}

async function main() {
  const suiteStart = new Date();
  console.log(`Authenticating as ${DEMO_EMAIL}...`);
  const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
    email: DEMO_EMAIL,
    password: DEMO_PASSWORD,
  });
  if (authErr || !authData.user) {
    throw new Error(`Authentication failed: ${authErr?.message ?? 'No user returned'}`);
  }
  authUserId = authData.user.id;
  console.log(`Authenticated: ${authData.user.email} (${authUserId})\n`);

  // TC-01
  await runCase('TC-01', 'WF01 Valid Student & Invoice Import', async () => {
    const run = await triggerAndWait(
      'WF01_FEE_IMPORT',
      {
        rows: [
          {
            admission_number: 'ADM-TEST-9001',
            student_name: 'Test Student One',
            grade: 'Grade 9',
            section: 'A',
            guardian_name: 'Test Guardian One',
            guardian_contact: '+919876543210',
            consent_status: 'GRANTED',
            invoice_number: 'INV-TEST-9001',
            due_date: '2026-11-15',
            total_amount: 40000,
          },
          {
            admission_number: 'ADM-TEST-9002',
            student_name: 'Test Student Two',
            grade: 'Grade 10',
            section: 'B',
            guardian_name: 'Test Guardian Two',
            guardian_contact: '+919876543211',
            consent_status: 'GRANTED',
            invoice_number: 'INV-TEST-9002A',
            due_date: '2026-10-15',
            total_amount: 15000,
          },
          {
            admission_number: 'ADM-TEST-9002',
            student_name: 'Test Student Two',
            grade: 'Grade 10',
            section: 'B',
            guardian_name: 'Test Guardian Two',
            guardian_contact: '+919876543211',
            consent_status: 'GRANTED',
            invoice_number: 'INV-TEST-9002B',
            due_date: '2026-11-15',
            total_amount: 15000,
          },
        ],
      },
      'FINANCE_MANAGER'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    if (Number(run.result_payload?.inserted ?? 0) !== 2) {
      throw new Error(`Expected inserted === 2, got ${JSON.stringify(run.result_payload)}`);
    }
    return `inserted=${run.result_payload.inserted}`;
  });

  // TC-02
  await runCase('TC-02', 'WF01 Duplicate Student Idempotency', async () => {
    const run = await triggerAndWait(
      'WF01_FEE_IMPORT',
      {
        rows: [
          {
            admission_number: 'ADM-TEST-9001',
            student_name: 'Test Student One',
            grade: 'Grade 9',
            section: 'A',
            guardian_name: 'Test Guardian One',
            guardian_contact: '+919876543210',
            consent_status: 'GRANTED',
            invoice_number: 'INV-TEST-9001',
            due_date: '2026-11-15',
            total_amount: 40000,
          },
        ],
      },
      'FINANCE_MANAGER'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    const inserted = Number(run.result_payload?.inserted ?? -1);
    const updated = Number(run.result_payload?.updated ?? 0);
    if (inserted !== 0 || updated < 1) {
      throw new Error(`Expected inserted=0, updated>=1; got ${JSON.stringify(run.result_payload)}`);
    }
    return `inserted=${inserted}, updated=${updated}`;
  });

  // TC-03
  await runCase('TC-03', 'WF01 Missing Student Identifier & Invalid Row', async () => {
    const run = await triggerAndWait(
      'WF01_FEE_IMPORT',
      {
        rows: [
          {
            admission_number: '',
            student_name: 'Invalid Missing Adm',
            grade: 'Grade 8',
            section: 'A',
            guardian_name: 'Test Error',
            guardian_contact: '+919800000000',
            consent_status: 'GRANTED',
            invoice_number: 'INV-TEST-ERR-01',
            due_date: '2026-12-20',
            total_amount: 25000,
          },
        ],
      },
      'SCHOOL_ADMIN'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    const rejected = Number(run.result_payload?.rejected_count ?? run.result_payload?.rejected ?? 0);
    if (rejected !== 1) {
      throw new Error(`Expected rejected_count === 1, got ${JSON.stringify(run.result_payload)}`);
    }
    return `rejected_count=${rejected}`;
  });

  // TC-04
  await runCase('TC-04', 'WF02 Exact Payment Match', async () => {
    const run = await triggerAndWait(
      'WF02_PAYMENT_RECONCILIATION',
      {
        transactions: [
          {
            bank_reference: 'UTR-TEST-EXACT-01',
            date: '2026-12-05',
            amount: 40000,
            description: 'UPI/ADM-TEST-9001/FEES',
          },
        ],
      },
      'FINANCE_MANAGER'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);

    const { data: tx } = await supabase
      .from('bank_transactions')
      .select('id')
      .eq('school_id', SCHOOL_ID)
      .eq('bank_reference', 'UTR-TEST-EXACT-01')
      .single();
    const { data: recon } = await supabase
      .from('reconciliations')
      .select('*')
      .eq('bank_transaction_id', tx.id)
      .single();

    if (recon.match_status !== 'MATCHED' || recon.reviewed_by !== 'SYSTEM_DETERMINISTIC') {
      throw new Error(`Unexpected reconciliation: ${JSON.stringify(recon)}`);
    }
    const { data: inv } = await supabase
      .from('fee_invoices')
      .select('status')
      .eq('invoice_number', 'INV-TEST-9001')
      .single();
    if (inv.status !== 'PAID') throw new Error(`Expected INV-TEST-9001 PAID, got ${inv.status}`);
    return `match_status=${recon.match_status}, inv_status=${inv.status}`;
  });

  // TC-05
  await runCase('TC-05', 'WF02 Duplicate Bank Reference', async () => {
    const run = await triggerAndWait(
      'WF02_PAYMENT_RECONCILIATION',
      {
        transactions: [
          {
            bank_reference: 'UTR-TEST-EXACT-01',
            date: '2026-12-05',
            amount: 40000,
            description: 'UPI/ADM-TEST-9001/FEES',
          },
        ],
      },
      'FINANCE_MANAGER'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    const { count } = await supabase
      .from('payments')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', SCHOOL_ID)
      .eq('transaction_reference', 'UTR-TEST-EXACT-01');
    if (count !== 1) throw new Error(`Expected 1 payment row, found ${count}`);
    return `payments_count=${count}`;
  });

  // TC-06
  await runCase('TC-06', 'WF02 Ambiguous / Possible Match AI Classification', async () => {
    const run = await triggerAndWait(
      'WF02_PAYMENT_RECONCILIATION',
      {
        transactions: [
          {
            bank_reference: 'UTR-TEST-AMB-02',
            date: '2026-12-05',
            amount: 10000,
            description: 'NEFT PARTIAL FEE TEST STUDENT',
          },
        ],
      },
      'FINANCE_MANAGER'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    const { data: tx } = await supabase
      .from('bank_transactions')
      .select('id')
      .eq('school_id', SCHOOL_ID)
      .eq('bank_reference', 'UTR-TEST-AMB-02')
      .single();
    const { data: recon } = await supabase
      .from('reconciliations')
      .select('*')
      .eq('bank_transaction_id', tx.id)
      .single();
    if (!['POSSIBLE_MATCH', 'UNMATCHED'].includes(recon.match_status) || !recon.ai_notes) {
      throw new Error(`Unexpected classification: ${JSON.stringify(recon)}`);
    }
    return `match_status=${recon.match_status}`;
  });

  // TC-07
  await runCase('TC-07', 'WF02 Unmatched Transaction', async () => {
    const run = await triggerAndWait(
      'WF02_PAYMENT_RECONCILIATION',
      {
        transactions: [
          {
            bank_reference: 'UTR-TEST-UNM-03',
            date: '2026-12-05',
            amount: 7777,
            description: 'IMPS RANDOM TRANSFER 9911',
          },
        ],
      },
      'FINANCE_MANAGER'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    const { data: tx } = await supabase
      .from('bank_transactions')
      .select('id')
      .eq('school_id', SCHOOL_ID)
      .eq('bank_reference', 'UTR-TEST-UNM-03')
      .single();
    const { data: recon } = await supabase
      .from('reconciliations')
      .select('match_status')
      .eq('bank_transaction_id', tx.id)
      .single();
    if (recon.match_status !== 'UNMATCHED') {
      throw new Error(`Expected UNMATCHED, got ${recon.match_status}`);
    }
    return `match_status=${recon.match_status}`;
  });

  // TC-08
  await runCase('TC-08', 'WF05 Human-Approved Partial Payment', async () => {
    const st2 = await getTestStudentByAdm('ADM-TEST-9002');
    if (!st2) throw new Error('ADM-TEST-9002 not found (depends on TC-01)');
    const { data: tx } = await supabase
      .from('bank_transactions')
      .select('id')
      .eq('school_id', SCHOOL_ID)
      .eq('bank_reference', 'UTR-TEST-AMB-02')
      .maybeSingle();
    const { data: recon } = tx
      ? await supabase.from('reconciliations').select('id').eq('bank_transaction_id', tx.id).maybeSingle()
      : { data: null };

    const run = await triggerAndWait(
      'WF05_PAYMENT_UPDATE',
      {
        student_id: st2.id,
        transaction_reference: 'UTR-TEST-AMB-02',
        amount: 10000,
        payment_date: '2026-12-05',
        approved_by: 'finance@gnanovademo.edu.in',
        reconciliation_id: recon?.id ?? null,
      },
      'FINANCE_MANAGER'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);

    const { data: invA } = await supabase
      .from('fee_invoices')
      .select('status, paid_amount')
      .eq('invoice_number', 'INV-TEST-9002A')
      .single();
    if (invA.status !== 'PARTIAL' || Number(invA.paid_amount) !== 10000) {
      throw new Error(`Expected PARTIAL / 10000, got ${JSON.stringify(invA)}`);
    }
    return `INV-TEST-9002A=${invA.status} (${invA.paid_amount})`;
  });

  // TC-09
  await runCase('TC-09', 'WF05 Multi-Invoice FIFO Settlement', async () => {
    const st2 = await getTestStudentByAdm('ADM-TEST-9002');
    if (!st2) throw new Error('ADM-TEST-9002 not found (depends on TC-01)');
    const run = await triggerAndWait(
      'WF05_PAYMENT_UPDATE',
      {
        student_id: st2.id,
        transaction_reference: 'UTR-TEST-MULTI-04',
        amount: 20000,
        payment_date: '2026-12-05',
        approved_by: 'finance@gnanovademo.edu.in',
      },
      'FINANCE_MANAGER'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    const { data: invs } = await supabase
      .from('fee_invoices')
      .select('invoice_number, status')
      .in('invoice_number', ['INV-TEST-9002A', 'INV-TEST-9002B']);
    const notPaid = (invs ?? []).filter((i) => i.status !== 'PAID');
    if ((invs ?? []).length !== 2 || notPaid.length > 0) {
      throw new Error(`Expected both invoices PAID, got ${JSON.stringify(invs)}`);
    }
    return 'INV-TEST-9002A=PAID, INV-TEST-9002B=PAID';
  });

  // TC-10
  await runCase('TC-10', 'WF03 Outstanding Fee Ageing Analysis', async () => {
    const run = await triggerAndWait('WF03_OUTSTANDING_ANALYSIS', {}, 'PRINCIPAL');
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    if (
      !run.result_payload?.ageing_buckets ||
      !run.result_payload?.ai_commentary?.executive_summary
    ) {
      throw new Error(`Missing ageing_buckets or executive_summary in ${JSON.stringify(run.result_payload)}`);
    }
    return 'ageing_buckets + executive_summary present';
  });

  // TC-11
  await runCase('TC-11', 'WF04 Reminder Without Guardian Consent', async () => {
    const st1 = await getTestStudentByAdm('ADM-TEST-9001');
    if (!st1) throw new Error('ADM-TEST-9001 not found (depends on TC-01)');
    await supabase
      .from('guardians')
      .update({ consent_status: 'REVOKED' })
      .eq('student_id', st1.id);
    await supabase.from('fee_invoices').upsert(
      {
        student_id: st1.id,
        invoice_number: 'INV-TEST-9001-DUE',
        due_date: '2026-10-01',
        total_amount: 10000,
        paid_amount: 0,
        status: 'OVERDUE',
      },
      { onConflict: 'invoice_number' }
    );
    const run = await triggerAndWait(
      'WF04_COLLECTION_REMINDER',
      { mode: 'preview', student_ids: [st1.id], channel: 'WHATSAPP' },
      'SCHOOL_ADMIN'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    const { data: rem } = await supabase
      .from('reminders')
      .select('status')
      .eq('student_id', st1.id)
      .order('id', { ascending: false })
      .limit(1)
      .single();
    if (rem.status !== 'BLOCKED_NO_CONSENT') {
      throw new Error(`Expected BLOCKED_NO_CONSENT, got ${rem.status}`);
    }
    return `status=${rem.status}`;
  });

  // TC-12
  await runCase('TC-12', 'WF04 Reminder to Invalid Contact', async () => {
    const st1 = await getTestStudentByAdm('ADM-TEST-9001');
    if (!st1) throw new Error('ADM-TEST-9001 not found (depends on TC-01)');
    await supabase
      .from('guardians')
      .update({ consent_status: 'GRANTED', contact: '12345' })
      .eq('student_id', st1.id);
    const run = await triggerAndWait(
      'WF04_COLLECTION_REMINDER',
      { mode: 'preview', student_ids: [st1.id], channel: 'WHATSAPP' },
      'SCHOOL_ADMIN'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    const { data: rem } = await supabase
      .from('reminders')
      .select('status')
      .eq('student_id', st1.id)
      .order('id', { ascending: false })
      .limit(1)
      .single();
    if (rem.status !== 'BLOCKED_INVALID_CONTACT') {
      throw new Error(`Expected BLOCKED_INVALID_CONTACT, got ${rem.status}`);
    }
    return `status=${rem.status}`;
  });

  // TC-13
  await runCase('TC-13', 'WF04 Valid Preview + Duplicate Prevention', async () => {
    const st1 = await getTestStudentByAdm('ADM-TEST-9001');
    if (!st1) throw new Error('ADM-TEST-9001 not found (depends on TC-01)');
    await supabase
      .from('guardians')
      .update({ consent_status: 'GRANTED', contact: '+919876543210' })
      .eq('student_id', st1.id);
    await triggerAndWait(
      'WF04_COLLECTION_REMINDER',
      { mode: 'preview', student_ids: [st1.id], channel: 'WHATSAPP' },
      'SCHOOL_ADMIN'
    );
    await triggerAndWait(
      'WF04_COLLECTION_REMINDER',
      { mode: 'preview', student_ids: [st1.id], channel: 'WHATSAPP' },
      'SCHOOL_ADMIN'
    );
    const { data: rems } = await supabase
      .from('reminders')
      .select('id, status')
      .eq('student_id', st1.id)
      .eq('status', 'PENDING_APPROVAL');
    if ((rems ?? []).length !== 1) {
      throw new Error(`Expected 1 PENDING_APPROVAL row, found ${(rems ?? []).length}`);
    }
    return `pending_approval_count=${rems.length}`;
  });

  // TC-14
  await runCase('TC-14', 'WF04 Routine Finance Manager Approval + Dispatch', async () => {
    const st1 = await getTestStudentByAdm('ADM-TEST-9001');
    if (!st1) throw new Error('ADM-TEST-9001 not found (depends on TC-01)');
    await supabase
      .from('reminders')
      .update({ status: 'APPROVED', approved_by: 'finance@gnanovademo.edu.in' })
      .eq('student_id', st1.id)
      .eq('status', 'PENDING_APPROVAL');
    const run = await triggerAndWait(
      'WF04_COLLECTION_REMINDER',
      { mode: 'dispatch', channel: 'WHATSAPP', is_escalation: false },
      'FINANCE_MANAGER'
    );
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    return 'routine dispatch COMPLETED by FINANCE_MANAGER';
  });

  // TC-15
  await runCase('TC-15', 'WF06 Daily Collection Report', async () => {
    const run = await triggerAndWait('WF06_DAILY_REPORT', {}, 'PRINCIPAL');
    if (run.status !== 'COMPLETED') throw new Error(`Expected COMPLETED, got ${run.status}`);
    if (
      run.result_payload?.collection_rate_pct === undefined ||
      !run.result_payload?.executive_brief
    ) {
      throw new Error(`Missing collection_rate_pct or executive_brief in ${JSON.stringify(run.result_payload)}`);
    }
    return `rate=${run.result_payload.collection_rate_pct}%`;
  });

  // TC-16
  await runCase('TC-16', 'WF07 Global Error Handler & Exception Scan', async () => {
    const st1 = await getTestStudentByAdm('ADM-TEST-9001');
    const run = await triggerAndWait(
      'WF05_PAYMENT_UPDATE',
      {
        student_id: st1?.id ?? '00000000-0000-0000-0000-000000000000',
        transaction_reference: 'UTR-TEST-NEG-05',
        amount: -500,
        payment_date: '2026-12-05',
        approved_by: 'finance@gnanovademo.edu.in',
      },
      'FINANCE_MANAGER'
    );
    if (run.status !== 'FAILED') throw new Error(`Expected FAILED, got ${run.status}`);
    const scanRun = await triggerAndWait('WF07_GLOBAL_ERROR_HANDLER', {}, 'PRINCIPAL');
    if (scanRun.status !== 'COMPLETED') {
      throw new Error(`Expected WF07 scan COMPLETED, got ${scanRun.status}`);
    }
    const { data: exc } = await supabase
      .from('audit_logs')
      .select('action')
      .eq('school_id', SCHOOL_ID)
      .in('action', ['WORKFLOW_EXCEPTION', 'EXCEPTION_SUMMARY_UPDATED'])
      .limit(1)
      .maybeSingle();
    if (!exc) throw new Error('Expected WORKFLOW_EXCEPTION or EXCEPTION_SUMMARY_UPDATED in audit_logs');
    return 'FAILED + WF07 scan + audit logged';
  });

  // TC-17
  await runCase('TC-17', 'RBAC Block — Principal on Bank Import & Routine Reminder Dispatch', async () => {
    let blockedBank = '';
    try {
      await triggerAndWait('WF02_PAYMENT_RECONCILIATION', { transactions: [] }, 'PRINCIPAL', 5000);
    } catch (err) {
      blockedBank = err instanceof Error ? err.message : String(err);
    }
    if (!blockedBank.includes('RBAC_DENIED')) {
      throw new Error(`Expected RBAC_DENIED on WF02, got: ${blockedBank || 'NO ERROR'}`);
    }

    let blockedRoutineDispatch = '';
    try {
      await triggerAndWait(
        'WF04_COLLECTION_REMINDER',
        { mode: 'dispatch', channel: 'WHATSAPP', is_escalation: false },
        'PRINCIPAL',
        5000
      );
    } catch (err) {
      blockedRoutineDispatch = err instanceof Error ? err.message : String(err);
    }
    if (!blockedRoutineDispatch.includes('RBAC_DENIED')) {
      throw new Error(
        `Expected RBAC_DENIED on routine WF04 dispatch for PRINCIPAL, got: ${blockedRoutineDispatch || 'NO ERROR'}`
      );
    }
    return `bank=${blockedBank}; routine_wf04=${blockedRoutineDispatch}`;
  });

  // TC-18
  await runCase('TC-18', 'RBAC Block — School Admin on Reminder Dispatch & Payment Posting', async () => {
    let blockedDispatch = '';
    try {
      await triggerAndWait(
        'WF04_COLLECTION_REMINDER',
        { mode: 'dispatch', channel: 'WHATSAPP' },
        'SCHOOL_ADMIN',
        5000
      );
    } catch (err) {
      blockedDispatch = err instanceof Error ? err.message : String(err);
    }
    if (!blockedDispatch.includes('RBAC_DENIED')) {
      throw new Error(`Expected RBAC_DENIED for SCHOOL_ADMIN dispatch, got: ${blockedDispatch || 'NO ERROR'}`);
    }

    let blockedPay = '';
    try {
      await triggerAndWait(
        'WF05_PAYMENT_UPDATE',
        { amount: 15000, transaction_reference: 'UTR-TEST-RBAC-19' },
        'SCHOOL_ADMIN',
        5000
      );
    } catch (err) {
      blockedPay = err instanceof Error ? err.message : String(err);
    }
    if (!blockedPay.includes('RBAC_DENIED')) {
      throw new Error(`Expected RBAC_DENIED for SCHOOL_ADMIN payment, got: ${blockedPay || 'NO ERROR'}`);
    }
    return `dispatch=${blockedDispatch}; pay=${blockedPay}`;
  });

  // TC-19
  await runCase('TC-19', 'RBAC Block — System Admin on Financial Transactions & Reminder Dispatch', async () => {
    let blockedPay = '';
    try {
      await triggerAndWait(
        'WF05_PAYMENT_UPDATE',
        { amount: 12000, transaction_reference: 'UTR-TEST-SYS-19' },
        'SYSTEM_ADMIN',
        5000
      );
    } catch (err) {
      blockedPay = err instanceof Error ? err.message : String(err);
    }
    if (!blockedPay.includes('RBAC_DENIED')) {
      throw new Error(`Expected RBAC_DENIED for SYSTEM_ADMIN WF05, got: ${blockedPay || 'NO ERROR'}`);
    }

    let blockedDispatch = '';
    try {
      await triggerAndWait(
        'WF04_COLLECTION_REMINDER',
        { mode: 'dispatch', channel: 'EMAIL' },
        'SYSTEM_ADMIN',
        5000
      );
    } catch (err) {
      blockedDispatch = err instanceof Error ? err.message : String(err);
    }
    if (!blockedDispatch.includes('RBAC_DENIED')) {
      throw new Error(`Expected RBAC_DENIED for SYSTEM_ADMIN WF04, got: ${blockedDispatch || 'NO ERROR'}`);
    }
    return `pay=${blockedPay}; wf04=${blockedDispatch}`;
  });

  // TC-20
  await runCase('TC-20', 'RBAC Escalation — Principal High-Value Override (>= 25k)', async () => {
    let lowBlocked = '';
    try {
      await triggerAndWait(
        'WF05_PAYMENT_UPDATE',
        { amount: 10000, transaction_reference: 'UTR-TEST-RBAC-20A' },
        'PRINCIPAL',
        5000
      );
    } catch (err) {
      lowBlocked = err instanceof Error ? err.message : String(err);
    }
    if (!lowBlocked.includes('RBAC_DENIED')) {
      throw new Error(`Expected RBAC_DENIED for amount=10000, got: ${lowBlocked || 'NO ERROR'}`);
    }

    // Verify amount >= 25000 is permitted by DB RBAC gate (insert succeeds)
    const { data: highIns, error: highErr } = await supabase
      .from('workflow_runs')
      .insert({
        school_id: SCHOOL_ID,
        workflow_name: 'WF05_PAYMENT_UPDATE',
        status: 'PENDING',
        payload: {
          _actor_role: 'PRINCIPAL',
          amount: 25000,
          transaction_reference: 'UTR-TEST-RBAC-20B',
        },
        triggered_by: authUserId,
      })
      .select('id, status')
      .single();

    if (highErr) {
      throw new Error(`Expected amount >= 25000 to be permitted by RBAC gate, got: ${highErr.message}`);
    }
    createdWorkflowRunIds.push(highIns.id);
    return `amount=10000 blocked (${lowBlocked}); amount=25000 permitted by RBAC gate`;
  });

  // TC-21
  await runCase('TC-21', 'RBAC Block — Audit Log Deletion Forbidden', async () => {
    const { data: anyLog } = await supabase
      .from('audit_logs')
      .select('id')
      .eq('school_id', SCHOOL_ID)
      .limit(1)
      .maybeSingle();
    if (!anyLog) throw new Error('No audit_log row available to verify immutability');

    const { error: delErr } = await supabase
      .from('audit_logs')
      .delete()
      .eq('id', anyLog.id);

    // Ensure row still exists regardless of RLS silent 0-row delete or trigger exception
    const { data: stillExists } = await supabase
      .from('audit_logs')
      .select('id')
      .eq('id', anyLog.id)
      .maybeSingle();

    if (!stillExists) {
      throw new Error('Audit log deletion succeeded — audit_logs must remain immutable!');
    }
    return delErr ? `blocked by DB trigger/RLS: ${delErr.message}` : 'delete blocked (row preserved)';
  });

  await cleanupTestRows();

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  const totalMs = Date.now() - suiteStart.getTime();

  console.log('\n=== SUMMARY ===');
  console.table(
    results.map((r) => ({
      ID: r.id,
      Status: r.status,
      DurationMs: r.durationMs,
      Name: r.name,
    }))
  );
  console.log(`Passed: ${passed}/${results.length} | Failed: ${failed} | Total: ${totalMs}ms`);

  const reportLines = [
    '# Gnanova School OS — E2E & RBAC Test Report',
    '',
    `- **Executed At:** ${suiteStart.toISOString()}`,
    `- **Supabase URL:** ${SUPABASE_URL}`,
    `- **School ID:** \`${SCHOOL_ID}\``,
    `- **Summary:** **${passed}/${results.length} PASSED**, **${failed} FAILED** (${(totalMs / 1000).toFixed(1)}s)`,
    '',
    '| Test ID | Scenario | Status | Duration | Timestamp | Details |',
    '| :--- | :--- | :---: | ---: | :--- | :--- |',
    ...results.map(
      (r) =>
        `| ${r.id} | ${r.name} | **${r.status}** | ${r.durationMs} ms | ${r.startedAt} | ${String(r.detail).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')} |`
    ),
    '',
  ];

  fs.writeFileSync(path.join(cwd, 'TEST_REPORT.md'), reportLines.join('\n'), 'utf8');
  console.log(`Wrote TEST_REPORT.md to ${path.join(cwd, 'TEST_REPORT.md')}`);
}

main().catch(async (err) => {
  console.error('Fatal error:', err);
  await cleanupTestRows();
  process.exit(1);
});
