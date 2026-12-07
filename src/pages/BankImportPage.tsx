import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Papa from 'papaparse';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Play,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import type { BankCsvRowInput } from '@/api/types';
import { useWorkflowPolling } from '@/hooks/useWorkflowPolling';
import {
  CSV_BATCH_SIZE,
  computeWorkflowTimeoutMs,
  runChunkedWorkflowBatches,
  type BatchExecutionProgress,
} from '@/lib/batchRunner';
import { formatINR } from '@/lib/formatters';
import { useAppStore } from '@/store/appStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

type ImportStage = 'idle' | 'uploaded' | 'validated' | 'running' | 'completed' | 'failed';

interface RowValidationError {
  rowNumber: number;
  message: string;
}

const SAMPLE_CSV = `bank_reference,date,amount,description
HDFCN26990101,2026-12-05,49000,NEFT/GIS-2026-0002/VIVAAN PATEL
UPI26990102,2026-12-05,24000,UPI/GIS-2026-0005/SAI IYER TRANSPORT
IMPS26990103,2026-12-05,18500,IMPS/AARAV GUARDIAN FEE G6
NEFT26990104,2026-12-05,32000,NEFT/SELF TRANSFER UNIDENTIFIED
HDFCN26500001,2026-11-02,102000,NEFT/GIS-2026-0001/DUPLICATE TEST`;

