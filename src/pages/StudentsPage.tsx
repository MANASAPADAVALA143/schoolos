import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Papa from 'papaparse';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownUp,
  BellRing,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Search,
  UploadCloud,
  UserPlus,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import type { ConsentStatus, FeeStudentCsvRow } from '@/api/types';
import { useWorkflowPolling } from '@/hooks/useWorkflowPolling';
import {
  CSV_BATCH_SIZE,
  computeWorkflowTimeoutMs,
  runChunkedWorkflowBatches,
  type BatchExecutionProgress,
} from '@/lib/batchRunner';
import { formatINR } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TableSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

const REQUIRED_CSV_COLUMNS = [
  'admission_number',
  'student_name',
  'grade',
  'section',
  'guardian_name',
  'guardian_contact',
  'consent_status',
  'invoice_number',
  'due_date',
  'total_amount',
] as const;

const SAMPLE_STUDENT_FEE_CSV = `admission_number,student_name,grade,section,guardian_name,guardian_contact,consent_status,invoice_number,due_date,total_amount
GIS-2026-0101,Aarav Sharma,8,A,Vikram Sharma,+919848011223,GRANTED,INV-2026-0101,2026-10-15,64000
GIS-2026-0102,Ananya Reddy,7,B,Lakshmi Reddy,+919849022334,GRANTED,INV-2026-0102,2026-10-15,58000
GIS-2026-0103,Rohan Nair,10,A,Suresh Nair,+919845033445,PENDING,INV-2026-0103,2026-11-01,72000`;

