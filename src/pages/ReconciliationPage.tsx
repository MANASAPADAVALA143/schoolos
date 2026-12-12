import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  CheckCheck,
  ChevronDown,
  FileSpreadsheet,
  FolderOpen,
  GitCompareArrows,
  Loader2,
  RotateCw,
  Search,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import { operationsApi } from '@/api/operationsApi';
import type { ReconciliationItem } from '@/api/types';
import { useWorkflowRunTracker } from '@/hooks/useWorkflowRunTracker';
import { formatDate, formatDateTime, formatINR } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { extractBankPayerLabel, parseWf08Category } from '@/lib/reconciliationCategory';
import { useAppStore } from '@/store/appStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TableSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

type ReviewStepFilter = 'all' | 'ready_exact' | 'ai_likely' | 'high_risk' | 'unmatched';
type StatementJobStatus = 'queued' | 'uploading' | 'reconciling' | 'succeeded' | 'failed';

function mapTabParamToFilter(tabParam: string | null): ReviewStepFilter {
  switch (tabParam) {
    case 'ready_exact':
    case 'exact':
      return 'ready_exact';
    case 'ai_likely':
    case 'possible':
      return 'ai_likely';
    case 'high_risk':
      return 'high_risk';
    case 'unmatched':
      return 'unmatched';
    default:
      return 'all';
  }
}

interface StatementBatchItem {
  key: string;
  file: File;
  relativePath?: string;
  status: StatementJobStatus;
  runId?: string;
  batchId?: string;
  exactCount?: number | null;
  possibleCount?: number | null;
  summary?: string;
  errorMessage?: string;
}

const MAX_CONCURRENT_WF02_WORKERS = 3;
const ALLOWED_STATEMENT_EXT_RE = /\.(pdf|xlsx|xls|csv)$/i;

