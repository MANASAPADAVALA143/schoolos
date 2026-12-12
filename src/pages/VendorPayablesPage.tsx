import React, { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  FileUp,
  Loader2,
  Plus,
  ReceiptIndianRupee,
  ScanText,
  Search,
  ShieldAlert,
  UploadCloud,
  X,
} from 'lucide-react';
import { operationsApi } from '@/api/operationsApi';
import type { ThreeWayMatchStatus, VendorInvoiceItem } from '@/api/types';
import { useWorkflowRunTracker } from '@/hooks/useWorkflowRunTracker';
import { addMoney, formatDate, formatINR, sumMoney } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { cn } from '@/lib/utils';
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

function matchPillVariant(
  status: ThreeWayMatchStatus
): 'teal' | 'amber' | 'rose' | 'default' {
  switch (status) {
    case 'matched':
      return 'teal';
    case 'price_variance':
    case 'quantity_variance':
      return 'amber';
    case 'mismatch':
    case 'missing_grn':
      return 'rose';
    case 'not_applicable':
    default:
      return 'default';
  }
}

function matchPillLabel(status: ThreeWayMatchStatus): string {
  switch (status) {
    case 'matched':
      return 'Matched (3-Way OK)';
    case 'mismatch':
      return 'Mismatch';
    case 'not_applicable':
      return 'Not Applicable';
    case 'price_variance':
      return 'Price Variance';
    case 'quantity_variance':
      return 'Quantity Variance';
    case 'missing_grn':
      return 'Missing GRN';
  }
}