export function BankImportPage() {
  const navigate = useNavigate();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();

  const [stage, setStage] = useState<ImportStage>('idle');
  const [fileName, setFileName] = useState<string | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState({
    bankReference: '',
    transactionDate: '',
    amount: '',
    description: '',
  });
  const [validationErrors, setValidationErrors] = useState<RowValidationError[]>([]);
  const [validRows, setValidRows] = useState<BankCsvRowInput[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchExecutionProgress | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  const pollQuery = useWorkflowPolling(activeRunId, {
    timeoutMs: computeWorkflowTimeoutMs(validRows.length),
    onSuccess: (run) => {
      setStage('completed');
      toast({
        variant: 'success',
        title: 'Reconciliation Workflow Completed',
        description: run.summary,
      });
    },
    onError: () => {
      setStage('failed');
    },
  });

  const validateAndNormalize = (
    rows: Record<string, string>[],
    map: typeof mapping
  ) => {
    const errors: RowValidationError[] = [];
    const valid: BankCsvRowInput[] = [];

    rows.forEach((row, idx) => {
      const rowNum = idx + 2; // 1-indexed + header
      const ref = (row[map.bankReference] ?? '').trim();
      const dateStr = (row[map.transactionDate] ?? '').trim();
      const amtRaw = (row[map.amount] ?? '').replace(/[₹,\s]/g, '');
      const desc = (row[map.description] ?? '').trim();

      if (!ref) {
        errors.push({ rowNumber: rowNum, message: 'Missing bank reference / UTR number.' });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) && Number.isNaN(Date.parse(dateStr))) {
        errors.push({ rowNumber: rowNum, message: `Invalid transaction date "${dateStr}". Use YYYY-MM-DD.` });
        return;
      }
      const amt = Number(amtRaw);
      if (!Number.isFinite(amt) || amt <= 0) {
        errors.push({ rowNumber: rowNum, message: `Invalid amount "${row[map.amount] ?? ''}". Must be > 0.` });
        return;
      }

      valid.push({
        bankReference: ref,
        transactionDate: dateStr,
        amount: amt,
        description: desc || 'No narration',
      });
    });

    setValidationErrors(errors);
    setValidRows(valid);
    setStage(valid.length > 0 ? 'validated' : 'uploaded');
  };

  const parseCsvText = (text: string, name: string) => {
    setActiveRunId(null);
    setBatchProgress(null);
    setBatchError(null);
    Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        if (results.errors.length > 0 && results.data.length === 0) {
          toast({
            variant: 'error',
            title: 'Invalid CSV format',
            description: results.errors[0].message,
          });
          setStage('failed');
          return;
        }
        const cols = results.meta.fields ?? [];
        setFileName(name);
        setHeaders(cols);
        setRawRows(results.data);

        const autoMap = {
          bankReference:
            cols.find((c) => /ref|utr|txn/i.test(c)) ?? cols[0] ?? '',
          transactionDate:
            cols.find((c) => /date/i.test(c)) ?? cols[1] ?? '',
          amount:
            cols.find((c) => /amt|amount|credit/i.test(c)) ?? cols[2] ?? '',
          description:
            cols.find((c) => /desc|narr|remark/i.test(c)) ?? cols[3] ?? '',
        };
        setMapping(autoMap);
        setStage('uploaded');
        validateAndNormalize(results.data, autoMap);
      },
    });
  };

  const handleFile = (file: File) => {
    if (!file.name.toLowerCase().endsWith('.csv')) {
      toast({
        variant: 'error',
        title: 'Unsupported file type',
        description: 'Please upload a valid .csv bank statement file.',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      parseCsvText(String(e.target?.result ?? ''), file.name);
    };
    reader.readAsText(file);
  };

  const handleLoadSample = async () => {
    try {
      const res = await fetch('/samples/demo-bank-statement.csv');
      if (res.ok) {
        const text = await res.text();
        parseCsvText(text, 'demo-bank-statement.csv');
        return;
      }
    } catch {
      // Fallback to inline sample
    }
    parseCsvText(SAMPLE_CSV, 'demo-bank-statement.csv');
  };

  const handleDownloadSample = () => {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_bank_statement.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleStartReconciliation = async () => {
    if (validRows.length === 0) return;
    setBatchError(null);
    setBatchProgress(null);
    setStage('running');

    if (validRows.length <= CSV_BATCH_SIZE) {
      try {
        const res = await api.runReconciliation(
          validRows,
          {
            userId: user.id,
            userName: user.name,
            userRole: role,
            userEmail: user.email,
          },
          schoolId
        );
        setActiveRunId(res.runId);
      } catch (err) {
        setStage('failed');
        toast({
          variant: 'error',
          title: 'Failed to trigger WF02',
          description: err instanceof Error ? err.message : 'Service unavailable',
        });
      }
      return;
    }

    const controller = new AbortController();
    batchAbortRef.current = controller;
    try {
      const result = await runChunkedWorkflowBatches({
        items: validRows,
        chunkSize: CSV_BATCH_SIZE,
        perBatchTimeoutMs: computeWorkflowTimeoutMs(CSV_BATCH_SIZE),
        signal: controller.signal,
        triggerBatch: async (chunk) => {
          const res = await api.runReconciliation(
            chunk,
            {
              userId: user.id,
              userName: user.name,
              userRole: role,
              userEmail: user.email,
            },
            schoolId
          );
          return res.runId;
        },
        onProgress: (p) => setBatchProgress(p),
      });

      if (result.failedBatches.length > 0) {
        const msg = `${result.failedBatches.length} of ${result.totalBatches} reconciliation batch(es) failed (Batch ${result.failedBatches[0].batchIndex}: ${result.failedBatches[0].error}).`;
        setBatchError(msg);
        setStage('failed');
        toast({
          variant: 'error',
          title: 'Bulk Bank Reconciliation Partially Failed',
          description: msg,
        });
      } else {
        setStage('completed');
        toast({
          variant: 'success',
          title: 'Bulk WF02 Reconciliation Completed',
          description: `Processed ${result.totalItems} bank transactions across ${result.totalBatches} batches.`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk reconciliation aborted.';
      setBatchError(msg);
      setStage('failed');
      toast({
        variant: 'error',
        title: 'Bulk Bank Reconciliation Stopped',
        description: msg,
      });
    } finally {
      batchAbortRef.current = null;
    }
  };

  const steps: Array<{ key: ImportStage; label: string }> = [
    { key: 'uploaded', label: '1. Uploaded' },
    { key: 'validated', label: '2. Validated' },
    { key: 'running', label: '3. Running WF02' },
    { key: 'completed', label: stage === 'failed' ? '4. Failed' : '4. Completed' },
  ];

  const stageOrder: Record<ImportStage, number> = {
    idle: 0,
    uploaded: 1,
    validated: 2,
    running: 3,
    completed: 4,
    failed: 4,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Bank Statement Import
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Upload bank CSV statements, validate fields client-side, and trigger WF02 Payment Reconciliation
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleDownloadSample}>
            <Download className="h-3.5 w-3.5" />
            Download Sample CSV
          </Button>
          <Button variant="gold" size="sm" onClick={handleLoadSample}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Load Demo Bank Statement CSV
          </Button>
        </div>
      </div>

      {/* Stepper */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {steps.map((s, idx) => {
              const current = stageOrder[stage];
              const stepIdx = idx + 1;
              const isDone = current > stepIdx || (stage === 'completed' && stepIdx === 4);
              const isActive = current === stepIdx;
              const isFailed = stage === 'failed' && stepIdx === 4;
              return (
                <div
                  key={s.key}
                  className={cn(
                    'flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-medium',
                    isFailed && 'border-rose-200 bg-rose-50 text-rose-800',
                    isDone && !isFailed && 'border-teal-200 bg-teal-50 text-teal-800',
                    isActive && !isFailed && 'border-[#C9A96E] bg-[#F6EFE2] text-[#0B1F3A]',
                    !isDone && !isActive && !isFailed && 'border-slate-200 bg-[#F5F7FA] text-slate-400'
                  )}
                >
                  {isFailed ? (
                    <XCircle className="h-4 w-4 shrink-0 text-rose-600" />
                  ) : isDone ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-600" />
                  ) : (
                    <span className="h-2 w-2 rounded-full bg-current" />
                  )}
                  <span>{s.label}</span>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Dropzone */}
      <Card>
        <CardContent className="p-6">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
            className={cn(
              'flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors',
              dragOver
                ? 'border-[#C9A96E] bg-[#F6EFE2]/50'
                : 'border-slate-300 bg-[#F5F7FA]/60 hover:border-[#C9A96E]'
            )}
          >
            <UploadCloud className="h-9 w-9 text-[#0B1F3A]/60" />
            <p className="mt-3 text-sm font-semibold text-[#0B1F3A]">
              {fileName ? `Loaded: ${fileName}` : 'Drag & drop bank statement CSV here'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              or click to browse from your computer (.csv with reference, date, amount, narration)
            </p>
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.target.value = '';
              }}
            />
          </label>
        </CardContent>
      </Card>

      {/* Column Mapping + Validation */}
      {rawRows.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle>Column Mapping</CardTitle>
              <CardDescription>Map CSV columns to Gnanova School OS ledger fields</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {(
                [
                  ['bankReference', 'Bank Reference / UTR'],
                  ['transactionDate', 'Transaction Date'],
                  ['amount', 'Credit Amount (INR)'],
                  ['description', 'Narration / Description'],
                ] as const
              ).map(([field, label]) => (
                <div key={field} className="space-y-1">
                  <label className="text-xs font-medium text-[#0B1F3A]">{label}</label>
                  <Select
                    value={mapping[field]}
                    onValueChange={(val) => {
                      const next = { ...mapping, [field]: val };
                      setMapping(next);
                      validateAndNormalize(rawRows, next);
                    }}
                  >
                    <SelectTrigger className="text-xs">
                      <SelectValue placeholder="Select column" />
                    </SelectTrigger>
                    <SelectContent>
                      {headers.map((h) => (
                        <SelectItem key={h} value={h}>
                          {h}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card className="lg:col-span-7">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Validation &amp; Preview</CardTitle>
                <CardDescription>
                  {validRows.length} valid row(s) · {validationErrors.length} error(s)
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                {(stage === 'completed' || pollQuery.isCompleted) ? (
                  <Button variant="teal" size="sm" onClick={() => navigate('/reconciliation')}>
                    Open Reconciliation Centre →
                  </Button>
                ) : (
                  <Button
                    variant="default"
                    size="sm"
                    disabled={validRows.length === 0 || stage === 'running'}
                    onClick={handleStartReconciliation}
                  >
                    <Play className="h-3.5 w-3.5" />
                    {stage === 'running' ? 'Running WF02...' : 'Start Reconciliation'}
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {validationErrors.length > 0 && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-rose-900">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Validation Errors ({validationErrors.length})
                  </p>
                  <ul className="mt-1.5 space-y-1 text-xs text-rose-700">
                    {validationErrors.map((err, idx) => (
                      <li key={idx}>
                        Row {err.rowNumber}: {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {batchProgress && (
                <div className="space-y-2 rounded-xl border border-[#C9A96E]/40 bg-[#F6EFE2]/50 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0B1F3A]">
                      WF02 Bulk Reconciliation: Batch {batchProgress.currentBatch} of{' '}
                      {batchProgress.totalBatches} ({batchProgress.processedItems} /{' '}
                      {batchProgress.totalItems} rows)
                    </span>
                    {stage === 'running' ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => batchAbortRef.current?.abort()}
                      >
                        Cancel
                      </Button>
                    ) : (
                      <Badge variant={batchProgress.failedBatches.length > 0 ? 'rose' : 'teal'}>
                        {batchProgress.failedBatches.length > 0 ? 'partial/failed' : 'completed'}
                      </Badge>
                    )}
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
                  <div className="flex flex-wrap gap-3 pt-1 text-[11px] tabular-nums text-[#0B1F3A]">
                    <span>
                      Processed: <strong>{batchProgress.aggregatedMetrics.processed_count ?? 0}</strong>
                    </span>
                    <span>
                      Matched: <strong>{batchProgress.aggregatedMetrics.matched_count ?? 0}</strong>
                    </span>
                    <span>
                      Duplicates: <strong>{batchProgress.aggregatedMetrics.duplicate_count ?? 0}</strong>
                    </span>
                    <span>
                      Review Queue: <strong>{batchProgress.aggregatedMetrics.review_queue_count ?? 0}</strong>
                    </span>
                  </div>
                </div>
              )}

              {pollQuery.data && (
                <div className="rounded-xl border border-[#C9A96E]/40 bg-[#F6EFE2]/50 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#0B1F3A]">
                      {pollQuery.data.workflowCode}: {pollQuery.data.workflowName}
                    </span>
                    <Badge
                      variant={
                        pollQuery.data.status === 'success'
                          ? 'teal'
                          : pollQuery.data.status === 'failed' || pollQuery.data.status === 'timed_out'
                            ? 'rose'
                            : 'amber'
                      }
                    >
                      {pollQuery.data.status}
                    </Badge>
                  </div>
                  <p className="mt-1 text-slate-600">
                    {pollQuery.statusMessage || pollQuery.data.summary}
                  </p>
                  {pollQuery.isCompleted && pollQuery.data.resultPayload && (
                    <div className="mt-2 flex flex-wrap gap-3 border-t border-[#C9A96E]/30 pt-2 text-[11px] tabular-nums text-[#0B1F3A]">
                      <span>
                        Processed: <strong>{String(pollQuery.data.resultPayload.processed_count ?? 0)}</strong>
                      </span>
                      <span>
                        Matched: <strong>{String(pollQuery.data.resultPayload.matched_count ?? 0)}</strong>
                      </span>
                      <span>
                        Duplicates: <strong>{String(pollQuery.data.resultPayload.duplicate_count ?? 0)}</strong>
                      </span>
                      <span>
                        Review Queue: <strong>{String(pollQuery.data.resultPayload.review_queue_count ?? 0)}</strong>
                      </span>
                    </div>
                  )}
                </div>
              )}

              {(batchError || pollQuery.isFailed || pollQuery.isTimedOut || pollQuery.error) && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>
                    {batchError ||
                      pollQuery.error ||
                      pollQuery.statusMessage ||
                      pollQuery.run?.errorMessage ||
                      'WF02 Reconciliation workflow failed or timed out.'}
                  </span>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <th className="py-2 pr-3">Bank Ref</th>
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3 text-right">Amount</th>
                      <th className="py-2">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {validRows.slice(0, 6).map((r, i) => (
                      <tr key={i}>
                        <td className="py-2 pr-3 font-mono text-[11px] text-[#0B1F3A]">
                          {r.bankReference}
                        </td>
                        <td className="py-2 pr-3 text-slate-600">{r.transactionDate}</td>
                        <td className="py-2 pr-3 text-right font-semibold tabular-nums text-[#0F766E]">
                          {formatINR(r.amount)}
                        </td>
                        <td className="py-2 text-slate-600">{r.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {validRows.length > 6 && (
                  <p className="mt-2 text-[11px] text-slate-400">
                    Showing first 6 of {validRows.length} validated rows. All {validRows.length}{' '}
                    rows will be sent to WF02.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