function extractReconCounts(summaryObj: Record<string, unknown> | null | undefined): {
  exactCount: number | null;
  possibleCount: number | null;
} {
  if (!summaryObj) return { exactCount: null, possibleCount: null };
  const readNum = (...keys: string[]): number | null => {
    for (const k of keys) {
      const val = summaryObj[k];
      if (typeof val === 'number' && Number.isFinite(val)) return val;
      if (typeof val === 'string' && val.trim() !== '' && !Number.isNaN(Number(val))) {
        return Number(val);
      }
    }
    return null;
  };
  return {
    exactCount: readNum('exact_matches', 'exact', 'matched_exact', 'exact_count'),
    possibleCount: readNum('possible_matches', 'possible', 'matched_possible', 'possible_count'),
  };
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function ReconciliationPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();

  const canImportStatement = hasPermission(role, 'bank_statement.import');
  const canReconcile = hasPermission(role, 'payments.reconcile');

  const [reviewFilter, setReviewFilter] = useState<ReviewStepFilter>(() =>
    mapTabParamToFilter(searchParams.get('tab'))
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>('');
  const [studentSearch, setStudentSearch] = useState('');

  // Approve / Reject Confirmation Modals
  const [approveTarget, setApproveTarget] = useState<ReconciliationItem | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ReconciliationItem | null>(null);
  const [rejectNote, setRejectNote] = useState('Mismatch / rejected by finance reviewer');

  // Upload Bank Statement (WF02) Modal
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadMode, setUploadMode] = useState<'file' | 'paste'>('file');
  const [bankAccountId, setBankAccountId] = useState('00000000-0000-0000-0000-000000000000');
  const [statementQueue, setStatementQueue] = useState<StatementBatchItem[]>([]);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [retryingKeys, setRetryingKeys] = useState<Record<string, boolean>>({});
  const [csvText, setCsvText] = useState(
    `bank_reference,date,amount,description\nHDFCN26990101,2026-12-05,49000,NEFT/GIS-2026-0002/VIVAAN PATEL`
  );
  const [dragActive, setDragActive] = useState(false);
  const [autoRunWf08, setAutoRunWf08] = useState(true);
  const [wf02RunId, setWf02RunId] = useState<string | null>(null);
  const [wf08RunId, setWf08RunId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const statementQueueRef = useRef<StatementBatchItem[]>([]);
  statementQueueRef.current = statementQueue;

  const appendStatementFiles = (incoming: FileList | File[], source: 'files' | 'folder' = 'files') => {
    const all = Array.from(incoming);
    if (all.length === 0) return;
    const supported = all.filter((f) => ALLOWED_STATEMENT_EXT_RE.test(f.name));
    if (supported.length === 0) {
      toast({
        variant: 'info',
        title: source === 'folder' ? 'No Statements Found in Folder' : 'Unsupported File Format',
        description: 'Select .pdf, .xlsx, .xls, or .csv bank statement files.',
      });
      return;
    }

    const existingKeys = new Set(statementQueueRef.current.map((item) => item.key));
    const additions: StatementBatchItem[] = [];
    for (const file of supported) {
      const key = `${file.name}-${file.size}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
      additions.push({
        key,
        file,
        relativePath: relPath && relPath.trim() ? relPath : undefined,
        status: 'queued',
      });
    }

    if (additions.length === 0) {
      toast({
        variant: 'info',
        title: 'Duplicate Files Skipped',
        description: 'Selected files are already queued (deduplicated by filename & size).',
      });
      return;
    }

    setStatementQueue((prev) => {
      const seen = new Set(prev.map((item) => item.key));
      const uniqueAdditions = additions.filter((item) => !seen.has(item.key));
      return [...prev, ...uniqueAdditions];
    });
  };

  const removeStatementFile = (key: string) => {
    setStatementQueue((prev) => prev.filter((item) => item.key !== key));
  };

  const updateBatchItem = (key: string, patch: Partial<StatementBatchItem>) => {
    setStatementQueue((prev) =>
      prev.map((item) => (item.key === key ? { ...item, ...patch } : item))
    );
  };

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t) {
      setReviewFilter(mapTabParamToFilter(t));
    }
  }, [searchParams]);

  const { data: bankAccounts = [] } = useQuery({
    queryKey: ['bank-accounts', schoolId],
    queryFn: () => operationsApi.getBankAccounts(schoolId),
  });

  useEffect(() => {
    if (
      bankAccounts.length > 0 &&
      !bankAccounts.some((acc) => acc.id === bankAccountId)
    ) {
      setBankAccountId(bankAccounts[0].id);
    }
  }, [bankAccounts, bankAccountId]);

  const {
    data: allItems = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['reconciliation', schoolId],
    queryFn: () => operationsApi.getLiveReconciliations(schoolId),
  });

  const { data: studentsData } = useQuery({
    queryKey: ['students-recon-picker', schoolId, studentSearch],
    queryFn: () =>
      api.getStudents({
        schoolId,
        search: studentSearch || undefined,
        page: 1,
        pageSize: 50,
      }),
    enabled: canReconcile,
  });

  const { data: selectedStudentDetail } = useQuery({
    queryKey: ['student-invoices-recon', schoolId, selectedStudentId],
    queryFn: () => api.getStudentById(selectedStudentId, schoolId),
    enabled: canReconcile && Boolean(selectedStudentId),
  });

  const invalidateReconciliationQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['reconciliation', schoolId] }),
      queryClient.invalidateQueries({ queryKey: ['reconciliations'] }),
      queryClient.invalidateQueries({ queryKey: ['bank_transactions'] }),
      queryClient.invalidateQueries({ queryKey: ['bank-accounts', schoolId] }),
      queryClient.invalidateQueries({ queryKey: ['bank_accounts'] }),
      queryClient.invalidateQueries({ queryKey: ['workflow-runs'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ]);
  };

  const processSingleStatementJob = async (
    item: StatementBatchItem,
    targetBankAccountId: string
  ): Promise<'succeeded' | 'failed'> => {
    const actor = { userId: user.id, userName: user.name, userRole: role, userEmail: user.email };
    updateBatchItem(item.key, {
      status: 'uploading',
      errorMessage: undefined,
      exactCount: undefined,
      possibleCount: undefined,
      summary: undefined,
    });

    try {
      const triggered = await operationsApi.uploadAndTriggerWf02(
        {
          file: item.file,
          bankAccountId: targetBankAccountId,
          onUploaded: () => {
            updateBatchItem(item.key, { status: 'reconciling' });
          },
        },
        actor,
        schoolId
      );

      updateBatchItem(item.key, {
        status: 'reconciling',
        runId: triggered.runId,
        batchId: triggered.batchId,
      });

      const finalRun = await operationsApi.waitForWorkflowRunCompletion(triggered.runId);
      if (finalRun.status === 'success') {
        if (autoRunWf08) {
          try {
            const wf08Res = await operationsApi.triggerWf08AiMatch(
              { runId: triggered.runId, bankAccountId: targetBankAccountId },
              actor,
              schoolId
            );
            if (wf08Res.runIds[0]) {
              await operationsApi.waitForWorkflowRunCompletion(wf08Res.runIds[0]);
            }
          } catch {
            // Non-blocking: WF02 succeeded; user can retry WF08 from workbench header
          }
        }
        const { exactCount, possibleCount } = extractReconCounts(
          finalRun.outputSummary ?? finalRun.resultPayload
        );
        updateBatchItem(item.key, {
          status: 'succeeded',
          exactCount,
          possibleCount,
          summary: finalRun.summary,
        });
        return 'succeeded';
      }

      updateBatchItem(item.key, {
        status: 'failed',
        errorMessage: finalRun.errorMessage || finalRun.summary || 'WF02 workflow failed.',
      });
      return 'failed';
    } catch (err) {
      updateBatchItem(item.key, {
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : 'Unable to upload or reconcile file.',
      });
      return 'failed';
    }
  };

  const startBatchUpload = async () => {
    const jobsToRun = statementQueueRef.current.filter((j) => j.status === 'queued');
    if (jobsToRun.length === 0 || isBatchRunning) return;

    setIsBatchRunning(true);
    let cursor = 0;
    let succeededCount = 0;
    let failedCount = 0;
    const targetBankId = bankAccountId;

    const worker = async () => {
      while (cursor < jobsToRun.length) {
        const currentIndex = cursor++;
        const job = jobsToRun[currentIndex];
        const outcome = await processSingleStatementJob(job, targetBankId);
        if (outcome === 'succeeded') {
          succeededCount++;
        } else {
          failedCount++;
        }
      }
    };

    try {
      const workerCount = Math.min(MAX_CONCURRENT_WF02_WORKERS, jobsToRun.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      await invalidateReconciliationQueries();

      if (failedCount === 0) {
        toast({
          variant: 'success',
          title: `Batch Reconciliation Complete (${succeededCount}/${jobsToRun.length})`,
          description: 'All queued statements uploaded, reconciled via WF02, and workbench refreshed.',
        });
      } else {
        toast({
          variant: 'error',
          title: `Batch Finished (${succeededCount} Succeeded, ${failedCount} Failed)`,
          description: 'Use Retry on any failed statement row to re-run it individually.',
        });
      }
    } finally {
      setIsBatchRunning(false);
    }
  };

  const handleRetryStatementJob = async (item: StatementBatchItem) => {
    if (retryingKeys[item.key]) return;
    setRetryingKeys((prev) => ({ ...prev, [item.key]: true }));
    try {
      const outcome = await processSingleStatementJob(item, bankAccountId);
      await invalidateReconciliationQueries();
      if (outcome === 'succeeded') {
        toast({
          variant: 'success',
          title: 'Statement Reconciled',
          description: `${item.file.name} completed WF02 reconciliation.`,
        });
      }
    } finally {
      setRetryingKeys((prev) => ({ ...prev, [item.key]: false }));
    }
  };

  const wf08Tracker = useWorkflowRunTracker(wf08RunId, {
    onSuccess: () => {
      void invalidateReconciliationQueries();
      setWf08RunId(null);
    },
    onError: () => {
      setWf08RunId(null);
    },
  });

  const wf08Mutation = useMutation({
    mutationFn: (args: { runId?: string | null; unconnectedItems?: ReconciliationItem[] }) =>
      operationsApi.triggerWf08AiMatch(
        {
          runId: args.runId,
          bankAccountId,
          unconnectedItems: args.unconnectedItems,
        },
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      if (res.runIds[0]) {
        setWf08RunId(res.runIds[0]);
      }
      toast({
        variant: 'info',
        title: `AI Match & Categorizer Queued (WF08)`,
        description: `Checking ${res.triggeredBatches} batch(es) with AI to categorize matched vs unmatched credits...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'WF08 AI Match Trigger Failed',
        description: err instanceof Error ? err.message : 'Unable to trigger WF08.',
      });
    },
  });

  const wf02Tracker = useWorkflowRunTracker(wf02RunId, {
    onSuccess: () => {
      void invalidateReconciliationQueries();
      if (autoRunWf08 && wf02RunId) {
        wf08Mutation.mutate({ runId: wf02RunId });
      }
    },
  });

  const wf02PasteMutation = useMutation({
    mutationFn: () =>
      operationsApi.uploadAndTriggerWf02(
        { csvText, bankAccountId },
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setWf02RunId(res.runId);
      toast({
        variant: 'info',
        title: 'Bank Statement Queued (WF02)',
        description: `Triggered reconciliation batch ${res.batchId}...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'WF02 Trigger Failed',
        description: err instanceof Error ? err.message : 'Unable to trigger bank statement.',
      });
    },
  });

  const bulkApproveMutation = useMutation({
    mutationFn: () =>
      operationsApi.bulkApproveWf02ExactMatches(schoolId, {
        userId: user.id,
        userName: user.name,
        userRole: role,
        userEmail: user.email,
      }),
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['reconciliation', schoolId] }),
        queryClient.invalidateQueries({ queryKey: ['reconciliations'] }),
        queryClient.invalidateQueries({ queryKey: ['fee-ledger', schoolId] }),
        queryClient.invalidateQueries({ queryKey: ['fee_invoices'] }),
        queryClient.invalidateQueries({ queryKey: ['students'] }),
        queryClient.invalidateQueries({ queryKey: ['bank-accounts', schoolId] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['command-center'] }),
        queryClient.invalidateQueries({ queryKey: ['audit-logs'] }),
      ]);
      toast({
        variant: 'success',
        title: `Bulk Approved ${res.approvedCount} Exact Match${res.approvedCount === 1 ? '' : 'es'}`,
        description: `Settled ${formatINR(res.totalAmountInr)} across exact matches. Possible matches remain pending human review.`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Bulk Approval Failed',
        description: err instanceof Error ? err.message : 'Could not bulk approve exact matches.',
      });
    },
  });

  const bulkApproveLikelyMutation = useMutation({
    mutationFn: () =>
      operationsApi.bulkApproveWf02LikelyMatches(
        pendingLikelyItems,
        {
          userId: user.id,
          userName: user.name,
          userRole: role,
          userEmail: user.email,
        },
        schoolId
      ),
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['reconciliation', schoolId] }),
        queryClient.invalidateQueries({ queryKey: ['reconciliations'] }),
        queryClient.invalidateQueries({ queryKey: ['fee-ledger', schoolId] }),
        queryClient.invalidateQueries({ queryKey: ['fee_invoices'] }),
        queryClient.invalidateQueries({ queryKey: ['students'] }),
        queryClient.invalidateQueries({ queryKey: ['bank-accounts', schoolId] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['command-center'] }),
        queryClient.invalidateQueries({ queryKey: ['audit-logs'] }),
      ]);
      toast({
        variant: res.failedCount > 0 ? 'info' : 'success',
        title: `Bulk Approved ${res.approvedCount} AI Likely Match${res.approvedCount === 1 ? '' : 'es'}`,
        description:
          res.failedCount > 0
            ? `Settled ${formatINR(res.totalAmountInr)}; ${res.failedCount} item(s) require manual review. High Risk items remain isolated.`
            : `Settled ${formatINR(res.totalAmountInr)} across AI Likely Matches. High Risk & Verify Sender items remain isolated.`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Bulk Likely Match Approval Failed',
        description:
          err instanceof Error ? err.message : 'Could not bulk approve AI likely matches.',
      });
    },
  });

  const approveMutation = useMutation({
    mutationFn: (item: ReconciliationItem) => {
      const targetStudent = selectedStudentId || item.suggestedStudentId || '';
      if (!targetStudent) {
        throw new Error('Select a student before approving this bank transaction match.');
      }
      const targetInvoice = selectedInvoiceId || item.suggestedInvoiceId || null;
      return operationsApi.approveReconciliationAtomic(
        item,
        targetStudent,
        targetInvoice,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      );
    },
    onSuccess: () => {
      setApproveTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['reconciliation', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['fee-ledger', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Match Approved & Posted',
        description:
          'Payment verified, allocation created, invoice paid_amount updated, and audit logged.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Approval Failed',
        description: err instanceof Error ? err.message : 'Could not approve match.',
      });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (args: { item: ReconciliationItem; note: string }) =>
      operationsApi.rejectReconciliationAtomic(
        args.item,
        args.note,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      setRejectTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['reconciliation', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'info',
        title: 'Match Rejected',
        description: 'Reconciliation marked rejected and recorded in audit trail.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Rejection Failed',
        description: err instanceof Error ? err.message : 'Could not reject match.',
      });
    },
  });

  const allPendingItems = useMemo(
    () =>
      allItems.filter((i) =>
        i.status ? i.status.toLowerCase() === 'pending_review' : i.decision === null
      ),
    [allItems]
  );

  const pendingExactItems = useMemo(
    () =>
      allPendingItems.filter((i) => parseWf08Category(i).category === 'EXACT_MATCH'),
    [allPendingItems]
  );

  const pendingLikelyItems = useMemo(
    () =>
      allPendingItems.filter(
        (i) =>
          parseWf08Category(i).category === 'LIKELY_MATCH' &&
          Boolean(i.suggestedStudentId || i.suggestedInvoiceId || i.paymentId)
      ),
    [allPendingItems]
  );

  const stepCounts = useMemo(() => {
    let readyExact = 0;
    let aiLikely = 0;
    let highRisk = 0;
    let unmatched = 0;
    for (const item of allPendingItems) {
      const cat = parseWf08Category(item).category;
      if (cat === 'EXACT_MATCH') readyExact += 1;
      else if (cat === 'LIKELY_MATCH') aiLikely += 1;
      else if (cat === 'HIGH_RISK' || cat === 'VERIFY_SENDER') highRisk += 1;
      else unmatched += 1;
    }
    return {
      allPending: allPendingItems.length,
      readyExact,
      aiLikely,
      highRisk,
      unmatched,
    };
  }, [allPendingItems]);

  const trulyUnmatchedPendingItems = useMemo(
    () =>
      allPendingItems.filter((i) => parseWf08Category(i).category === 'UNMATCHED'),
    [allPendingItems]
  );

  const filteredItems = useMemo(() => {
    if (reviewFilter === 'all') return allPendingItems;
    return allPendingItems.filter((item) => {
      const cat = parseWf08Category(item).category;
      switch (reviewFilter) {
        case 'ready_exact':
          return cat === 'EXACT_MATCH';
        case 'ai_likely':
          return cat === 'LIKELY_MATCH';
        case 'high_risk':
          return cat === 'HIGH_RISK' || cat === 'VERIFY_SENDER';
        case 'unmatched':
          return cat === 'UNMATCHED';
      }
    });
  }, [allPendingItems, reviewFilter]);

  const activeItem = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return filteredItems.find((i) => i.id === selectedId) ?? filteredItems[0];
  }, [filteredItems, selectedId]);

  useEffect(() => {
    setStudentSearch('');
    if (activeItem) {
      setSelectedStudentId(activeItem.suggestedStudentId ?? '');
      setSelectedInvoiceId(activeItem.suggestedInvoiceId ?? '');
    } else {
      setSelectedStudentId('');
      setSelectedInvoiceId('');
    }
  }, [activeItem?.id, activeItem?.suggestedStudentId, activeItem?.suggestedInvoiceId]);

  useEffect(() => {
    if (!selectedStudentDetail || !selectedStudentId) return;
    const invoices = selectedStudentDetail.invoices ?? [];
    if (invoices.length === 0) return;
    if (selectedInvoiceId && invoices.some((inv) => inv.id === selectedInvoiceId)) return;
    const preferred =
      (activeItem?.suggestedStudentId === selectedStudentId &&
        activeItem?.suggestedInvoiceId &&
        invoices.find((inv) => inv.id === activeItem.suggestedInvoiceId)) ||
      invoices.find((inv) => inv.outstandingAmount > 0) ||
      invoices[0];
    if (preferred) {
      setSelectedInvoiceId(preferred.id);
    }
  }, [
    selectedStudentDetail,
    selectedStudentId,
    selectedInvoiceId,
    activeItem?.suggestedStudentId,
    activeItem?.suggestedInvoiceId,
  ]);

  const studentOptions = useMemo(() => {
    const base = studentsData?.items ?? [];
    if (
      activeItem?.suggestedStudentId &&
      !base.some((s) => s.id === activeItem.suggestedStudentId)
    ) {
      return [
        {
          id: activeItem.suggestedStudentId,
          name: activeItem.suggestedStudentName || 'Matched Student',
          admissionNumber: activeItem.suggestedAdmissionNo || 'Matched',
          outstandingBalance: activeItem.suggestedInvoiceBalance ?? 0,
        },
        ...base,
      ];
    }
    return base;
  }, [
    studentsData?.items,
    activeItem?.suggestedStudentId,
    activeItem?.suggestedStudentName,
    activeItem?.suggestedAdmissionNo,
    activeItem?.suggestedInvoiceBalance,
  ]);

  const invoiceOptions = useMemo(() => {
    const loaded = selectedStudentDetail?.id === selectedStudentId
      ? selectedStudentDetail.invoices.map((inv) => ({
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          termLabel: inv.termLabel,
          outstandingAmount: inv.outstandingAmount,
          totalAmount: inv.totalAmount,
        }))
      : [];
    if (
      activeItem?.suggestedInvoiceId &&
      activeItem?.suggestedStudentId === selectedStudentId &&
      !loaded.some((inv) => inv.id === activeItem.suggestedInvoiceId)
    ) {
      return [
        {
          id: activeItem.suggestedInvoiceId,
          invoiceNumber:
            activeItem.suggestedInvoiceNumber || `INV-${activeItem.suggestedInvoiceId.slice(0, 8)}`,
          termLabel: 'Suggested Invoice',
          outstandingAmount: activeItem.suggestedInvoiceBalance ?? activeItem.amount,
          totalAmount: activeItem.suggestedInvoiceBalance ?? activeItem.amount,
        },
        ...loaded,
      ];
    }
    return loaded;
  }, [
    selectedStudentDetail,
    selectedStudentId,
    activeItem?.suggestedInvoiceId,
    activeItem?.suggestedStudentId,
    activeItem?.suggestedInvoiceNumber,
    activeItem?.suggestedInvoiceBalance,
    activeItem?.amount,
  ]);

  const selectedInvoiceObj = useMemo(
    () => invoiceOptions.find((inv) => inv.id === selectedInvoiceId) ?? null,
    [invoiceOptions, selectedInvoiceId]
  );

  const selectedStudentObj = useMemo(
    () => studentOptions.find((st) => st.id === selectedStudentId) ?? null,
    [studentOptions, selectedStudentId]
  );

  const batchStats = useMemo(() => {
    const total = statementQueue.length;
    const queuedCount = statementQueue.filter((j) => j.status === 'queued').length;
    const succeededCount = statementQueue.filter((j) => j.status === 'succeeded').length;
    const failedCount = statementQueue.filter((j) => j.status === 'failed').length;
    const processedCount = succeededCount + failedCount;
    const inFlightCount = statementQueue.filter(
      (j) => j.status === 'uploading' || j.status === 'reconciling'
    ).length;
    const progressPct = total > 0 ? Math.round((processedCount / total) * 100) : 0;
    return {
      total,
      queuedCount,
      succeededCount,
      failedCount,
      processedCount,
      inFlightCount,
      progressPct,
    };
  }, [statementQueue]);

  const activeCategoryInfo = useMemo(
    () => (activeItem ? parseWf08Category(activeItem) : null),
    [activeItem]
  );

  const activePayerLabel = useMemo(
    () =>
      activeItem ? extractBankPayerLabel(activeItem.description, activeItem.matchEvidence) : '',
    [activeItem]
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Bank Statement Reconciliation
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            WF02 statement ingestion, AI match-evidence review, and atomic human-in-the-loop ledger posting
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canReconcile && (
            <Button
              variant="outline"
              size="sm"
              disabled={
                wf08Mutation.isPending ||
                wf08Tracker.isTracking ||
                stepCounts.allPending === 0
              }
              onClick={() =>
                wf08Mutation.mutate({
                  unconnectedItems:
                    trulyUnmatchedPendingItems.length > 0
                      ? trulyUnmatchedPendingItems
                      : allPendingItems,
                })
              }
              title="Re-run WF08 AI Audit on pending / unmatched bank transactions"
            >
              {wf08Mutation.isPending || wf08Tracker.isTracking ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#0B1F3A]" />
              ) : (
                <Sparkles className="h-4 w-4 text-[#9A7838]" />
              )}
              {wf08Mutation.isPending || wf08Tracker.isTracking
                ? `Running AI Audit (${wf08Tracker.elapsedSeconds}s)...`
                : stepCounts.unmatched > 0
                  ? `Re-Run AI Audit (${stepCounts.unmatched})`
                  : 'Re-Run AI Audit'}
            </Button>
          )}
          {canImportStatement && (
            <Button
              variant="gold"
              size="sm"
              onClick={() => {
                setWf02RunId(null);
                setUploadOpen(true);
              }}
            >
              <UploadCloud className="h-4 w-4" />
              Upload Bank Statement (WF02)
            </Button>
          )}
        </div>
      </div>

      {/* Bank Accounts Balance Summary */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {bankAccounts.map((acc) => (
          <Card key={acc.id} className="border-l-4 border-l-[#0B1F3A]">
            <CardContent className="flex items-center justify-between p-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F5F7FA] text-[#0B1F3A]">
                  <Building2 className="h-5 w-5 text-[#9A7838]" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#0B1F3A]">{acc.accountName}</p>
                  <p className="text-[11px] text-slate-500">
                    {acc.bankName} · {acc.accountNumberMasked} · {acc.ifsc}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="font-kpi text-lg font-semibold tabular-nums text-[#0B1F3A]">
                  {formatINR(acc.currentBalance)}
                </p>
                <p className="text-[10px] text-slate-400">
                  Synced {formatDateTime(acc.lastSyncedAt)}
                </p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Unified 4-Step Review Bar + Bulk Approve Actions */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-xs xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              {
                key: 'all',
                label: 'All Pending',
                count: stepCounts.allPending,
                pillCls: 'border-slate-200 bg-slate-50 text-[#0B1F3A]',
                badgeCls: 'bg-[#0B1F3A] text-white',
              },
              {
                key: 'ready_exact',
                label: '1. Ready to Approve (Exact)',
                count: stepCounts.readyExact,
                pillCls: 'border-emerald-200 bg-emerald-50/70 text-emerald-900',
                badgeCls: 'bg-emerald-600 text-white',
              },
              {
                key: 'ai_likely',
                label: '2. AI Matched · Quick Check',
                count: stepCounts.aiLikely,
                pillCls: 'border-teal-200 bg-teal-50/70 text-teal-900',
                badgeCls: 'bg-teal-600 text-white',
              },
              {
                key: 'high_risk',
                label: '3. Needs Careful Review (High Risk)',
                count: stepCounts.highRisk,
                pillCls: 'border-rose-200 bg-rose-50/70 text-rose-900',
                badgeCls: 'bg-rose-600 text-white',
              },
              {
                key: 'unmatched',
                label: '4. Unmatched Credits',
                count: stepCounts.unmatched,
                pillCls: 'border-slate-200 bg-slate-100 text-slate-700',
                badgeCls: 'bg-slate-600 text-white',
              },
            ] as const
          ).map((step) => {
            const isActive = reviewFilter === step.key;
            return (
              <button
                key={step.key}
                type="button"
                onClick={() => {
                  setReviewFilter(step.key);
                  setSearchParams({ tab: step.key });
                }}
                className={cn(
                  'inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all',
                  step.pillCls,
                  isActive
                    ? 'ring-2 ring-[#0B1F3A]/35 font-semibold shadow-xs'
                    : 'opacity-80 hover:opacity-100'
                )}
              >
                <span>{step.label}</span>
                <span
                  className={cn(
                    'inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                    step.badgeCls
                  )}
                >
                  {step.count}
                </span>
              </button>
            );
          })}
        </div>

        {(pendingExactItems.length > 0 || pendingLikelyItems.length > 0) && (
          <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
            {pendingExactItems.length > 0 && (
              <Button
                variant="default"
                size="sm"
                disabled={!canReconcile || bulkApproveMutation.isPending}
                onClick={() => bulkApproveMutation.mutate()}
                title="Atomically approve all pending exact-confidence matches"
              >
                {bulkApproveMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCheck className="h-3.5 w-3.5" />
                )}
                {bulkApproveMutation.isPending
                  ? 'Approving Exact Matches...'
                  : `Bulk Approve Exact Matches (${pendingExactItems.length})`}
              </Button>
            )}
            {pendingLikelyItems.length > 0 && (
              <Button
                variant="teal"
                size="sm"
                disabled={!canReconcile || bulkApproveLikelyMutation.isPending}
                onClick={() => bulkApproveLikelyMutation.mutate()}
                title="Approve all verified AI Likely Matches; High Risk & Verify Sender items remain isolated"
              >
                {bulkApproveLikelyMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {bulkApproveLikelyMutation.isPending
                  ? 'Approving AI Likely Matches...'
                  : `Bulk Approve AI Likely Matches (${pendingLikelyItems.length})`}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Split-View Reconciliation Workbench */}
      {isLoading ? (
        <TableSkeleton rows={6} />
      ) : isError ? (
        <ErrorState
          title="Unable to load Reconciliation Workbench"
          message={error instanceof Error ? error.message : undefined}
          onRetry={() => refetch()}
        />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          title="No transactions in this queue"
          description="Upload a bank statement via WF02 or switch filter tabs to inspect reconciled items."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Pane: Bank Transactions Queue */}
          <Card className="lg:col-span-7">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Bank Credits Queue</CardTitle>
              <CardDescription>
                Select any transaction to inspect AI evidence &amp; approve or reject
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-slate-100">
                {filteredItems.map((item) => {
                  const isSelected = activeItem?.id === item.id;
                  const catInfo = parseWf08Category(item);
                  const payerLabel = extractBankPayerLabel(item.description, item.matchEvidence);
                  const hasSafeMatch =
                    catInfo.category !== 'HIGH_RISK' && Boolean(item.suggestedStudentId);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        'w-full space-y-2.5 px-4 py-3.5 text-left transition-colors hover:bg-[#F5F7FA]',
                        isSelected && 'border-l-4 border-l-[#C9A96E] bg-[#F6EFE2]/45'
                      )}
                    >
                      {/* Top Row: Status Pill + Amount */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={catInfo.badgeVariant}>{catInfo.label}</Badge>
                          {item.decision && (
                            <Badge variant={item.decision === 'approved' ? 'teal' : 'rose'}>
                              {item.decision.toUpperCase()}
                            </Badge>
                          )}
                        </div>
                        <p className="font-kpi text-sm font-bold tabular-nums text-[#0B1F3A]">
                          {formatINR(item.amount)}
                        </p>
                      </div>

                      {/* Middle Visual Bridge: Bank Payer → Matched Student */}
                      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2.5 rounded-xl border border-slate-100 bg-white/80 p-2.5">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Bank Payer
                          </p>
                          <p className="truncate text-xs font-semibold text-[#0B1F3A]">
                            {payerLabel}
                          </p>
                          <p className="truncate font-mono text-[10px] text-slate-500">
                            {item.bankReference} · {formatDate(item.transactionDate)}
                          </p>
                        </div>

                        <ArrowRight className="h-4 w-4 shrink-0 text-[#9A7838]" />

                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Matched Student
                          </p>
                          {hasSafeMatch ? (
                            <>
                              <p className="truncate text-xs font-semibold text-[#0B1F3A]">
                                {item.suggestedStudentName || 'Matched Student'}
                                {item.suggestedAdmissionNo ? ` · ${item.suggestedAdmissionNo}` : ''}
                              </p>
                              <p className="truncate font-mono text-[10px] text-emerald-700">
                                {item.suggestedInvoiceNumber || 'Student Ledger'}
                              </p>
                            </>
                          ) : (
                            <>
                              <p className="truncate text-xs font-semibold text-rose-700">
                                No Safe Student Match
                              </p>
                              <p className="truncate text-[10px] text-rose-600/80">
                                {catInfo.category === 'HIGH_RISK'
                                  ? 'High risk mismatch · review'
                                  : 'Unassigned credit'}
                              </p>
                            </>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {/* Right Pane: Action-First Workbench Inspector & Atomic Approval */}
          <Card className="lg:col-span-5">
            {activeItem ? (
              <>
                <CardHeader className="border-b border-slate-100 pb-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="flex items-center gap-2 text-base">
                          <GitCompareArrows className="h-4 w-4 text-[#9A7838]" />
                          {activeItem.bankReference}
                        </CardTitle>
                        {activeCategoryInfo && (
                          <Badge variant={activeCategoryInfo.badgeVariant}>
                            {activeCategoryInfo.label}
                          </Badge>
                        )}
                      </div>
                      <CardDescription className="mt-1 truncate">
                        {formatDate(activeItem.transactionDate)} · {activeItem.description}
                      </CardDescription>
                    </div>
                    <p className="font-kpi shrink-0 text-lg font-bold tabular-nums text-[#0B1F3A]">
                      {formatINR(activeItem.amount)}
                    </p>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 pt-4">
                  {/* 1. Side-by-Side Comparison Box (Above the Fold) */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 text-xs">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Bank Credit Received
                      </p>
                      <p className="mt-1 font-semibold text-[#0B1F3A]">{activePayerLabel}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                        {activeItem.bankReference} · {formatDate(activeItem.transactionDate)}
                      </p>
                      <p className="font-kpi mt-1.5 text-sm font-bold text-[#0B1F3A]">
                        {formatINR(activeItem.amount)}
                      </p>
                    </div>

                    <div
                      className={cn(
                        'rounded-xl border p-3 text-xs',
                        selectedStudentId || activeItem.suggestedStudentId
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : 'border-rose-200 bg-rose-50/50'
                      )}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Target Student &amp; Invoice
                      </p>
                      {selectedStudentId || activeItem.suggestedStudentId ? (
                        <>
                          <p className="mt-1 font-semibold text-[#0B1F3A]">
                            {selectedStudentObj?.name ||
                              activeItem.suggestedStudentName ||
                              'Matched Student'}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-600">
                            {selectedStudentObj?.admissionNumber ||
                              activeItem.suggestedAdmissionNo ||
                              '—'}
                          </p>
                          <p className="mt-1.5 font-mono text-[11px] font-semibold text-emerald-800">
                            {selectedInvoiceObj?.invoiceNumber ||
                              activeItem.suggestedInvoiceNumber ||
                              'Student Ledger'}
                            {(selectedInvoiceObj?.outstandingAmount ??
                              activeItem.suggestedInvoiceBalance) != null &&
                              ` · Due ${formatINR(
                                selectedInvoiceObj?.outstandingAmount ??
                                  activeItem.suggestedInvoiceBalance ??
                                  0
                              )}`}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="mt-1 font-semibold text-rose-700">No Safe Student Match</p>
                          <p className="mt-0.5 text-[11px] text-rose-700/80">
                            Select student &amp; invoice below to reassign manually or reject.
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  {/* 2. Primary Action Buttons Immediately Visible Above the Fold */}
                  {activeItem.decision ? (
                    <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                      <span className="font-medium text-slate-700">
                        Decision: <strong>{activeItem.decision.toUpperCase()}</strong>
                      </span>
                      {activeItem.reviewNote && (
                        <span className="text-[11px] text-slate-500">{activeItem.reviewNote}</span>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        className="flex-1 bg-emerald-600 text-white hover:bg-emerald-700"
                        disabled={!canReconcile || (!selectedStudentId && !activeItem.suggestedStudentId)}
                        onClick={() => setApproveTarget(activeItem)}
                      >
                        <Check className="h-4 w-4" />
                        Approve &amp; Post Receipt
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-rose-200 text-rose-700 hover:bg-rose-50"
                        disabled={!canReconcile}
                        onClick={() => setRejectTarget(activeItem)}
                      >
                        <X className="h-4 w-4" />
                        Reject / Hold
                      </Button>
                    </div>
                  )}

                  {/* 3. Claude AI's Forensic Summary Callout */}
                  <div
                    className={cn(
                      'rounded-xl border p-3.5 text-xs',
                      activeCategoryInfo?.panelClassName ??
                        'border-amber-200 bg-amber-50/60 text-amber-950'
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <span className="flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5" />
                        AI Forensic Summary ({activeItem.confidence}% confidence)
                      </span>
                      {activeCategoryInfo?.cleanNotes && (
                        <span className="rounded-md bg-white/75 px-2 py-0.5 text-[10px] font-medium">
                          {activeCategoryInfo.cleanNotes}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 leading-relaxed">
                      {activeItem.aiExplanation ||
                        activeCategoryInfo?.cleanNotes ||
                        activeItem.aiSuggestion}
                    </p>
                  </div>

                  {/* 4. Auto-Preselected Student & Fee Invoice Allocation (with manual override) */}
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-[#0B1F3A]">
                      Student &amp; Fee Invoice Allocation (Auto-Filled · Override if Needed)
                    </label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <Input
                        value={studentSearch}
                        onChange={(e) => setStudentSearch(e.target.value)}
                        placeholder="Search student by name or admission no. to reassign..."
                        className="pl-8 text-xs"
                      />
                    </div>
                    <Select
                      value={selectedStudentId}
                      onValueChange={(val) => {
                        setSelectedStudentId(val);
                        setSelectedInvoiceId('');
                      }}
                      disabled={!canReconcile || activeItem.decision !== null}
                    >
                      <SelectTrigger className="text-xs">
                        <SelectValue placeholder="Select student to allocate payment..." />
                      </SelectTrigger>
                      <SelectContent>
                        {studentOptions.map((st) => (
                          <SelectItem key={st.id} value={st.id}>
                            {st.name} ({st.admissionNumber}) · Bal {formatINR(st.outstandingBalance)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Select
                      value={selectedInvoiceId}
                      onValueChange={setSelectedInvoiceId}
                      disabled={
                        !canReconcile ||
                        activeItem.decision !== null ||
                        !selectedStudentId ||
                        invoiceOptions.length === 0
                      }
                    >
                      <SelectTrigger className="text-xs">
                        <SelectValue placeholder="Select fee invoice to allocate..." />
                      </SelectTrigger>
                      <SelectContent>
                        {invoiceOptions.map((inv) => (
                          <SelectItem key={inv.id} value={inv.id}>
                            {inv.invoiceNumber} · {inv.termLabel} · Due{' '}
                            {formatINR(inv.outstandingAmount)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* 5. Collapsed-by-Default Technical Audit Trail IDs */}
                  <details className="group rounded-xl border border-slate-200 bg-[#F5F7FA] text-xs">
                    <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2.5 font-medium text-slate-600 hover:text-[#0B1F3A]">
                      <span>Technical Audit Trail IDs</span>
                      <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="space-y-1.5 border-t border-slate-200 bg-white/80 p-3 font-mono text-[11px] text-slate-700">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">reconciliation_id:</span>
                        <span className="truncate font-medium text-[#0B1F3A]">{activeItem.id}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">bank_transaction_id:</span>
                        <span className="truncate font-medium text-[#0B1F3A]">
                          {activeItem.bankTransactionId}
                        </span>
                      </div>
                      {activeItem.importBatchId && (
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-500">import_batch_id:</span>
                          <span className="truncate font-medium text-[#0B1F3A]">
                            {activeItem.importBatchId}
                          </span>
                        </div>
                      )}
                      {activeItem.paymentId && (
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-500">payment_id:</span>
                          <span className="truncate font-medium text-[#0B1F3A]">
                            {activeItem.paymentId}
                          </span>
                        </div>
                      )}
                      {activeItem.matchEvidence &&
                        Object.entries(activeItem.matchEvidence).map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-2">
                            <span className="text-slate-500">{k}:</span>
                            <span className="truncate font-medium text-[#0B1F3A]">{String(v)}</span>
                          </div>
                        ))}
                      <p className="pt-1 font-sans text-[10px] text-slate-500">
                        Approving atomically verifies payment, creates payment_allocations, updates fee_invoices.paid_amount, and logs to audit_logs.
                      </p>
                    </div>
                  </details>
                </CardContent>
              </>
            ) : null}
          </Card>
        </div>
      )}

      {/* Upload Bank Statement Modal (WF02) */}
      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Upload Bank Statements (WF02)</DialogTitle>
            <DialogDescription>
              Batch upload PDF, Excel, or CSV statements (3-worker queue) to `schoolos-imports` and track each WF02 reconciliation run.
            </DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">
                Target Bank Account
              </label>
              <Select value={bankAccountId} onValueChange={setBankAccountId}>
                <SelectTrigger className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {bankAccounts.map((acc) => (
                    <SelectItem key={acc.id} value={acc.id}>
                      {acc.accountName} ({acc.accountNumberMasked})
                    </SelectItem>
                  ))}
                  {bankAccounts.length === 0 && (
                    <SelectItem value="00000000-0000-0000-0000-000000000000">
                      Default School Bank Account
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>

            <Tabs value={uploadMode} onValueChange={(v) => setUploadMode(v as 'file' | 'paste')}>
              <TabsList className="w-full">
                <TabsTrigger value="file" className="flex-1">
                  Upload Files / Folder
                </TabsTrigger>
                <TabsTrigger value="paste" className="flex-1">
                  Paste CSV Text
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {uploadMode === 'file' ? (
              <div className="min-w-0 space-y-3">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    if (e.dataTransfer.files?.length) {
                      appendStatementFiles(e.dataTransfer.files, 'files');
                    }
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={cn(
                    'flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-6 text-center transition-colors',
                    dragActive
                      ? 'border-[#C9A96E] bg-[#F6EFE2]/40'
                      : 'border-slate-200 bg-[#F5F7FA] hover:border-[#C9A96E]'
                  )}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".pdf,.xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        appendStatementFiles(e.target.files, 'files');
                      }
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={folderInputRef}
                    type="file"
                    multiple
                    {...({
                      webkitdirectory: '',
                      directory: '',
                    } as React.InputHTMLAttributes<HTMLInputElement>)}
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        appendStatementFiles(e.target.files, 'folder');
                      }
                      e.target.value = '';
                    }}
                  />
                  <FileSpreadsheet className="mb-2 h-8 w-8 text-[#9A7838]" />
                  <p className="text-xs font-semibold text-[#0B1F3A]">
                    {batchStats.total > 0
                      ? `${batchStats.total} statement${batchStats.total > 1 ? 's' : ''} in queue — click or drop to add more`
                      : 'Drop multiple bank statement PDFs / Excel / CSV here'}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Accepted: `.pdf`, `.xlsx`, `.xls`, `.csv` · Up to {MAX_CONCURRENT_WF02_WORKERS} concurrent WF02 workers
                  </p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBatchRunning}
                      onClick={(e) => {
                        e.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                    >
                      <UploadCloud className="h-3.5 w-3.5" />
                      Select Files
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBatchRunning}
                      onClick={(e) => {
                        e.stopPropagation();
                        folderInputRef.current?.click();
                      }}
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-[#9A7838]" />
                      Select Folder
                    </Button>
                  </div>
                </div>

                {batchStats.total > 0 && (
                  <div className="min-w-0 space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
                    {/* Overall Batch Progress Bar */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[#0B1F3A]">
                          Processed {batchStats.processedCount} of {batchStats.total} statements
                          {batchStats.inFlightCount > 0 && ` (${batchStats.inFlightCount} active)`}
                        </span>
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono text-slate-500">
                            {batchStats.progressPct}%
                          </span>
                          <button
                            type="button"
                            disabled={isBatchRunning || batchStats.inFlightCount > 0}
                            onClick={() => setStatementQueue([])}
                            className="font-medium text-slate-500 hover:text-rose-600 disabled:opacity-40"
                          >
                            Clear all
                          </button>
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={cn(
                            'h-full transition-all duration-300',
                            batchStats.failedCount > 0 && batchStats.processedCount === batchStats.total
                              ? 'bg-amber-500'
                              : 'bg-[#0B1F3A]'
                          )}
                          style={{ width: `${batchStats.progressPct}%` }}
                        />
                      </div>
                    </div>

                    {/* Scrollable Per-File Status List */}
                    <div className="max-h-52 space-y-1.5 overflow-y-auto overflow-x-hidden pr-1">
                      {statementQueue.map((item) => {
                        const isBusy =
                          item.status === 'uploading' ||
                          item.status === 'reconciling' ||
                          Boolean(retryingKeys[item.key]);
                        return (
                          <div
                            key={item.key}
                            className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-slate-100 bg-[#F5F7FA] px-2.5 py-2 text-xs"
                          >
                            <div className="min-w-0 flex-1 overflow-hidden">
                              <div className="flex min-w-0 items-center gap-2">
                                <p className="min-w-0 flex-1 truncate font-medium text-[#0B1F3A]" title={item.file.name}>
                                  {item.file.name}
                                </p>
                                <span className="shrink-0 text-[10px] text-slate-400">
                                  {formatFileSize(item.file.size)}
                                </span>
                              </div>
                              {item.relativePath && item.relativePath !== item.file.name && (
                                <p className="truncate text-[10px] text-slate-400">
                                  {item.relativePath}
                                </p>
                              )}
                              {item.status === 'succeeded' && (
                                <p className="mt-0.5 text-[10px] text-teal-700">
                                  {item.exactCount !== null && item.exactCount !== undefined
                                    ? `Exact: ${item.exactCount} · Possible: ${item.possibleCount ?? 0}`
                                    : item.summary || 'Reconciled successfully'}
                                </p>
                              )}
                              {item.status === 'failed' && item.errorMessage && (
                                <p className="mt-0.5 truncate text-[10px] text-rose-700" title={item.errorMessage}>
                                  {item.errorMessage}
                                </p>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {item.status === 'queued' && (
                                <Badge variant="default">Queued</Badge>
                              )}
                              {item.status === 'uploading' && (
                                <Badge variant="amber" className="gap-1">
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  Uploading
                                </Badge>
                              )}
                              {item.status === 'reconciling' && (
                                <Badge variant="amber" className="gap-1">
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  Reconciling
                                </Badge>
                              )}
                              {item.status === 'succeeded' && (
                                <Badge variant="teal">Succeeded</Badge>
                              )}
                              {item.status === 'failed' && (
                                <>
                                  <Badge variant="rose">Failed</Badge>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-6 px-2 text-[11px]"
                                    disabled={isBatchRunning || Boolean(retryingKeys[item.key])}
                                    onClick={() => void handleRetryStatementJob(item)}
                                  >
                                    <RotateCw className="h-3 w-3" />
                                    Retry
                                  </Button>
                                </>
                              )}

                              {!isBusy && (
                                <button
                                  type="button"
                                  disabled={isBatchRunning}
                                  onClick={() => removeStatementFile(item.key)}
                                  aria-label={`Remove ${item.file.name}`}
                                  className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-rose-600 disabled:opacity-40"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <textarea
                  rows={5}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 font-mono text-[11px] text-[#0B1F3A] focus:border-[#C9A96E] focus:bg-white focus:outline-none"
                />
                {wf02RunId && (
                  <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#0B1F3A]">
                        WF02 Status: {wf02Tracker.status?.toUpperCase()}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {wf02Tracker.elapsedSeconds}s
                      </span>
                    </div>
                    {wf02Tracker.run?.summary && (
                      <p className="mt-1 text-[11px] text-slate-600">{wf02Tracker.run.summary}</p>
                    )}
                    {wf02Tracker.error && (
                      <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-700">
                        <AlertCircle className="h-3.5 w-3.5" /> {wf02Tracker.error}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}

            <label className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs cursor-pointer">
              <Checkbox
                checked={autoRunWf08}
                onCheckedChange={(v) => setAutoRunWf08(Boolean(v))}
                className="mt-0.5"
              />
              <div>
                <p className="font-semibold text-emerald-950">
                  Auto-run AI Match &amp; Categorize (WF08) on new statement
                </p>
                <p className="mt-0.5 text-[11px] text-emerald-800">
                  Automatically sends newly ingested credits to WF08 AI to separate Likely Matches from Verify Sender &amp; High Risk items.
                </p>
              </div>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setUploadOpen(false)}>
                Close
              </Button>
              {uploadMode === 'file' ? (
                <Button
                  variant="default"
                  size="sm"
                  disabled={isBatchRunning || batchStats.queuedCount === 0}
                  onClick={() => void startBatchUpload()}
                >
                  {isBatchRunning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <UploadCloud className="h-3.5 w-3.5" />
                  )}
                  {isBatchRunning
                    ? `Processing ${batchStats.processedCount}/${batchStats.total}...`
                    : batchStats.queuedCount > 1
                      ? `Upload & Trigger ${batchStats.queuedCount} Files (WF02)`
                      : 'Upload & Trigger WF02'}
                </Button>
              ) : (
                <Button
                  variant="default"
                  size="sm"
                  disabled={wf02PasteMutation.isPending || wf02Tracker.isTracking || !csvText.trim()}
                  onClick={() => wf02PasteMutation.mutate()}
                >
                  {wf02PasteMutation.isPending || wf02Tracker.isTracking ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <UploadCloud className="h-3.5 w-3.5" />
                  )}
                  {wf02Tracker.isTracking ? 'Reconciling...' : 'Trigger WF02'}
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Approve Match Confirmation Modal */}
      <Dialog open={Boolean(approveTarget)} onOpenChange={(o) => !o && setApproveTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm Reconciliation Match Approval</DialogTitle>
            <DialogDescription>
              This atomically approves reconciliation, marks payment verified, creates payment allocation, updates `fee_invoices.paid_amount`, and logs to `audit_logs`.
            </DialogDescription>
          </DialogHeader>
          {approveTarget && (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
                <p>
                  <strong>Bank Reference:</strong> {approveTarget.bankReference}
                </p>
                <p className="mt-1">
                  <strong>Amount:</strong> {formatINR(approveTarget.amount)}
                </p>
                <p className="mt-1">
                  <strong>Student:</strong>{' '}
                  {selectedStudentObj
                    ? `${selectedStudentObj.name} (${selectedStudentObj.admissionNumber})`
                    : approveTarget.suggestedStudentName || 'Matched Student'}
                </p>
                <p className="mt-1">
                  <strong>Target Invoice:</strong>{' '}
                  {selectedInvoiceObj?.invoiceNumber ||
                    approveTarget.suggestedInvoiceNumber ||
                    'Student Ledger'}
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setApproveTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={approveMutation.isPending}
                  onClick={() => approveMutation.mutate(approveTarget)}
                >
                  {approveMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm &amp; Approve Match
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Reject Match Confirmation Modal */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm Reject Match</DialogTitle>
            <DialogDescription>
              Marks `reconciliations.status = &apos;rejected&apos;` and records reason in the audit log.
            </DialogDescription>
          </DialogHeader>
          {rejectTarget && (
            <div className="space-y-3 text-xs">
              <Input
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder="Reason for rejecting this match..."
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setRejectTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  className="bg-rose-700 hover:bg-rose-800"
                  disabled={rejectMutation.isPending}
                  onClick={() =>
                    rejectMutation.mutate({ item: rejectTarget, note: rejectNote })
                  }
                >
                  {rejectMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm Reject
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