export function VendorPayablesPage() {
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();

  const canManagePayables = hasPermission(role, 'reports.financial.read');

  const [apTab, setApTab] = useState<'register' | 'planning'>('register');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [humanReviewedMap, setHumanReviewedMap] = useState<Record<string, boolean>>({});
  const [approveTarget, setApproveTarget] = useState<VendorInvoiceItem | null>(null);
  const [rejectTarget, setRejectTarget] = useState<VendorInvoiceItem | null>(null);
  const [rejectReason, setRejectReason] = useState('Variance disputed with vendor');
  const [payTarget, setPayTarget] = useState<VendorInvoiceItem | null>(null);
  const [paymentRefInput, setPaymentRefInput] = useState('');
  const [duplicateOverrideReason, setDuplicateOverrideReason] = useState('');

  // New Vendor Bill / PDF / OCR Drawer Modal
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [entryMode, setEntryMode] = useState<'pdf' | 'ocr' | 'manual'>('pdf');
  const [wf04RunId, setWf04RunId] = useState<string | null>(null);
  const [selectedPdfFile, setSelectedPdfFile] = useState<File | null>(null);
  const [pdfDragActive, setPdfDragActive] = useState(false);
  const [pdfVendorCode, setPdfVendorCode] = useState<string>('auto');
  const [pdfPoNumber, setPdfPoNumber] = useState<string>('');
  const pdfFileInputRef = useRef<HTMLInputElement | null>(null);

  const [vendorCode, setVendorCode] = useState('VND-EDUTECH');
  const [departmentCode, setDepartmentCode] = useState('ACAD-LAB');
  const [poNumber, setPoNumber] = useState('PO-2026-019');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(
    () => new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10)
  );
  const [subtotalStr, setSubtotalStr] = useState('30000.00');
  const [taxStr, setTaxStr] = useState('5400.00');
  const [rawOcrText, setRawOcrText] = useState(
    `TAX INVOICE\nVendor: EduTech Lab Supplies Pvt Ltd (VND-EDUTECH)\nPO Ref: PO-2026-019\nInvoice No: INV-OCR-2026-901\nDate: 2026-12-10\nSubtotal: 30000.00\nGST 18%: 5400.00\nGrand Total: 35400.00`
  );

  const computedTotal = useMemo(
    () => addMoney(subtotalStr, taxStr),
    [subtotalStr, taxStr]
  );

  const { data: vendors = [] } = useQuery({
    queryKey: ['vendors', schoolId],
    queryFn: () => operationsApi.getVendors(schoolId),
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['departments', schoolId],
    queryFn: () => operationsApi.getDepartments(schoolId),
  });

  const {
    data: payables = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['vendor-payables', schoolId],
    queryFn: () => operationsApi.getVendorPayables(schoolId),
  });

  const wf04Tracker = useWorkflowRunTracker(wf04RunId, {
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['vendor-payables', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
      setBillModalOpen(false);
      setWf04RunId(null);
      setSelectedPdfFile(null);
      setPdfPoNumber('');
    },
  });

  const submitBillMutation = useMutation({
    mutationFn: () => {
      const actor = { userId: user.id, userName: user.name, userRole: role, userEmail: user.email };
      if (entryMode === 'pdf') {
        if (!selectedPdfFile) {
          throw new Error('Please choose a PDF vendor invoice first.');
        }
        return operationsApi.submitVendorInvoiceWf04(
          {
            mode: 'pdf',
            file: selectedPdfFile,
            vendor_code: pdfVendorCode !== 'auto' ? pdfVendorCode : undefined,
            po_number: pdfPoNumber.trim() || undefined,
          },
          actor,
          schoolId
        );
      }
      if (entryMode === 'ocr') {
        return operationsApi.submitVendorInvoiceWf04(
          { mode: 'ocr', raw_ocr_text: rawOcrText },
          actor,
          schoolId
        );
      }
      return operationsApi.submitVendorInvoiceWf04(
        {
          mode: 'structured',
          vendor_code: vendorCode,
          department_code: departmentCode,
          po_number: poNumber,
          invoice_number: invoiceNumber.trim() || `INV-${Date.now().toString().slice(-5)}`,
          invoice_date: invoiceDate,
          due_date: dueDate,
          subtotal_amount: Number(subtotalStr) || 0,
          tax_amount: Number(taxStr) || 0,
          total_amount: computedTotal,
        },
        actor,
        schoolId
      );
    },
    onSuccess: (res) => {
      setWf04RunId(res.runId);
      toast({
        variant: 'info',
        title: 'Vendor Invoice Submitted (WF04)',
        description: `Running OCR & 3-Way Match validation (${res.batchId})...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'WF04 Submission Failed',
        description: err instanceof Error ? err.message : 'Could not submit invoice.',
      });
    },
  });

  const approveMutation = useMutation({
    mutationFn: (inv: VendorInvoiceItem) =>
      operationsApi.approveVendorInvoice(
        inv,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      setApproveTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['vendor-payables', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['budgets', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['budget-commitments', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Vendor Bill Approved',
        description:
          'Invoice approved & open PO budget commitments converted to actual spend.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Bill Approval Failed',
        description: err instanceof Error ? err.message : 'Unable to approve bill.',
      });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (args: { inv: VendorInvoiceItem; reason: string }) =>
      operationsApi.rejectVendorInvoice(
        args.inv,
        args.reason,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      setRejectTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['vendor-payables', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'info',
        title: 'Vendor Bill Rejected',
        description: 'Marked rejected and logged to audit trail.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Rejection Failed',
        description: err instanceof Error ? err.message : 'Unable to reject bill.',
      });
    },
  });

  const markPaidMutation = useMutation({
    mutationFn: (args: { inv: VendorInvoiceItem; ref: string }) =>
      operationsApi.markVendorInvoicePaidDemo(
        args.inv,
        args.ref,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      setPayTarget(null);
      setPaymentRefInput('');
      void queryClient.invalidateQueries({ queryKey: ['vendor-payables', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['budgets', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Marked as Paid (Demo)',
        description: 'Simulated payment reference recorded in vendor payables and audit log.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Payment Update Failed',
        description: err instanceof Error ? err.message : 'Unable to mark invoice paid.',
      });
    },
  });

  const todayIso = new Date().toISOString().slice(0, 10);

  const openTotal = useMemo(
    () =>
      sumMoney(
        payables
          .filter((p) => p.status !== 'paid' && p.status !== 'rejected')
          .map((p) => p.totalAmount)
      ),
    [payables]
  );

  const approvedUnpaidList = useMemo(
    () =>
      payables
        .filter((p) => p.status === 'approved')
        .slice()
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [payables]
  );

  const approvedUnpaidTotal = useMemo(
    () => sumMoney(approvedUnpaidList.map((p) => p.totalAmount)),
    [approvedUnpaidList]
  );

  const overdueTotal = useMemo(
    () =>
      sumMoney(
        payables
          .filter((p) => p.status !== 'paid' && p.status !== 'rejected' && p.dueDate < todayIso)
          .map((p) => p.totalAmount)
      ),
    [payables, todayIso]
  );

  const dueSoonCount = useMemo(() => {
    const in30 = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    return payables.filter(
      (p) =>
        p.status !== 'paid' &&
        p.status !== 'rejected' &&
        p.dueDate >= todayIso &&
        p.dueDate <= in30
    ).length;
  }, [payables, todayIso]);

  const reviewPendingCount = payables.filter(
    (p) => p.status === 'draft' || p.status === 'pending_review'
  ).length;

  const filteredPayables = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return payables.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.vendorName.toLowerCase().includes(q) ||
        inv.vendorCode.toLowerCase().includes(q) ||
        (inv.poNumber ?? '').toLowerCase().includes(q) ||
        inv.departmentCode.toLowerCase().includes(q)
      );
    });
  }, [payables, searchQuery, statusFilter]);

  const duplicateSignals = useMemo(() => {
    const invNorm = invoiceNumber.trim().toLowerCase();
    const exactMatch =
      invNorm.length > 0
        ? payables.find(
            (p) =>
              p.vendorCode.toLowerCase() === vendorCode.toLowerCase() &&
              p.invoiceNumber.toLowerCase() === invNorm
          )
        : undefined;
    const suspiciousMatch = payables.find(
      (p) =>
        p.vendorCode.toLowerCase() === vendorCode.toLowerCase() &&
        Math.abs(p.totalAmount - computedTotal) < 0.01 &&
        p.invoiceDate === invoiceDate &&
        p.invoiceNumber.toLowerCase() !== invNorm
    );
    return { exactMatch, suspiciousMatch };
  }, [payables, vendorCode, invoiceNumber, computedTotal, invoiceDate]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Vendor Payables &amp; 3-Way Match
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            WF04 OCR &amp; PO/GRN 3-way matching, duplicate checks, approval workflow, and due-date payment planning
          </p>
        </div>
        {canManagePayables && (
          <Button
            variant="gold"
            size="sm"
            onClick={() => {
              setWf04RunId(null);
              setSelectedPdfFile(null);
              setPdfVendorCode('auto');
              setPdfPoNumber('');
              setDuplicateOverrideReason('');
              if (vendors.length > 0 && !vendors.some((v) => v.vendorCode === vendorCode)) {
                setVendorCode(vendors[0].vendorCode);
              }
              if (departments.length > 0 && !departments.some((d) => d.code === departmentCode)) {
                setDepartmentCode(departments[0].code);
              }
              setBillModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Ingest Vendor Invoice (PDF / OCR)
          </Button>
        )}
      </div>

      {/* AP Overview Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Open Payables Exposure</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0B1F3A]">
              {formatINR(openTotal)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Awaiting Human Review</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-amber-700">
              {reviewPendingCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Approved Unpaid</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0F766E]">
              {formatINR(approvedUnpaidTotal)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Overdue Payables</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-rose-700">
              {formatINR(overdueTotal)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Due Next 30d / Flags</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#9A7838]">
              {dueSoonCount} due · {payables.filter((p) => p.threeWayMatchStatus !== 'matched').length} flags
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Workbench Tabs & Filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs value={apTab} onValueChange={(v) => setApTab(v as 'register' | 'planning')}>
          <TabsList>
            <TabsTrigger value="register">
              Invoice Register ({filteredPayables.length})
            </TabsTrigger>
            <TabsTrigger value="planning">
              <CalendarClock className="mr-1.5 h-3.5 w-3.5" />
              Payment Planning ({approvedUnpaidList.length})
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {apTab === 'register' && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search invoice, vendor, PO..."
                className="pl-8 text-xs"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full text-xs sm:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="draft">Draft (Staged)</SelectItem>
                <SelectItem value="pending_review">Pending Review</SelectItem>
                <SelectItem value="approved">Approved Unpaid</SelectItem>
                <SelectItem value="paid">Paid (Demo)</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {apTab === 'planning' ? (
        <Card>
          {isLoading ? (
            <TableSkeleton rows={5} />
          ) : approvedUnpaidList.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No approved unpaid invoices"
                description="Approve pending vendor invoices after human review to schedule them for payment planning."
                icon={Banknote}
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F5F7FA]/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3">Due Date</th>
                    <th className="px-3 py-3">Invoice &amp; Vendor</th>
                    <th className="px-3 py-3">Department / PO</th>
                    <th className="px-3 py-3 text-right">Amount Due</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {approvedUnpaidList.map((inv) => {
                    const isOverdue = inv.dueDate < todayIso;
                    const daysLeft = Math.ceil(
                      (new Date(inv.dueDate).getTime() - Date.now()) / 86400_000
                    );
                    return (
                      <tr key={inv.id} className="hover:bg-[#F5F7FA]/60">
                        <td className="px-4 py-3">
                          <p className="font-mono font-semibold text-[#0B1F3A]">
                            {formatDate(inv.dueDate)}
                          </p>
                          <Badge
                            variant={isOverdue ? 'rose' : daysLeft <= 7 ? 'amber' : 'teal'}
                            className="mt-1"
                          >
                            {isOverdue
                              ? 'Overdue'
                              : daysLeft <= 7
                                ? `Due in ${Math.max(0, daysLeft)}d`
                                : 'Scheduled'}
                          </Badge>
                        </td>
                        <td className="px-3 py-3">
                          <p className="font-mono font-semibold text-[#0B1F3A]">
                            {inv.invoiceNumber}
                          </p>
                          <p className="text-[11px] text-slate-600">
                            {inv.vendorName} ({inv.vendorCode})
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          <p className="text-xs text-[#0B1F3A]">{inv.departmentCode}</p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {inv.poNumber || 'Direct Bill'}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-right font-kpi font-semibold tabular-nums text-[#0B1F3A]">
                          {formatINR(inv.totalAmount)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            size="sm"
                            variant="default"
                            disabled={!canManagePayables}
                            onClick={() => {
                              setPaymentRefInput(`NEFT-DEMO-${Date.now().toString().slice(-5)}`);
                              setPayTarget(inv);
                            }}
                          >
                            <Banknote className="h-3.5 w-3.5" />
                            Mark as Paid (Demo)
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        /* Payables Table */
        <Card>
          {isLoading ? (
            <TableSkeleton rows={6} />
          ) : isError ? (
            <div className="p-4">
              <ErrorState
                title="Unable to load Vendor Payables"
                message={error instanceof Error ? error.message : undefined}
                onRetry={() => refetch()}
              />
            </div>
          ) : filteredPayables.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No matching vendor invoices"
                description="Adjust search/status filters or submit a vendor bill to trigger WF04 3-way matching."
                icon={ReceiptIndianRupee}
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-[#F5F7FA]/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="w-8 px-3 py-3" />
                    <th className="px-3 py-3">Invoice &amp; Vendor</th>
                    <th className="px-3 py-3">PO / GRN Ref</th>
                    <th className="px-3 py-3 text-right">Subtotal / Tax / Total</th>
                    <th className="px-3 py-3">3-Way Match</th>
                    <th className="px-3 py-3">Human Review</th>
                    <th className="px-3 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPayables.map((inv) => {
                  const isStagedReview = inv.status === 'draft' || inv.status === 'pending_review';
                  const isExpanded =
                    inv.status === 'draft'
                      ? expandedMap[inv.id] !== false
                      : Boolean(expandedMap[inv.id]);
                  const isReviewed = Boolean(inv.humanReviewed || humanReviewedMap[inv.id]);
                  const canApproveRow =
                    canManagePayables &&
                    isStagedReview &&
                    (!inv.requiresHumanReview || isReviewed);

                  return (
                    <React.Fragment key={inv.id}>
                      <tr className="hover:bg-[#F5F7FA]/60">
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedMap((prev) => ({
                                ...prev,
                                [inv.id]: !isExpanded,
                              }))
                            }
                            aria-label="Toggle validation findings"
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-[#0B1F3A]"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-mono font-semibold text-[#0B1F3A]">
                              {inv.invoiceNumber}
                            </p>
                            {inv.status === 'draft' && (
                              <Badge variant="amber" className="text-[10px]">
                                Draft
                              </Badge>
                            )}
                            {inv.extractionSource && (
                              <Badge variant="gold" className="text-[10px]">
                                {inv.extractionSource}
                                {inv.extractionConfidenceScore != null
                                  ? ` · ${inv.extractionConfidenceScore}%`
                                  : ''}
                              </Badge>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600">
                            {inv.vendorName} ({inv.vendorCode})
                          </p>
                          <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                            <span>
                              Inv {formatDate(inv.invoiceDate)} · Due {formatDate(inv.dueDate)}
                            </span>
                            {inv.extractionFileUrl && (
                              <a
                                href={inv.extractionFileUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-0.5 font-medium text-[#9A7838] hover:underline"
                              >
                                {inv.extractionFileName || 'View PDF'}
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <p className="font-mono text-xs text-[#0B1F3A]">
                            {inv.poNumber || 'No PO'}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {inv.grnNumber || 'No GRN'} · {inv.departmentCode}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          <p className="font-semibold text-[#0B1F3A]">
                            {formatINR(inv.totalAmount)}
                          </p>
                          <p className="text-[10px] text-slate-500">
                            Sub {formatINR(inv.subtotalAmount)} + Tax {formatINR(inv.taxAmount)}
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          <Badge variant={matchPillVariant(inv.threeWayMatchStatus)}>
                            {matchPillLabel(inv.threeWayMatchStatus)}
                          </Badge>
                        </td>
                        <td className="px-3 py-3">
                          {inv.status === 'paid' ? (
                            <Badge variant="teal">
                              <CheckCircle2 className="h-3 w-3" /> Paid (Demo)
                            </Badge>
                          ) : inv.status === 'approved' ? (
                            <Badge variant="teal">
                              <CheckCircle2 className="h-3 w-3" /> Approved
                            </Badge>
                          ) : inv.status === 'rejected' ? (
                            <Badge variant="rose">Rejected</Badge>
                          ) : (
                            <div className="space-y-1">
                              {inv.requiresHumanReview && (
                                <Badge variant="amber">
                                  <ShieldAlert className="h-3 w-3" /> Requires Human Review
                                </Badge>
                              )}
                              <label className="flex items-center gap-1.5 text-[11px] text-slate-700">
                                <Checkbox
                                  checked={isReviewed}
                                  onCheckedChange={(v) =>
                                    setHumanReviewedMap((prev) => ({
                                      ...prev,
                                      [inv.id]: Boolean(v),
                                    }))
                                  }
                                />
                                Findings reviewed
                              </label>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right">
                          {isStagedReview ? (
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="default"
                                disabled={!canApproveRow}
                                title={
                                  !isReviewed
                                    ? 'Confirm "Findings reviewed" before approving'
                                    : 'Approve vendor bill'
                                }
                                onClick={() => setApproveTarget(inv)}
                              >
                                <Check className="h-3.5 w-3.5" />
                                Approve Bill
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="border-rose-200 text-rose-700 hover:bg-rose-50"
                                disabled={!canManagePayables}
                                onClick={() => setRejectTarget(inv)}
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {inv.approvedBy ? `By ${inv.approvedBy}` : 'Closed'}
                            </span>
                          )}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#F5F7FA]/80">
                          <td colSpan={7} className="px-6 py-3">
                            <div className="mb-1.5 flex flex-wrap items-center gap-2">
                              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                3-Way Match Validation Findings ({inv.validationFindings.length})
                              </p>
                              <Badge variant={matchPillVariant(inv.threeWayMatchStatus)}>
                                {matchPillLabel(inv.threeWayMatchStatus)}
                              </Badge>
                              {inv.extractionSource && (
                                <Badge variant="gold">{inv.extractionSource}</Badge>
                              )}
                            </div>
                            {inv.validationFindings.length === 0 ? (
                              <p className="text-xs text-slate-500">
                                No exceptions reported.
                              </p>
                            ) : (
                              <ul className="space-y-1 text-xs text-slate-700">
                                {inv.validationFindings.map((finding, idx) => (
                                  <li key={idx} className="flex items-start gap-2">
                                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                                    <span>{finding}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      )}

      {/* Ingest Vendor Invoice Modal (WF04) */}
      <Dialog open={billModalOpen} onOpenChange={setBillModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Ingest Vendor Invoice (WF04)</DialogTitle>
            <DialogDescription>
              Upload a vendor invoice PDF, paste raw OCR text, or enter structured fields to trigger WF04 3-Way Match against PO &amp; GRN.
            </DialogDescription>
          </DialogHeader>

          <Tabs
            value={entryMode}
            onValueChange={(v) => setEntryMode(v as 'pdf' | 'ocr' | 'manual')}
          >
            <TabsList className="w-full">
              <TabsTrigger value="pdf" className="flex-1">
                <FileUp className="mr-1.5 h-3.5 w-3.5" /> Upload PDF
              </TabsTrigger>
              <TabsTrigger value="ocr" className="flex-1">
                <ScanText className="mr-1.5 h-3.5 w-3.5" /> OCR Text
              </TabsTrigger>
              <TabsTrigger value="manual" className="flex-1">
                <FileText className="mr-1.5 h-3.5 w-3.5" /> Manual Entry
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {entryMode === 'pdf' ? (
            <div className="space-y-3 pt-1">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setPdfDragActive(true);
                }}
                onDragLeave={() => setPdfDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setPdfDragActive(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) setSelectedPdfFile(f);
                }}
                onClick={() => pdfFileInputRef.current?.click()}
                className={cn(
                  'flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-7 text-center transition-colors',
                  pdfDragActive
                    ? 'border-[#C9A96E] bg-[#F6EFE2]/40'
                    : 'border-slate-200 bg-[#F5F7FA] hover:border-[#C9A96E]'
                )}
              >
                <input
                  ref={pdfFileInputRef}
                  type="file"
                  accept=".pdf"
                  aria-label="Upload Vendor Invoice PDF"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setSelectedPdfFile(f);
                  }}
                />
                <UploadCloud className="mb-2 h-8 w-8 text-[#9A7838]" />
                {selectedPdfFile ? (
                  <>
                    <p className="text-xs font-semibold text-[#0B1F3A]">
                      {selectedPdfFile.name}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {(selectedPdfFile.size / 1024).toFixed(1)} KB · Ready to upload to{' '}
                      <code>schoolos-imports</code> &amp; run WF04
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-xs font-semibold text-[#0B1F3A]">
                      Upload Vendor Invoice PDF
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Drag &amp; drop a <code>.pdf</code> file here or click to browse · stored under{' '}
                      <code>vendor-invoices/{schoolId}/...</code>
                    </p>
                  </>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">
                    Vendor (Optional)
                  </label>
                  <Select value={pdfVendorCode} onValueChange={setPdfVendorCode}>
                    <SelectTrigger className="text-xs">
                      <SelectValue placeholder="Auto-detect from PDF" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto-detect from PDF</SelectItem>
                      {vendors.map((v) => (
                        <SelectItem key={v.id} value={v.vendorCode}>
                          {v.name} ({v.vendorCode})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">
                    PO Number (Optional)
                  </label>
                  <Input
                    value={pdfPoNumber}
                    onChange={(e) => setPdfPoNumber(e.target.value)}
                    placeholder="e.g. PO-2026-019"
                    className="text-xs"
                  />
                </div>
              </div>
            </div>
          ) : entryMode === 'manual' ? (
            <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">Vendor</label>
                <Select value={vendorCode} onValueChange={setVendorCode}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {vendors.map((v) => (
                      <SelectItem key={v.id} value={v.vendorCode}>
                        {v.name} ({v.vendorCode})
                      </SelectItem>
                    ))}
                    {vendors.length === 0 && (
                      <SelectItem value="VND-EDUTECH">VND-EDUTECH</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">
                  Department Code
                </label>
                {departments.length > 0 ? (
                  <Select value={departmentCode} onValueChange={setDepartmentCode}>
                    <SelectTrigger className="text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {departments.map((d) => (
                        <SelectItem key={d.id} value={d.code}>
                          {d.code} ({d.name})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    value={departmentCode}
                    onChange={(e) => setDepartmentCode(e.target.value)}
                    placeholder="ADMIN"
                    className="text-xs"
                  />
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">PO Number</label>
                <Input
                  value={poNumber}
                  onChange={(e) => setPoNumber(e.target.value)}
                  placeholder="PO-2026-019"
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">
                  Invoice Number
                </label>
                <Input
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  placeholder="INV-2026-991"
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">
                  Invoice Date
                </label>
                <Input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">Due Date</label>
                <Input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">
                  Subtotal (₹)
                </label>
                <Input
                  type="number"
                  step="0.01"
                  value={subtotalStr}
                  onChange={(e) => setSubtotalStr(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0B1F3A]">Tax (₹)</label>
                <Input
                  type="number"
                  step="0.01"
                  value={taxStr}
                  onChange={(e) => setTaxStr(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-xs flex justify-between">
                <span className="text-slate-600">Total Amount (NUMERIC 14,2):</span>
                <strong className="font-kpi text-[#0B1F3A]">{formatINR(computedTotal)}</strong>
              </div>

              {duplicateSignals.exactMatch && (
                <div className="sm:col-span-2 space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                  <p className="font-semibold">
                    Exact Duplicate Blocked: {duplicateSignals.exactMatch.vendorCode} already has invoice{' '}
                    {duplicateSignals.exactMatch.invoiceNumber} ({formatINR(duplicateSignals.exactMatch.totalAmount)}).
                  </p>
                  <Input
                    value={duplicateOverrideReason}
                    onChange={(e) => setDuplicateOverrideReason(e.target.value)}
                    placeholder="Mandatory override reason to permit duplicate submission..."
                    className="bg-white text-xs"
                  />
                </div>
              )}

              {!duplicateSignals.exactMatch && duplicateSignals.suspiciousMatch && (
                <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  Suspicious Combination Warning: Same vendor + amount ({formatINR(computedTotal)}) + invoice date already recorded on{' '}
                  <strong>{duplicateSignals.suspiciousMatch.invoiceNumber}</strong>.
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2 pt-1">
              <label className="text-xs font-medium text-[#0B1F3A]">
                Raw OCR Invoice Text
              </label>
              <textarea
                rows={7}
                value={rawOcrText}
                onChange={(e) => setRawOcrText(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 font-mono text-[11px] text-[#0B1F3A] focus:border-[#C9A96E] focus:bg-white focus:outline-none"
              />
            </div>
          )}

          {wf04RunId && (
            <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#0B1F3A]">
                  WF04 Status: {wf04Tracker.status?.toUpperCase()}
                </span>
                <span className="text-[11px] text-slate-500">
                  {wf04Tracker.elapsedSeconds}s
                </span>
              </div>
              {wf04Tracker.run?.summary && (
                <p className="mt-1 text-[11px] text-slate-600">{wf04Tracker.run.summary}</p>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setBillModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={
                submitBillMutation.isPending ||
                wf04Tracker.isTracking ||
                (entryMode === 'pdf' && !selectedPdfFile) ||
                (entryMode === 'ocr' && !rawOcrText.trim()) ||
                (entryMode === 'manual' &&
                  Boolean(duplicateSignals.exactMatch) &&
                  !duplicateOverrideReason.trim())
              }
              onClick={() => submitBillMutation.mutate()}
            >
              {(submitBillMutation.isPending || wf04Tracker.isTracking) && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              {entryMode === 'pdf' ? 'Upload PDF & Run WF04' : 'Submit to WF04'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Approve Bill Confirmation Modal */}
      <Dialog open={Boolean(approveTarget)} onOpenChange={(o) => !o && setApproveTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm Vendor Bill Approval</DialogTitle>
            <DialogDescription>
              Updates `vendor_invoices.status = &apos;approved&apos;` and converts open `budget_commitments` to `converted_to_actual`.
            </DialogDescription>
          </DialogHeader>
          {approveTarget && (
            <div className="space-y-3 text-xs">
              <div className="space-y-1.5 rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
                <p>
                  <strong>Invoice:</strong> {approveTarget.invoiceNumber}
                </p>
                <p>
                  <strong>Vendor:</strong> {approveTarget.vendorName}
                </p>
                <p>
                  <strong>Amount:</strong> {formatINR(approveTarget.totalAmount)}
                </p>
                <p>
                  <strong>PO Reference:</strong> {approveTarget.poNumber || 'None'}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <Badge variant={matchPillVariant(approveTarget.threeWayMatchStatus)}>
                    {matchPillLabel(approveTarget.threeWayMatchStatus)}
                  </Badge>
                  {approveTarget.extractionSource && (
                    <Badge variant="gold">
                      {approveTarget.extractionSource}
                      {approveTarget.extractionConfidenceScore != null
                        ? ` · ${approveTarget.extractionConfidenceScore}%`
                        : ''}
                    </Badge>
                  )}
                </div>
              </div>
              {approveTarget.validationFindings.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-amber-900">
                    Validation Findings
                  </p>
                  <ul className="space-y-1 text-[11px] text-amber-950">
                    {approveTarget.validationFindings.map((finding, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
                        <span>{finding}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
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
                  Confirm Approve Bill
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Mark as Paid (Demo) Confirmation Modal */}
      <Dialog open={Boolean(payTarget)} onOpenChange={(o) => !o && setPayTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Mark Vendor Invoice as Paid (Demo)</DialogTitle>
            <DialogDescription>
              Records simulated payment reference only — does not initiate any real bank transfer.
            </DialogDescription>
          </DialogHeader>
          {payTarget && (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
                <p>
                  <strong>Invoice:</strong> {payTarget.invoiceNumber}
                </p>
                <p className="mt-1">
                  <strong>Vendor:</strong> {payTarget.vendorName}
                </p>
                <p className="mt-1">
                  <strong>Amount:</strong> {formatINR(payTarget.totalAmount)}
                </p>
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">
                  Simulated Payment Reference
                </label>
                <Input
                  value={paymentRefInput}
                  onChange={(e) => setPaymentRefInput(e.target.value)}
                  placeholder="e.g. NEFT-DEMO-9012"
                  className="text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setPayTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={markPaidMutation.isPending || !paymentRefInput.trim()}
                  onClick={() =>
                    markPaidMutation.mutate({ inv: payTarget, ref: paymentRefInput })
                  }
                >
                  {markPaidMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm Paid (Demo)
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Reject Bill Confirmation Modal */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Vendor Invoice</DialogTitle>
            <DialogDescription>
              Marks invoice rejected and records dispute reason in `audit_logs`.
            </DialogDescription>
          </DialogHeader>
          {rejectTarget && (
            <div className="space-y-3 text-xs">
              <Input
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Reason for rejection..."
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
                    rejectMutation.mutate({ inv: rejectTarget, reason: rejectReason })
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
