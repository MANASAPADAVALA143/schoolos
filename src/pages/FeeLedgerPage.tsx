import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Loader2,
  MessageSquare,
  Search,
  Send,
  ShieldX,
  UploadCloud,
} from 'lucide-react';
import { operationsApi } from '@/api/operationsApi';
import type { FeeInvoiceLedgerRow, Wf03DispatchResult } from '@/api/types';
import { useWorkflowRunTracker } from '@/hooks/useWorkflowRunTracker';
import { formatDate, formatINR, sumMoney } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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

function ageingBadgeVariant(
  bucket: FeeInvoiceLedgerRow['ageingBucket']
): 'teal' | 'amber' | 'rose' | 'default' {
  switch (bucket) {
    case 'current':
      return 'teal';
    case '1-30':
    case '31-60':
      return 'amber';
    case '61-90':
    case '90+':
      return 'rose';
    default:
      return 'default';
  }
}

export function FeeLedgerPage() {
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();

  const canImportFees = hasPermission(role, 'fees.import');
  const canSendReminders =
    hasPermission(role, 'reminders.dispatch') || hasPermission(role, 'reminders.prepare');

  const [search, setSearch] = useState('');
  const [ageingFilter, setAgeingFilter] = useState<string>('all');
  const [consentFilter, setConsentFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Import Fees (WF01) Modal State
  const [importOpen, setImportOpen] = useState(false);
  const [importTab, setImportTab] = useState<'file' | 'paste'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [csvText, setCsvText] = useState(
    `admission_number,student_name,grade,section,guardian_name,guardian_contact,consent_status,invoice_number,due_date,total_amount\nGIS-2026-0201,Kavya Iyer,8,A,Ramesh Iyer,+919845012345,GRANTED,INV-2026-0201,2026-11-15,64000`
  );
  const [dragActive, setDragActive] = useState(false);
  const [wf01RunId, setWf01RunId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // WF03 Dispatch Tracker & Breakdown State
  const [wf03RunId, setWf03RunId] = useState<string | null>(null);
  const [wf03Result, setWf03Result] = useState<Wf03DispatchResult | null>(null);

  const {
    data: invoices = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['fee-ledger', schoolId],
    queryFn: () => operationsApi.getFeeInvoiceLedger(schoolId),
  });

  const wf01Tracker = useWorkflowRunTracker(wf01RunId, {
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['fee-ledger', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
    },
  });

  const wf03Tracker = useWorkflowRunTracker(wf03RunId, {
    onSuccess: (run) => {
      const summary = (run.outputSummary ?? run.resultPayload ?? {}) as Record<string, unknown>;
      setWf03Result((prev) => ({
        runId: run.id,
        batchId: prev?.batchId || run.referenceId,
        sent_mock: Number(summary.sent_mock ?? prev?.sent_mock ?? 0),
        skipped_no_consent: Number(summary.skipped_no_consent ?? prev?.skipped_no_consent ?? 0),
        skipped_cooldown: Number(summary.skipped_cooldown ?? prev?.skipped_cooldown ?? 0),
        skipped_zero_balance: Number(summary.skipped_zero_balance ?? prev?.skipped_zero_balance ?? 0),
        summary: run.summary,
      }));
      setSelectedIds(new Set());
    },
  });

  const importMutation = useMutation({
    mutationFn: () =>
      operationsApi.uploadAndTriggerWf01(
        importTab === 'file' ? { file: selectedFile ?? undefined } : { csvText },
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setWf01RunId(res.runId);
      toast({
        variant: 'info',
        title: 'Fee Import Queued (WF01)',
        description: `Uploaded & dispatched batch ${res.batchId}. Tracking live completion...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'WF01 Import Failed',
        description: err instanceof Error ? err.message : 'Could not trigger fee import.',
      });
    },
  });

  const wf03Mutation = useMutation({
    mutationFn: (admissionNumbers: string[]) =>
      operationsApi.dispatchWf03Reminders(
        admissionNumbers,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setWf03Result(res);
      setWf03RunId(res.runId);
      toast({
        variant: 'info',
        title: 'WhatsApp Reminders Dispatched (WF03)',
        description: `Tracking batch ${res.batchId} across ${selectedIds.size} selected invoice(s)...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'WF03 Reminder Dispatch Failed',
        description: err instanceof Error ? err.message : 'Unable to send WhatsApp reminders.',
      });
    },
  });

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (ageingFilter !== 'all' && inv.ageingBucket !== ageingFilter) return false;
      if (consentFilter !== 'all' && inv.whatsappConsent !== consentFilter) return false;
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.studentName.toLowerCase().includes(q) ||
        inv.admissionNumber.toLowerCase().includes(q) ||
        inv.guardianName.toLowerCase().includes(q)
      );
    });
  }, [invoices, search, ageingFilter, consentFilter]);

  const totals = useMemo(() => {
    return {
      net: sumMoney(filteredInvoices.map((i) => i.netAmount)),
      paid: sumMoney(filteredInvoices.map((i) => i.paidAmount)),
      balance: sumMoney(filteredInvoices.map((i) => i.balance)),
    };
  }, [filteredInvoices]);

  const allVisibleSelected =
    filteredInvoices.length > 0 && filteredInvoices.every((i) => selectedIds.has(i.id));

  const toggleAllVisible = (checked: boolean) => {
    if (!checked) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(filteredInvoices.map((i) => i.id)));
  };

  const toggleRow = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const selectedAdmissionNumbers = useMemo(() => {
    const set = new Set<string>();
    for (const inv of invoices) {
      if (selectedIds.has(inv.id)) {
        set.add(inv.admissionNumber);
      }
    }
    return Array.from(set);
  }, [invoices, selectedIds]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Fee Collection &amp; Student Ledger
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Invoice ageing, WhatsApp consent audit, WF01 Storage import, and WF03 collection reminders
          </p>
        </div>
        {canImportFees && (
          <Button
            variant="gold"
            size="sm"
            onClick={() => {
              setWf01RunId(null);
              setImportOpen(true);
            }}
          >
            <UploadCloud className="h-4 w-4" />
            Import Fees (CSV / Excel)
          </Button>
        )}
      </div>

      {/* Ledger Totals Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Filtered Net Demand</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0B1F3A]">
              {formatINR(totals.net)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Filtered Collected</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0F766E]">
              {formatINR(totals.paid)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Filtered Balance Due</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#9A7838]">
              {formatINR(totals.balance)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* WF03 Multi-select Action Bar & Result Breakdown */}
      {(selectedIds.size > 0 || wf03Result) && (
        <Card className="border-[#C9A96E]/50 bg-[#F6EFE2]/50">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0B1F3A]">
                <MessageSquare className="h-4 w-4 text-[#9A7838]" />
                {selectedIds.size > 0
                  ? `${selectedIds.size} invoice(s) selected (${selectedAdmissionNumbers.length} unique student admission numbers)`
                  : `WF03 Batch ${wf03Result?.batchId ?? ''} Summary`}
              </div>
              {wf03Result && (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <Badge variant="teal">sent_mock: {wf03Result.sent_mock}</Badge>
                  <Badge variant="rose">
                    skipped_no_consent: {wf03Result.skipped_no_consent}
                  </Badge>
                  <Badge variant="amber">
                    skipped_cooldown: {wf03Result.skipped_cooldown}
                  </Badge>
                  <Badge variant="default">
                    skipped_zero_balance: {wf03Result.skipped_zero_balance}
                  </Badge>
                </div>
              )}
            </div>

            {selectedIds.size > 0 && canSendReminders && (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Clear Selection
                </Button>
                <Button
                  size="sm"
                  variant="default"
                  disabled={wf03Mutation.isPending || wf03Tracker.isTracking}
                  onClick={() => wf03Mutation.mutate(selectedAdmissionNumbers)}
                >
                  {wf03Mutation.isPending || wf03Tracker.isTracking ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Send WhatsApp Reminders (WF03)
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Filters */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice, student, admission no..."
              className="pl-8 text-xs"
            />
          </div>

          <Select value={ageingFilter} onValueChange={setAgeingFilter}>
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All Ageing Buckets" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Ageing Buckets</SelectItem>
              <SelectItem value="current">Current (Not Overdue)</SelectItem>
              <SelectItem value="1-30">1–30 Days Overdue</SelectItem>
              <SelectItem value="31-60">31–60 Days Overdue</SelectItem>
              <SelectItem value="61-90">61–90 Days Overdue</SelectItem>
              <SelectItem value="90+">90+ Days Overdue</SelectItem>
            </SelectContent>
          </Select>

          <Select value={consentFilter} onValueChange={setConsentFilter}>
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All WhatsApp Consent" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All WhatsApp Consent</SelectItem>
              <SelectItem value="granted">Consent Granted</SelectItem>
              <SelectItem value="pending">Consent Pending</SelectItem>
              <SelectItem value="revoked">Consent Revoked</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {/* Invoices Table */}
      <Card>
        {isLoading ? (
          <TableSkeleton rows={8} />
        ) : isError ? (
          <div className="p-4">
            <ErrorState
              title="Unable to load Student Fee Ledger"
              message={error instanceof Error ? error.message : undefined}
              onRetry={() => refetch()}
            />
          </div>
        ) : filteredInvoices.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No fee invoices match your filters"
              description="Adjust search/ageing filters or import student fee data via WF01."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F5F7FA]/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="w-10 px-4 py-3">
                    <Checkbox
                      checked={allVisibleSelected}
                      onCheckedChange={(v) => toggleAllVisible(Boolean(v))}
                      aria-label="Select all visible invoices"
                    />
                  </th>
                  <th className="px-3 py-3">Invoice</th>
                  <th className="px-3 py-3">Student &amp; Guardian</th>
                  <th className="px-3 py-3 text-right">Net Amount</th>
                  <th className="px-3 py-3 text-right">Paid</th>
                  <th className="px-3 py-3 text-right">Balance</th>
                  <th className="px-3 py-3 text-right">Overdue</th>
                  <th className="px-3 py-3">Ageing</th>
                  <th className="px-3 py-3">WhatsApp Consent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.map((inv) => (
                  <tr
                    key={inv.id}
                    className={cn(
                      'transition-colors hover:bg-[#F5F7FA]/70',
                      selectedIds.has(inv.id) && 'bg-[#F6EFE2]/45'
                    )}
                  >
                    <td className="px-4 py-3">
                      <Checkbox
                        checked={selectedIds.has(inv.id)}
                        onCheckedChange={(v) => toggleRow(inv.id, Boolean(v))}
                        aria-label={`Select ${inv.invoiceNumber}`}
                      />
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-mono font-semibold text-[#0B1F3A]">
                        {inv.invoiceNumber}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Due {formatDate(inv.dueDate)} · {inv.termLabel}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <Link
                        to={`/students/${inv.studentId}`}
                        className="font-medium text-[#0B1F3A] hover:text-[#9A7838] hover:underline"
                      >
                        {inv.studentName}
                      </Link>
                      <p className="text-[11px] text-slate-500">
                        {inv.admissionNumber} · G{inv.grade}-{inv.section} · {inv.guardianName}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums text-[#0B1F3A]">
                      {formatINR(inv.netAmount)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-[#0F766E]">
                      {formatINR(inv.paidAmount)}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums text-[#9A7838]">
                      {formatINR(inv.balance)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-600">
                      {inv.overdueDays > 0 ? `${inv.overdueDays}d` : '—'}
                    </td>
                    <td className="px-3 py-3">
                      <Badge variant={ageingBadgeVariant(inv.ageingBucket)}>
                        {inv.ageingBucket === 'current' ? 'Current' : `${inv.ageingBucket}d`}
                      </Badge>
                    </td>
                    <td className="px-3 py-3">
                      {inv.whatsappConsent === 'granted' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Granted
                        </span>
                      )}
                      {inv.whatsappConsent === 'pending' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                          <Clock className="h-3.5 w-3.5" /> Pending
                        </span>
                      )}
                      {inv.whatsappConsent === 'revoked' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700">
                          <ShieldX className="h-3.5 w-3.5" /> Revoked
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Import Fees Modal (WF01) */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Import Student &amp; Fee Data (WF01)</DialogTitle>
            <DialogDescription>
              Uploads `.csv` or `.xlsx` to Supabase Storage (`schoolos-imports`) and dispatches WF01 via the server bridge.
            </DialogDescription>
          </DialogHeader>

          <Tabs value={importTab} onValueChange={(v) => setImportTab(v as 'file' | 'paste')}>
            <TabsList className="w-full">
              <TabsTrigger value="file" className="flex-1">
                Upload CSV / Excel
              </TabsTrigger>
              <TabsTrigger value="paste" className="flex-1">
                Quick Paste CSV
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {importTab === 'file' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const f = e.dataTransfer.files?.[0];
                if (f) setSelectedFile(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                'mt-2 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors',
                dragActive
                  ? 'border-[#C9A96E] bg-[#F6EFE2]/40'
                  : 'border-slate-200 bg-[#F5F7FA] hover:border-[#C9A96E]'
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setSelectedFile(f);
                }}
              />
              <FileSpreadsheet className="mb-2 h-8 w-8 text-[#9A7838]" />
              {selectedFile ? (
                <>
                  <p className="text-xs font-semibold text-[#0B1F3A]">{selectedFile.name}</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {(selectedFile.size / 1024).toFixed(1)} KB · Ready for Storage upload
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xs font-semibold text-[#0B1F3A]">
                    Drag &amp; drop `.csv` or `.xlsx` file here, or click to browse
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Stored in public bucket `schoolos-imports` before triggering WF01
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="mt-2 space-y-2">
              <label className="text-xs font-medium text-[#0B1F3A]">CSV Text Payload</label>
              <textarea
                rows={6}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 font-mono text-[11px] text-[#0B1F3A] focus:border-[#C9A96E] focus:bg-white focus:outline-none"
              />
            </div>
          )}

          {/* Live Run Progress Tracker */}
          {wf01RunId && (
            <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#0B1F3A]">
                  WF01 Status: {wf01Tracker.status?.toUpperCase()}
                </span>
                <span className="text-[11px] text-slate-500">
                  {wf01Tracker.elapsedSeconds}s elapsed
                </span>
              </div>
              {wf01Tracker.run?.summary && (
                <p className="mt-1 text-[11px] text-slate-600">{wf01Tracker.run.summary}</p>
              )}
              {wf01Tracker.error && (
                <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-700">
                  <AlertCircle className="h-3.5 w-3.5" /> {wf01Tracker.error}
                </p>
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
                importMutation.isPending ||
                wf01Tracker.isTracking ||
                (importTab === 'file' ? !selectedFile : !csvText.trim())
              }
              onClick={() => importMutation.mutate()}
            >
              {importMutation.isPending || wf01Tracker.isTracking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <UploadCloud className="h-3.5 w-3.5" />
              )}
              {wf01Tracker.isTracking ? 'Processing WF01...' : 'Upload & Trigger WF01'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