export function StudentsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const canImportFeeCsv = hasPermission(role, 'fees.import');
  const canCreateStudent = hasPermission(role, 'students.create') && hasPermission(role, 'consent.manage');
  const canRequestStudentReminder = hasPermission(role, 'reminders.prepare');
  const { toast } = useToast();

  // School Admin Add Student & Guardian Consent Modal
  const [admissionModalOpen, setAdmissionModalOpen] = useState(false);
  const [admForm, setAdmForm] = useState<{
    name: string;
    admissionNumber: string;
    className: string;
    section: string;
    guardianName: string;
    guardianPhone: string;
    guardianEmail: string;
    consentStatus: ConsentStatus;
  }>({
    name: '',
    admissionNumber: '',
    className: 'Grade 8',
    section: 'A',
    guardianName: '',
    guardianPhone: '',
    guardianEmail: '',
    consentStatus: 'granted',
  });

  const createStudentMutation = useMutation({
    mutationFn: () =>
      api.upsertStudentAndGuardian(
        admForm,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      setAdmissionModalOpen(false);
      setAdmForm({
        name: '',
        admissionNumber: '',
        className: 'Grade 8',
        section: 'A',
        guardianName: '',
        guardianPhone: '',
        guardianEmail: '',
        consentStatus: 'granted',
      });
      void queryClient.invalidateQueries({ queryKey: ['students', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Admission & Consent Saved',
        description: 'Student, guardian contact, and communication consent recorded.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Failed to Save Student',
        description: err instanceof Error ? err.message : 'Unable to save student record.',
      });
    },
  });

  const [search, setSearch] = useState(searchParams.get('search') ?? '');
  const [grade, setGrade] = useState<string>('all');
  const [section, setSection] = useState<string>('all');
  const [status, setStatus] = useState<string>('all');
  const [balanceRange, setBalanceRange] = useState<string>('all');
  const [sortBy, setSortBy] = useState<
    'name' | 'grade' | 'outstandingBalance' | 'maxOverdueDays' | 'admissionNumber'
  >('outstandingBalance');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // WF01 CSV Import Modal State
  const [importOpen, setImportOpen] = useState(false);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [parsedRows, setParsedRows] = useState<FeeStudentCsvRow[]>([]);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [importRunId, setImportRunId] = useState<string | null>(null);
  const [reminderRunId, setReminderRunId] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchExecutionProgress | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const q = searchParams.get('search');
    if (q !== null) setSearch(q);
  }, [searchParams]);

  const minBalance =
    balanceRange === 'gt25k' ? 25000 : balanceRange === 'gt50k' ? 50000 : undefined;
  const maxBalance = balanceRange === 'zero' ? 0 : undefined;

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: [
      'students',
      schoolId,
      search,
      grade,
      section,
      status,
      balanceRange,
      sortBy,
      sortDir,
      page,
    ],
    queryFn: () =>
      api.getStudents({
        schoolId,
        search,
        grade,
        section,
        status,
        minBalance,
        maxBalance,
        sortBy,
        sortDir,
        page,
        pageSize,
      }),
  });

  const importPolling = useWorkflowPolling(importRunId, {
    timeoutMs: computeWorkflowTimeoutMs(parsedRows.length),
    onSuccess: (run) => {
      const rp = run.resultPayload ?? {};
      const inserted = Number(rp.inserted ?? rp.inserted_count ?? 0);
      const updated = Number(rp.updated ?? rp.updated_count ?? 0);
      const rejected = Number(rp.rejected ?? rp.rejected_count ?? 0);
      toast({
        variant: 'success',
        title: 'WF01 Fee & Student Import Completed',
        description: `Inserted: ${inserted} · Updated: ${updated} · Rejected: ${rejected}`,
      });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: () => {
      // Error toast is automatically shown by useWorkflowPolling (WF07 metadata)
    },
  });

  useWorkflowPolling(reminderRunId, {
    onSuccess: () => {
      setReminderRunId(null);
      setSelectedIds(new Set());
      toast({
        variant: 'success',
        title: 'Reminder Previews Generated',
        description: 'Redirecting to Reminder Centre for approval & dispatch.',
      });
      navigate('/reminders');
    },
    onError: () => {
      setReminderRunId(null);
    },
  });

  const importMutation = useMutation({
    mutationFn: (rows: FeeStudentCsvRow[]) =>
      api.importFeeStudentCsv(
        rows,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setImportRunId(res.runId);
      toast({
        variant: 'info',
        title: 'WF01 Fee Import Started',
        description: `Processing ${parsedRows.length} row(s) via n8n...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Failed to trigger WF01 Fee Import',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    },
  });

  const prepareReminderMutation = useMutation({
    mutationFn: (ids: string[]) =>
      api.previewReminders(
        ids,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      if (res.created) {
        setSelectedIds(new Set());
        toast({
          variant: 'success',
          title: `Prepared ${res.created.length} reminder draft(s)`,
          description: 'Redirecting to Reminder Centre for approval.',
        });
        navigate('/reminders');
        return;
      }
      setReminderRunId(res.runId);
      toast({
        variant: 'info',
        title: 'Generating Reminder Previews (WF04)',
        description: `Preparing consent-checked previews for ${selectedIds.size} student(s)...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Unable to prepare reminders',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    },
  });

  const parseCsvFile = (text: string, name: string) => {
    setImportRunId(null);
    setBatchProgress(null);
    setBatchError(null);
    Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase(),
      complete: (results) => {
        const fields = results.meta.fields ?? [];
        const missingCols = REQUIRED_CSV_COLUMNS.filter((c) => !fields.includes(c));
        if (missingCols.length > 0) {
          setCsvFileName(name);
          setParsedRows([]);
          setCsvErrors([`Missing required CSV columns: ${missingCols.join(', ')}`]);
          return;
        }

        const errors: string[] = [];
        const valid: FeeStudentCsvRow[] = [];

        results.data.forEach((raw, idx) => {
          const rowNum = idx + 2;
          const admission_number = (raw.admission_number ?? '').trim();
          const student_name = (raw.student_name ?? '').trim();
          const grade = (raw.grade ?? '').trim();
          const sectionVal = (raw.section ?? '').trim();
          const guardian_name = (raw.guardian_name ?? '').trim();
          const guardian_contact = (raw.guardian_contact ?? '').trim();
          const consentRaw = (raw.consent_status ?? 'PENDING').trim().toUpperCase();
          const invoice_number = (raw.invoice_number ?? '').trim();
          const due_date = (raw.due_date ?? '').trim();
          const amtNum = Number((raw.total_amount ?? '').replace(/[₹,\s]/g, ''));

          if (!admission_number || !student_name || !invoice_number) {
            errors.push(
              `Row ${rowNum}: admission_number, student_name, and invoice_number are required.`
            );
            return;
          }
          if (!grade || !sectionVal || !guardian_name || !guardian_contact) {
            errors.push(`Row ${rowNum}: grade, section, guardian_name, and guardian_contact are required.`);
            return;
          }
          if (!['GRANTED', 'PENDING', 'REVOKED'].includes(consentRaw)) {
            errors.push(
              `Row ${rowNum}: consent_status "${raw.consent_status}" must be GRANTED, PENDING, or REVOKED.`
            );
            return;
          }
          if (!due_date || Number.isNaN(Date.parse(due_date))) {
            errors.push(`Row ${rowNum}: invalid due_date "${due_date}". Use YYYY-MM-DD.`);
            return;
          }
          if (!Number.isFinite(amtNum) || amtNum <= 0) {
            errors.push(`Row ${rowNum}: total_amount "${raw.total_amount}" must be > 0.`);
            return;
          }

          valid.push({
            admission_number,
            student_name,
            grade: Number.isFinite(Number(grade)) ? Number(grade) : grade,
            section: sectionVal,
            guardian_name,
            guardian_contact,
            consent_status: consentRaw,
            invoice_number,
            due_date,
            total_amount: amtNum,
          });
        });

        setCsvFileName(name);
        setCsvErrors(errors);
        setParsedRows(valid);
      },
    });
  };

  const handleLoadDemoFeeCsv = async () => {
    try {
      const res = await fetch('/samples/demo-fee-import.csv');
      if (res.ok) {
        const text = await res.text();
        parseCsvFile(text, 'demo-fee-import.csv');
        return;
      }
    } catch {
      // Fallback to inline sample if static asset unavailable
    }
    parseCsvFile(SAMPLE_STUDENT_FEE_CSV, 'demo-fee-import.csv');
  };

  const handleDownloadSampleCsv = () => {
    const blob = new Blob([SAMPLE_STUDENT_FEE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_fee_student_import.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleSort = (col: typeof sortBy) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
    setPage(1);
  };

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const allOnPageSelected =
    items.length > 0 && items.every((st) => selectedIds.has(st.id));

  const toggleAllOnPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        items.forEach((st) => next.delete(st.id));
      } else {
        items.forEach((st) => next.add(st.id));
      }
      return next;
    });
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const batchCompleted =
    !batchRunning &&
    batchProgress !== null &&
    batchProgress.totalBatches > 1 &&
    batchProgress.failedBatches.length === 0 &&
    batchProgress.processedItems === batchProgress.totalItems;
  const importResult = batchCompleted
    ? (batchProgress.aggregatedMetrics as Record<string, unknown>)
    : importPolling.run?.resultPayload;

  const handleStartFeeImport = async () => {
    if (parsedRows.length === 0) return;
    setBatchError(null);
    setBatchProgress(null);

    if (parsedRows.length <= CSV_BATCH_SIZE) {
      importMutation.mutate(parsedRows);
      return;
    }

    setImportRunId(null);
    setBatchRunning(true);
    const controller = new AbortController();
    batchAbortRef.current = controller;

    try {
      const result = await runChunkedWorkflowBatches({
        items: parsedRows,
        chunkSize: CSV_BATCH_SIZE,
        perBatchTimeoutMs: computeWorkflowTimeoutMs(CSV_BATCH_SIZE),
        signal: controller.signal,
        triggerBatch: async (chunk) => {
          const res = await api.importFeeStudentCsv(
            chunk,
            { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
            schoolId
          );
          return res.runId;
        },
        onProgress: (p) => setBatchProgress(p),
      });

      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });

      if (result.failedBatches.length > 0) {
        const msg = `${result.failedBatches.length} of ${result.totalBatches} batch(es) failed (e.g. Batch ${result.failedBatches[0].batchIndex}: ${result.failedBatches[0].error}).`;
        setBatchError(msg);
        toast({
          variant: 'error',
          title: 'Chunked Fee Import Partially Completed',
          description: msg,
        });
      } else {
        toast({
          variant: 'success',
          title: 'WF01 Bulk Import Completed',
          description: `Processed ${result.totalItems} rows across ${result.totalBatches} batch(es).`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk fee import aborted.';
      setBatchError(msg);
      toast({
        variant: 'error',
        title: 'Bulk Fee Import Stopped',
        description: msg,
      });
    } finally {
      batchAbortRef.current = null;
      setBatchRunning(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Student Fee Register
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            {total} student(s) · Click any student row to inspect invoices &amp; payment timeline
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canCreateStudent && (
            <Button
              variant="gold"
              size="sm"
              onClick={() => setAdmissionModalOpen(true)}
            >
              <UserPlus className="h-3.5 w-3.5" />
              Add Student &amp; Consent
            </Button>
          )}
          {canImportFeeCsv ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setImportOpen(true);
                setImportRunId(null);
                setBatchProgress(null);
                setBatchError(null);
              }}
            >
              <UploadCloud className="h-3.5 w-3.5" />
              Import Fee &amp; Student CSV
            </Button>
          ) : (
            <Badge variant="gold">
              PRINCIPAL · View Only (Finance / School Admin manage imports)
            </Badge>
          )}
          {canRequestStudentReminder && selectedIds.size > 0 && (
            <Button
              variant="gold"
              size="sm"
              disabled={prepareReminderMutation.isPending || Boolean(reminderRunId)}
              onClick={() => prepareReminderMutation.mutate(Array.from(selectedIds))}
            >
              <BellRing className="h-3.5 w-3.5" />
              {reminderRunId
                ? 'Generating Previews...'
                : `Request Reminder (${selectedIds.size})`}
            </Button>
          )}
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, admission no., guardian..."
              className="pl-8 text-xs"
            />
          </div>

          <Select
            value={grade}
            onValueChange={(v) => {
              setGrade(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All Grades" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Grades</SelectItem>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((g) => (
                <SelectItem key={g} value={String(g)}>
                  Grade {g}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={section}
            onValueChange={(v) => {
              setSection(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All Sections" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Sections</SelectItem>
              <SelectItem value="A">Section A</SelectItem>
              <SelectItem value="B">Section B</SelectItem>
              <SelectItem value="C">Section C</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All Statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="paid">Paid</SelectItem>
              <SelectItem value="partial">Partial</SelectItem>
              <SelectItem value="overdue">Overdue</SelectItem>
              <SelectItem value="unpaid">Unpaid</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={balanceRange}
            onValueChange={(v) => {
              setBalanceRange(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="Balance Range" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any Balance</SelectItem>
              <SelectItem value="gt25k">Above ₹25,000</SelectItem>
              <SelectItem value="gt50k">Above ₹50,000</SelectItem>
              <SelectItem value="zero">Zero Balance (Paid)</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {/* Table */}
      <Card>
        {isLoading ? (
          <TableSkeleton rows={8} />
        ) : isError ? (
          <div className="p-4">
            <ErrorState
              title="Failed to load Student Fee Register"
              message={error instanceof Error ? error.message : undefined}
              onRetry={() => refetch()}
            />
          </div>
        ) : items.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No matching students"
              description="Import a fee & student CSV or adjust your grade, section, and status filters."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setGrade('all');
                    setSection('all');
                    setStatus('all');
                    setBalanceRange('all');
                  }}
                >
                  Reset Filters
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#F5F7FA]/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="w-10 px-4 py-3">
                      <Checkbox
                        checked={allOnPageSelected}
                        onCheckedChange={toggleAllOnPage}
                        aria-label="Select all students on page"
                      />
                    </th>
                    <th className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('admissionNumber')}
                        className="inline-flex items-center gap-1 hover:text-[#0B1F3A]"
                      >
                        Adm No. <ArrowDownUp className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('name')}
                        className="inline-flex items-center gap-1 hover:text-[#0B1F3A]"
                      >
                        Student <ArrowDownUp className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('grade')}
                        className="inline-flex items-center gap-1 hover:text-[#0B1F3A]"
                      >
                        Class <ArrowDownUp className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">Guardian &amp; Consent</th>
                    <th className="px-3 py-3 text-right">Demand</th>
                    <th className="px-3 py-3 text-right">Paid</th>
                    <th className="px-3 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('outstandingBalance')}
                        className="inline-flex items-center gap-1 hover:text-[#0B1F3A]"
                      >
                        Outstanding <ArrowDownUp className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('maxOverdueDays')}
                        className="inline-flex items-center gap-1 hover:text-[#0B1F3A]"
                      >
                        Overdue <ArrowDownUp className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((st) => (
                    <tr
                      key={st.id}
                      onClick={() => navigate(`/students/${st.id}`)}
                      className="cursor-pointer transition-colors hover:bg-[#F6EFE2]/35"
                    >
                      <td
                        className="px-4 py-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={selectedIds.has(st.id)}
                          onCheckedChange={() => toggleRow(st.id)}
                          aria-label={`Select ${st.name}`}
                        />
                      </td>
                      <td className="px-3 py-3 font-mono text-[11px] text-slate-600">
                        {st.admissionNumber}
                      </td>
                      <td className="px-3 py-3 font-semibold text-[#0B1F3A]">{st.name}</td>
                      <td className="px-3 py-3 text-slate-600">
                        Gr {st.grade || '—'}-{st.section}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-700">{st.guardianName}</span>
                          {!st.isContactValid && (
                            <span title="Invalid phone number">
                              <AlertCircle className="h-3.5 w-3.5 text-rose-500" />
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-400">
                          Consent: {st.consentStatus.toUpperCase()}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-600">
                        {formatINR(st.totalDemand)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-[#0F766E]">
                        {formatINR(st.totalPaid)}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums text-[#0B1F3A]">
                        {formatINR(st.outstandingBalance)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-600">
                        {st.maxOverdueDays > 0 ? `${st.maxOverdueDays}d` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {st.status === 'paid' && <Badge variant="teal">Paid</Badge>}
                        {st.status === 'partial' && <Badge variant="amber">Partial</Badge>}
                        {(st.status === 'overdue' || st.status === 'unpaid') && (
                          <Badge variant="rose">Overdue</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
              <span>
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of{' '}
                <strong className="text-[#0B1F3A]">{total}</strong> students
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </Button>
                <span className="tabular-nums">
                  Page {page} / {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      {/* School Admin: Add Student, Guardian & Communication Consent Modal */}
      <Dialog open={admissionModalOpen} onOpenChange={setAdmissionModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New Student Admission &amp; Consent Record</DialogTitle>
            <DialogDescription>
              School Admin operational workflow: enroll student, link primary guardian, and set fee communication consent.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              createStudentMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Admission Number *</label>
                <Input
                  required
                  value={admForm.admissionNumber}
                  onChange={(e) => setAdmForm((p) => ({ ...p, admissionNumber: e.target.value }))}
                  placeholder="GIS-2026-0999"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Student Full Name *</label>
                <Input
                  required
                  value={admForm.name}
                  onChange={(e) => setAdmForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Aarav Verma"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Class / Grade *</label>
                <Input
                  required
                  value={admForm.className}
                  onChange={(e) => setAdmForm((p) => ({ ...p, className: e.target.value }))}
                  placeholder="Grade 8"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Section *</label>
                <Input
                  required
                  value={admForm.section}
                  onChange={(e) => setAdmForm((p) => ({ ...p, section: e.target.value }))}
                  placeholder="A"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Guardian Name</label>
                <Input
                  value={admForm.guardianName}
                  onChange={(e) => setAdmForm((p) => ({ ...p, guardianName: e.target.value }))}
                  placeholder="Rajesh Verma"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Guardian Phone (+91...)</label>
                <Input
                  value={admForm.guardianPhone}
                  onChange={(e) => setAdmForm((p) => ({ ...p, guardianPhone: e.target.value }))}
                  placeholder="+919848011223"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Guardian Email</label>
                <Input
                  type="email"
                  value={admForm.guardianEmail}
                  onChange={(e) => setAdmForm((p) => ({ ...p, guardianEmail: e.target.value }))}
                  placeholder="parent@example.in"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Reminder Consent</label>
                <Select
                  value={admForm.consentStatus}
                  onValueChange={(v) =>
                    setAdmForm((p) => ({ ...p, consentStatus: v as ConsentStatus }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="granted">GRANTED (Allowed)</SelectItem>
                    <SelectItem value="pending">PENDING</SelectItem>
                    <SelectItem value="revoked">REVOKED (Opted Out)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setAdmissionModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="gold" size="sm" disabled={createStudentMutation.isPending}>
                {createStudentMutation.isPending ? 'Saving...' : 'Save Admission & Consent'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Import Fee & Student CSV Modal (WF01_FEE_IMPORT) */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import Fee &amp; Student CSV (WF01)</DialogTitle>
            <DialogDescription>
              Required columns: admission_number, student_name, grade, section, guardian_name,
              guardian_contact, consent_status, invoice_number, due_date, total_amount
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-[#C9A96E] bg-[#F6EFE2]/50 px-4 py-2.5 text-xs font-medium text-[#0B1F3A] hover:bg-[#F6EFE2]">
                <UploadCloud className="h-4 w-4 text-[#9A7838]" />
                <span>{csvFileName ? `Selected: ${csvFileName}` : 'Choose .csv file'}</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const reader = new FileReader();
                    reader.onload = (ev) =>
                      parseCsvFile(String(ev.target?.result ?? ''), f.name);
                    reader.readAsText(f);
                    e.target.value = '';
                  }}
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="gold" size="sm" onClick={handleLoadDemoFeeCsv}>
                  Load Demo Fee CSV
                </Button>
                <Button variant="outline" size="sm" onClick={handleDownloadSampleCsv}>
                  <Download className="h-3.5 w-3.5" />
                  Download Sample CSV
                </Button>
              </div>
            </div>

            {csvErrors.length > 0 && (
              <div className="max-h-32 overflow-y-auto rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <p className="mb-1 flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Validation Errors ({csvErrors.length})
                </p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {csvErrors.slice(0, 10).map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            {parsedRows.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
                <p className="mb-2 text-xs font-semibold text-[#0B1F3A]">
                  {parsedRows.length} validated row(s) ready for WF01_FEE_IMPORT
                </p>
                <div className="max-h-44 overflow-auto">
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1.5 pr-2">Adm No</th>
                        <th className="py-1.5 pr-2">Student</th>
                        <th className="py-1.5 pr-2">Class</th>
                        <th className="py-1.5 pr-2">Invoice</th>
                        <th className="py-1.5 pr-2">Due Date</th>
                        <th className="py-1.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70">
                      {parsedRows.slice(0, 8).map((r, i) => (
                        <tr key={i}>
                          <td className="py-1.5 pr-2 font-mono">{r.admission_number}</td>
                          <td className="py-1.5 pr-2 font-medium text-[#0B1F3A]">
                            {r.student_name}
                          </td>
                          <td className="py-1.5 pr-2">
                            {r.grade}-{r.section}
                          </td>
                          <td className="py-1.5 pr-2 font-mono">{r.invoice_number}</td>
                          <td className="py-1.5 pr-2">{r.due_date}</td>
                          <td className="py-1.5 text-right font-semibold tabular-nums">
                            {formatINR(r.total_amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {batchRunning && batchProgress && (
              <div className="space-y-2 rounded-xl border border-[#C9A96E] bg-[#F6EFE2]/60 p-3 text-xs text-[#0B1F3A]">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium">
                    <Loader2 className="h-4 w-4 animate-spin text-[#9A7838]" />
                    Batch {batchProgress.currentBatch} of {batchProgress.totalBatches} ·{' '}
                    {batchProgress.processedItems} / {batchProgress.totalItems} rows
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => batchAbortRef.current?.abort()}
                  >
                    Cancel
                  </Button>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full bg-[#0F766E] transition-all"
                    style={{
                      width: `${Math.round(
                        (batchProgress.processedItems / Math.max(batchProgress.totalItems, 1)) * 100
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {!batchRunning && importPolling.isRunning && (
              <div className="flex items-center gap-2 rounded-xl border border-[#C9A96E] bg-[#F6EFE2]/60 p-3 text-xs text-[#0B1F3A]">
                <Loader2 className="h-4 w-4 animate-spin text-[#9A7838]" />
                <span>
                  {importPolling.statusMessage || 'Tracking WF01_FEE_IMPORT via Supabase Realtime...'}
                </span>
              </div>
            )}

            {(batchError || importPolling.isFailed || importPolling.isTimedOut || importPolling.error) && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>
                  {batchError ||
                    importPolling.error ||
                    importPolling.statusMessage ||
                    importPolling.run?.errorMessage ||
                    'WF01 import workflow failed or timed out.'}
                </span>
              </div>
            )}

            {(batchCompleted || importPolling.isCompleted) && importResult && (
              <div className="space-y-2 rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-teal-600" />
                    WF01 Import Completed
                  </div>
                  <div className="flex flex-wrap items-center gap-3 tabular-nums">
                    <span>
                      Inserted: <strong>{String(importResult.inserted ?? importResult.inserted_count ?? 0)}</strong>
                    </span>
                    <span>
                      Updated: <strong>{String(importResult.updated ?? importResult.updated_count ?? 0)}</strong>
                    </span>
                    <span>
                      Invoices: <strong>{String(importResult.invoices_upserted ?? 0)}</strong>
                    </span>
                    <span>
                      Valid: <strong>{String(importResult.valid_count ?? parsedRows.length)}</strong>
                    </span>
                    <span>
                      Rejected: <strong>{String(importResult.rejected_count ?? importResult.rejected ?? 0)}</strong>
                    </span>
                  </div>
                </div>
                {Array.isArray(importResult.rejected_samples) &&
                  importResult.rejected_samples.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                      <strong>Rejected Samples:</strong>{' '}
                      {JSON.stringify(importResult.rejected_samples)}
                    </div>
                  )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setImportOpen(false)}>
                Close
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={
                  parsedRows.length === 0 ||
                  batchRunning ||
                  importMutation.isPending ||
                  importPolling.isRunning
                }
                onClick={() => void handleStartFeeImport()}
              >
                {batchRunning || importMutation.isPending || importPolling.isRunning ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-3.5 w-3.5" />
                    Import {parsedRows.length} Row(s)
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
