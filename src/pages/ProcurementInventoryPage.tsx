import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownUp,
  Check,
  CheckCircle2,
  ClipboardList,
  Loader2,
  PackageCheck,
  Plus,
  Scale,
  ShoppingCart,
  X,
} from 'lucide-react';
import { operationsApi } from '@/api/operationsApi';
import type { PurchaseRequestItem, VendorQuotationItem } from '@/api/types';
import { useWorkflowRunTracker } from '@/hooks/useWorkflowRunTracker';
import { formatDate, formatDateTime, formatINR, toPaise } from '@/lib/formatters';
import { useAppStore } from '@/store/appStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { PageSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

export function ProcurementInventoryPage() {
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();

  const [wf05RunId, setWf05RunId] = useState<string | null>(null);
  const [lastRoutingBanner, setLastRoutingBanner] = useState<string | null>(null);

  // Submit Purchase Request Modal
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [prRef, setPrRef] = useState(() => `PR-2026-${Math.floor(110 + Math.random() * 800)}`);
  const [prDept, setPrDept] = useState('ACAD-LAB');
  const [prCategory, setPrCategory] = useState('Equipment & Consumables');
  const [prAmount, setPrAmount] = useState('55000');
  const [prDesc, setPrDesc] = useState('');

  // Post GRN Modal
  const [grnModalOpen, setGrnModalOpen] = useState(false);
  const [grnMode, setGrnMode] = useState<'itemized' | 'wf05'>('itemized');
  const [grnItemCode, setGrnItemCode] = useState('ITM-STAT-A4');
  const [grnPoId, setGrnPoId] = useState('');
  const [grnItemId, setGrnItemId] = useState('');
  const [grnRef, setGrnRef] = useState('');
  const [grnReceivedQty, setGrnReceivedQty] = useState('10');
  const [grnAcceptedQty, setGrnAcceptedQty] = useState('10');
  const [grnRejectedQty, setGrnRejectedQty] = useState('0');
  const [grnNotes, setGrnNotes] = useState('');

  // PR Decision Modal
  const [rejectPrTarget, setRejectPrTarget] = useState<PurchaseRequestItem | null>(null);
  const [rejectPrReason, setRejectPrReason] = useState('Stock sufficient / deferred');

  // Quotations & PO Creation Modal
  const [quotePrTarget, setQuotePrTarget] = useState<PurchaseRequestItem | null>(null);
  const [quoteVendorId, setQuoteVendorId] = useState('');
  const [quoteSubtotal, setQuoteSubtotal] = useState('25000');
  const [quoteTax, setQuoteTax] = useState('4500');
  const [quoteDeliveryDays, setQuoteDeliveryDays] = useState('7');
  const [quoteNotes, setQuoteNotes] = useState('');
  const [selectedQuoteId, setSelectedQuoteId] = useState('');
  const [selectionReason, setSelectionReason] = useState('');
  const [poExpectedDelivery, setPoExpectedDelivery] = useState(
    () => new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10)
  );

  // Stock Issue / Adjust Modal
  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [adjItemId, setAdjItemId] = useState('');
  const [adjType, setAdjType] = useState<'issue' | 'adjustment_in' | 'adjustment_out'>('issue');
  const [adjQty, setAdjQty] = useState('1');
  const [adjNotes, setAdjNotes] = useState('');

  const { data: procData, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['procurement-inventory', schoolId],
    queryFn: () => operationsApi.getProcurementAndInventory(schoolId),
  });

  const { data: budgetData } = useQuery({
    queryKey: ['budgets', schoolId],
    queryFn: () => operationsApi.getBudgetsAndCommitments(schoolId),
  });

  const { data: vendors = [] } = useQuery({
    queryKey: ['vendors', schoolId],
    queryFn: () => operationsApi.getVendors(schoolId),
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['departments', schoolId],
    queryFn: () => operationsApi.getDepartments(schoolId),
  });

  const { data: stockLedger = [] } = useQuery({
    queryKey: ['stock-transactions', schoolId],
    queryFn: () => operationsApi.getStockTransactions(schoolId),
  });

  const { data: prQuotations = [] } = useQuery({
    queryKey: ['pr-quotations', schoolId, quotePrTarget?.id],
    queryFn: () => operationsApi.getQuotationsForPr(quotePrTarget!.id, schoolId),
    enabled: Boolean(quotePrTarget?.id),
  });

  const wf05Tracker = useWorkflowRunTracker(wf05RunId, {
    onSuccess: (run) => {
      setWf05RunId(null);
      setLastRoutingBanner(run.summary);
      void queryClient.invalidateQueries({ queryKey: ['procurement-inventory', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['budgets', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
    },
    onError: () => setWf05RunId(null),
  });

  const wf05Mutation = useMutation({
    mutationFn: (args: {
      eventType: 'PR_SUBMITTED' | 'PO_APPROVED' | 'GRN_POSTED';
      payload: Record<string, unknown>;
    }) =>
      operationsApi.triggerWf05Event(
        args.eventType,
        args.payload,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res, vars) => {
      setWf05RunId(res.runId);
      setPrModalOpen(false);
      setGrnModalOpen(false);
      toast({
        variant: 'info',
        title: `WF05 Dispatched (${vars.eventType})`,
        description: `Tracking event ${res.batchId}...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'WF05 Event Failed',
        description: err instanceof Error ? err.message : 'Unable to trigger WF05.',
      });
    },
  });

  const prDecisionMutation = useMutation({
    mutationFn: (args: { prId: string; action: 'approve' | 'reject'; reason: string }) =>
      operationsApi.decidePurchaseRequest(
        args.prId,
        args.action,
        args.reason,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (_res, vars) => {
      setRejectPrTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['procurement-inventory', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: vars.action === 'approve' ? 'success' : 'info',
        title: vars.action === 'approve' ? 'Purchase Request Approved' : 'Purchase Request Rejected',
        description:
          vars.action === 'approve'
            ? 'PR approved. You can now compare vendor quotations and issue a Purchase Order.'
            : 'PR rejected and logged to audit trail.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'PR Decision Failed',
        description: err instanceof Error ? err.message : 'Could not update purchase request.',
      });
    },
  });

  const addQuoteMutation = useMutation({
    mutationFn: () =>
      operationsApi.addVendorQuotation(
        {
          prId: quotePrTarget!.id,
          vendorId: quoteVendorId || vendors[0]?.id || '',
          quotedSubtotal: Number(quoteSubtotal) || 0,
          taxAmount: Number(quoteTax) || 0,
          deliveryDays: Number(quoteDeliveryDays) || 7,
          notes: quoteNotes,
        },
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      setQuoteNotes('');
      void queryClient.invalidateQueries({ queryKey: ['pr-quotations', schoolId, quotePrTarget?.id] });
      toast({
        variant: 'success',
        title: 'Vendor Quotation Added',
        description: 'Added to PR comparison matrix (select manually with a reason to raise a PO).',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Failed to Add Quotation',
        description: err instanceof Error ? err.message : 'Unable to save quotation.',
      });
    },
  });

  const createPoMutation = useMutation({
    mutationFn: (quote: VendorQuotationItem) =>
      operationsApi.selectQuotationAndCreatePo(
        {
          pr: quotePrTarget!,
          quotation: quote,
          selectionReason,
          expectedDelivery: poExpectedDelivery,
        },
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setQuotePrTarget(null);
      setSelectedQuoteId('');
      setSelectionReason('');
      void queryClient.invalidateQueries({ queryKey: ['procurement-inventory', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['pr-quotations'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: `Purchase Order Created (${res.poNumber})`,
        description: 'Draft/Pending PO created. Approve PO to lock budget commitment via WF05.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'PO Creation Failed',
        description: err instanceof Error ? err.message : 'Unable to create Purchase Order.',
      });
    },
  });

  const itemizedGrnMutation = useMutation({
    mutationFn: () =>
      operationsApi.postItemizedGrn(
        {
          poId: grnPoId,
          itemId: grnItemId,
          receivedQty: Number(grnReceivedQty) || 0,
          acceptedQty: Number(grnAcceptedQty) || 0,
          rejectedQty: Number(grnRejectedQty) || 0,
          grnReference: grnRef,
          notes: grnNotes,
        },
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setGrnModalOpen(false);
      setGrnNotes('');
      void queryClient.invalidateQueries({ queryKey: ['procurement-inventory', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['stock-transactions', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: `Goods Receipt Posted (${res.grnNumber})`,
        description: 'Accepted stock incremented on inventory balance and recorded in stock ledger.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'GRN Posting Blocked',
        description: err instanceof Error ? err.message : 'Could not post GRN.',
      });
    },
  });

  const adjustStockMutation = useMutation({
    mutationFn: () =>
      operationsApi.adjustStockBalance(
        {
          itemId: adjItemId || procData?.inventory[0]?.id || '',
          txnType: adjType,
          quantity: Number(adjQty) || 0,
          notes: adjNotes,
        },
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      setStockModalOpen(false);
      setAdjNotes('');
      void queryClient.invalidateQueries({ queryKey: ['procurement-inventory', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['stock-transactions', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
      toast({
        variant: 'success',
        title: 'Stock Ledger Updated',
        description: 'Item quantity and transaction history persisted.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Stock Update Failed',
        description: err instanceof Error ? err.message : 'Could not update stock balance.',
      });
    },
  });

  const lowestQuoteId = useMemo(() => {
    if (prQuotations.length === 0) return null;
    let lowest = prQuotations[0];
    for (const q of prQuotations) {
      if (q.quotedTotal < lowest.quotedTotal) lowest = q;
    }
    return lowest.id;
  }, [prQuotations]);

  if (isLoading) return <PageSkeleton />;
  if (isError || !procData) {
    return (
      <ErrorState
        title="Unable to load Procurement & Inventory"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  }

  const budgets = budgetData?.budgets ?? [];
  const openPrCount = procData.purchaseRequests.filter(
    (p) => p.status !== 'approved' && p.status !== 'rejected'
  ).length;
  const pendingPoCount = procData.purchaseOrders.filter((p) => p.status !== 'approved').length;
  const approvedPoCount = procData.purchaseOrders.filter((p) => p.status === 'approved').length;
  const lowStockCount = procData.inventory.filter((i) => i.isLowStock).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Procurement, Budgets &amp; Inventory
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Request-to-PO flow, quotation comparison, itemized GRN, stock ledger &amp; WF05 routing
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setAdjItemId(procData.inventory[0]?.id ?? '');
              setStockModalOpen(true);
            }}
          >
            <ArrowDownUp className="h-4 w-4" />
            Issue / Adjust Stock
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setGrnPoId(
                procData.purchaseOrders.find((p) => p.status === 'approved')?.id ??
                  procData.purchaseOrders[0]?.id ??
                  ''
              );
              setGrnItemId(procData.inventory[0]?.id ?? '');
              setGrnRef(`GRN-${Date.now().toString().slice(-5)}`);
              setGrnModalOpen(true);
            }}
            disabled={wf05Mutation.isPending || wf05Tracker.isTracking}
          >
            <PackageCheck className="h-4 w-4" />
            Post Goods Receipt (GRN)
          </Button>
          <Button
            variant="gold"
            size="sm"
            onClick={() => {
              setPrRef(`PR-2026-${Math.floor(110 + Math.random() * 800)}`);
              if (departments.length > 0 && !departments.some((d) => d.code === prDept)) {
                setPrDept(departments[0].code);
              }
              if (budgets.length > 0) {
                setPrCategory(budgets[0].costCategory);
              }
              setPrModalOpen(true);
            }}
            disabled={wf05Mutation.isPending || wf05Tracker.isTracking}
          >
            <Plus className="h-4 w-4" />
            Submit Purchase Request
          </Button>
        </div>
      </div>

      {/* Procurement KPI Overview */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Open Purchase Requests</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0B1F3A]">
              {openPrCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">POs Pending Approval</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-amber-700">
              {pendingPoCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Approved / Active POs</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0F766E]">
              {approvedPoCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">GRNs Posted</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#9A7838]">
              {procData.goodsReceipts.length}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Low-Stock Alerts</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-rose-700">
              {lowStockCount}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Live WF05 Routing Feedback Banner */}
      {(wf05Tracker.isTracking || lastRoutingBanner) && (
        <Card className="border-[#C9A96E]/50 bg-[#F6EFE2]/60">
          <CardContent className="flex items-center justify-between p-3.5 text-xs">
            <div className="flex items-center gap-2">
              {wf05Tracker.isTracking ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#9A7838]" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-teal-700" />
              )}
              <span className="font-medium text-[#0B1F3A]">
                {wf05Tracker.isTracking
                  ? `Routing WF05 event (${wf05Tracker.elapsedSeconds}s)...`
                  : lastRoutingBanner}
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Compact Budget Utilization Bars */}
      <Card>
        <CardHeader>
          <CardTitle>Budget Utilization Snapshot</CardTitle>
          <CardDescription>Approved vs Actual Spend vs Open Commitments</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {budgets.length === 0 ? (
            <div className="md:col-span-3">
              <EmptyState
                title="No budgets found"
                description="Departmental budgets will appear once seeded."
              />
            </div>
          ) : (
            budgets.map((b) => {
              const appP = Math.max(1, toPaise(b.approvedAmount));
              const actPct = Math.min(100, Math.round((toPaise(b.actualSpend) / appP) * 100));
              const cmtPct = Math.min(
                100 - actPct,
                Math.round((toPaise(b.openCommitments) / appP) * 100)
              );
              return (
                <div key={b.id} className="rounded-xl border border-slate-200 p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#0B1F3A]">{b.departmentName}</span>
                    <Badge variant="default">{b.departmentCode}</Badge>
                  </div>
                  <div className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div style={{ width: `${actPct}%` }} className="bg-[#14B8A6]" />
                    <div style={{ width: `${cmtPct}%` }} className="bg-amber-400" />
                  </div>
                  <div className="mt-2 space-y-0.5 text-[11px] tabular-nums text-slate-600">
                    <div className="flex justify-between">
                      <span>Approved:</span>
                      <strong>{formatINR(b.approvedAmount)}</strong>
                    </div>
                    <div className="flex justify-between text-[#0F766E]">
                      <span>Actual Spend:</span>
                      <strong>{formatINR(b.actualSpend)}</strong>
                    </div>
                    <div className="flex justify-between text-amber-700">
                      <span>Open Commitments:</span>
                      <strong>{formatINR(b.openCommitments)}</strong>
                    </div>
                    <div className="flex justify-between text-[#0B1F3A]">
                      <span>Available:</span>
                      <strong>{formatINR(b.availableAmount)}</strong>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {/* Purchase Requests & Purchase Orders */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShoppingCart className="h-4 w-4 text-[#9A7838]" /> Purchase Requests (PR)
            </CardTitle>
            <CardDescription>Principal vs Finance routing via WF05 PR_SUBMITTED</CardDescription>
          </CardHeader>
          <CardContent>
            {procData.purchaseRequests.length === 0 ? (
              <EmptyState
                title="No purchase requests"
                description="Click Submit Purchase Request to route a PR via WF05."
              />
            ) : (
              <div className="space-y-2.5">
                {procData.purchaseRequests.map((pr) => (
                  <div
                    key={pr.id}
                    className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono font-semibold text-[#0B1F3A]">
                          {pr.referenceNumber} · {pr.departmentCode}
                        </p>
                        <p className="mt-0.5 text-slate-600">{pr.description}</p>
                        <p className="mt-1 text-[11px] text-[#9A7838]">
                          Check / Route: {pr.approvalRoute || 'Pending WF05 Routing'}
                        </p>
                        {pr.rejectionReason && (
                          <p className="mt-0.5 text-[11px] text-rose-700">
                            Reason: {pr.rejectionReason}
                          </p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="font-kpi font-semibold tabular-nums text-[#0B1F3A]">
                          {formatINR(pr.amount)}
                        </p>
                        <Badge
                          variant={
                            pr.status === 'approved'
                              ? 'teal'
                              : pr.status === 'rejected'
                                ? 'rose'
                                : pr.status.includes('principal')
                                  ? 'gold'
                                  : 'amber'
                          }
                          className="mt-1"
                        >
                          {pr.status}
                        </Badge>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-100 pt-2">
                      {pr.status !== 'approved' && pr.status !== 'rejected' && (
                        <>
                          <Button
                            size="sm"
                            variant="default"
                            disabled={prDecisionMutation.isPending}
                            onClick={() =>
                              prDecisionMutation.mutate({
                                prId: pr.id,
                                action: 'approve',
                                reason: 'Approved in Procurement Desk',
                              })
                            }
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve PR
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-rose-200 text-rose-700 hover:bg-rose-50"
                            disabled={prDecisionMutation.isPending}
                            onClick={() => {
                              setRejectPrReason('Budget or requirement deferred');
                              setRejectPrTarget(pr);
                            }}
                          >
                            <X className="h-3.5 w-3.5" />
                            Reject PR
                          </Button>
                        </>
                      )}
                      {pr.status !== 'rejected' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setQuoteVendorId(vendors[0]?.id ?? '');
                            setSelectedQuoteId('');
                            setSelectionReason('');
                            setQuotePrTarget(pr);
                          }}
                        >
                          <Scale className="h-3.5 w-3.5 text-[#9A7838]" />
                          Quotations &amp; PO
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Purchase Orders (PO)</CardTitle>
            <CardDescription>Approve PO triggers WF05 PO_APPROVED to lock commitments</CardDescription>
          </CardHeader>
          <CardContent>
            {procData.purchaseOrders.length === 0 ? (
              <EmptyState
                title="No purchase orders"
                description="Purchase orders appear here for commitment locking."
              />
            ) : (
              <div className="space-y-2.5">
                {procData.purchaseOrders.map((po) => (
                  <div
                    key={po.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-xs"
                  >
                    <div>
                      <p className="font-mono font-semibold text-[#0B1F3A]">
                        {po.poNumber} · {po.vendorName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {po.departmentCode} · Created {formatDate(po.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-kpi font-semibold tabular-nums text-[#0B1F3A]">
                        {formatINR(po.totalAmount)}
                      </span>
                      {po.status === 'approved' ? (
                        <Badge variant="teal">Approved</Badge>
                      ) : (
                        <Button
                          size="sm"
                          variant="default"
                          disabled={wf05Mutation.isPending || wf05Tracker.isTracking}
                          onClick={() =>
                            wf05Mutation.mutate({
                              eventType: 'PO_APPROVED',
                              payload: { po_number: po.poNumber },
                            })
                          }
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve PO
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Inventory Stock & Low-Stock Thresholds */}
      <Card>
        <CardHeader>
          <CardTitle>Campus Inventory &amp; Reorder Thresholds</CardTitle>
          <CardDescription>
            Posting a GRN triggers WF05 GRN_POSTED to refresh stock and evaluate low-stock alerts
          </CardDescription>
        </CardHeader>
        <CardContent>
          {procData.inventory.length === 0 ? (
            <EmptyState
              title="No inventory items"
              description="Inventory items and balances will appear here."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-4">Item Code</th>
                    <th className="py-2.5 pr-4">Item Name</th>
                    <th className="py-2.5 pr-4">Category</th>
                    <th className="py-2.5 pr-4 text-right">On Hand</th>
                    <th className="py-2.5 pr-4 text-right">Reorder Threshold</th>
                    <th className="py-2.5 pr-4 text-right">Unit Cost</th>
                    <th className="py-2.5 text-right">Status / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {procData.inventory.map((item) => (
                    <tr key={item.id} className="hover:bg-[#F5F7FA]/60">
                      <td className="py-3 pr-4 font-mono font-semibold text-[#0B1F3A]">
                        {item.itemCode}
                      </td>
                      <td className="py-3 pr-4 font-medium text-[#0B1F3A]">{item.name}</td>
                      <td className="py-3 pr-4 text-slate-500">{item.category}</td>
                      <td className="py-3 pr-4 text-right font-semibold tabular-nums">
                        {item.quantityOnHand} {item.unit}
                      </td>
                      <td className="py-3 pr-4 text-right tabular-nums text-slate-500">
                        {item.reorderThreshold} {item.unit}
                      </td>
                      <td className="py-3 pr-4 text-right tabular-nums text-[#0B1F3A]">
                        {formatINR(item.unitCost)}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          {item.isLowStock ? (
                            <Badge variant="rose">
                              <AlertTriangle className="h-3 w-3" /> Low Stock
                            </Badge>
                          ) : (
                            <Badge variant="teal">Healthy</Badge>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={wf05Mutation.isPending || wf05Tracker.isTracking}
                            onClick={() =>
                              wf05Mutation.mutate({
                                eventType: 'GRN_POSTED',
                                payload: { item_code: item.itemCode },
                              })
                            }
                          >
                            Post GRN
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Submit PR Modal */}
      <Dialog open={prModalOpen} onOpenChange={setPrModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Submit Purchase Request (WF05)</DialogTitle>
            <DialogDescription>
              Fires `WF05` with `PR_SUBMITTED` to evaluate Principal vs Finance routing.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Reference Number</label>
              <Input value={prRef} onChange={(e) => setPrRef(e.target.value)} className="text-xs" />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Department Code</label>
              <Select value={prDept} onValueChange={setPrDept}>
                <SelectTrigger className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {departments.map((d) => (
                    <SelectItem key={d.id} value={d.code}>
                      {d.code} ({d.name})
                    </SelectItem>
                  ))}
                  {departments.length === 0 && (
                    <>
                      <SelectItem value="ADMIN">ADMIN (Administration &amp; Operations)</SelectItem>
                      <SelectItem value="ACAD-LAB">ACAD-LAB (Academics &amp; Labs)</SelectItem>
                      <SelectItem value="TRANS-OPS">TRANS-OPS (Transport &amp; Fleet)</SelectItem>
                    </>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Cost Category</label>
              <Input
                value={prCategory}
                onChange={(e) => setPrCategory(e.target.value)}
                className="text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Amount (₹)</label>
              <Input
                type="number"
                step="0.01"
                value={prAmount}
                onChange={(e) => setPrAmount(e.target.value)}
                className="text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Description</label>
              <Input
                value={prDesc}
                onChange={(e) => setPrDesc(e.target.value)}
                placeholder="e.g. Chemistry lab glassware replenishment"
                className="text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setPrModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={wf05Mutation.isPending}
                onClick={() =>
                  wf05Mutation.mutate({
                    eventType: 'PR_SUBMITTED',
                    payload: {
                      reference_number: prRef,
                      department_code: prDept,
                      cost_category: prCategory,
                      amount: Number(prAmount) || 0,
                      description: prDesc || 'Purchase Request',
                    },
                  })
                }
              >
                {wf05Mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Submit PR to WF05
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Stock Ledger & GRN History */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardList className="h-4 w-4 text-[#9A7838]" /> Stock Ledger &amp; Movements
          </CardTitle>
          <CardDescription>
            Audit-safe inventory movements (`grn_receipt` increases on accepted quantities only; rejected items excluded)
          </CardDescription>
        </CardHeader>
        <CardContent>
          {stockLedger.length === 0 ? (
            <EmptyState
              title="No stock movements recorded yet"
              description="Post an itemized GRN or issue/adjust stock to populate the stock ledger."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-4">Item</th>
                    <th className="py-2.5 pr-4">Type</th>
                    <th className="py-2.5 pr-4 text-right">Qty Delta</th>
                    <th className="py-2.5 pr-4">Location / Notes</th>
                    <th className="py-2.5">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stockLedger.slice(0, 20).map((txn) => (
                    <tr key={txn.id} className="hover:bg-[#F5F7FA]/60">
                      <td className="py-2.5 pr-4">
                        <span className="font-mono font-semibold text-[#0B1F3A]">{txn.itemCode}</span>
                        <span className="ml-1.5 text-slate-600">{txn.itemName}</span>
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge variant={txn.quantityDelta >= 0 ? 'teal' : 'amber'}>
                          {txn.txnType}
                        </Badge>
                      </td>
                      <td
                        className={cn(
                          'py-2.5 pr-4 text-right font-mono font-semibold tabular-nums',
                          txn.quantityDelta >= 0 ? 'text-[#0F766E]' : 'text-rose-700'
                        )}
                      >
                        {txn.quantityDelta > 0 ? `+${txn.quantityDelta}` : txn.quantityDelta} {txn.unit}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-600">
                        {txn.locationName} · {txn.notes || txn.referenceType}
                      </td>
                      <td className="py-2.5 tabular-nums text-slate-500">
                        {formatDateTime(txn.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Post GRN Modal */}
      <Dialog open={grnModalOpen} onOpenChange={setGrnModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Post Goods Receipt Note (GRN)</DialogTitle>
            <DialogDescription>
              Record itemized accepted/rejected quantities (updates stock ledger with idempotency protection) or run WF05 stock alert check.
            </DialogDescription>
          </DialogHeader>

          <Tabs value={grnMode} onValueChange={(v) => setGrnMode(v as 'itemized' | 'wf05')}>
            <TabsList className="w-full">
              <TabsTrigger value="itemized" className="flex-1">
                Itemized PO Receipt
              </TabsTrigger>
              <TabsTrigger value="wf05" className="flex-1">
                Quick WF05 Alert Check
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {grnMode === 'itemized' ? (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-[#0B1F3A]">Approved Purchase Order</label>
                  <Select value={grnPoId} onValueChange={setGrnPoId}>
                    <SelectTrigger className="text-xs">
                      <SelectValue placeholder="Select PO..." />
                    </SelectTrigger>
                    <SelectContent>
                      {procData.purchaseOrders.map((po) => (
                        <SelectItem key={po.id} value={po.id}>
                          {po.poNumber} ({po.vendorName})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#0B1F3A]">GRN Reference (Unique)</label>
                  <Input value={grnRef} onChange={(e) => setGrnRef(e.target.value)} className="text-xs" />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Inventory Item</label>
                <Select value={grnItemId} onValueChange={setGrnItemId}>
                  <SelectTrigger className="text-xs">
                    <SelectValue placeholder="Select item..." />
                  </SelectTrigger>
                  <SelectContent>
                    {procData.inventory.map((i) => (
                      <SelectItem key={i.id} value={i.id}>
                        {i.itemCode} — {i.name} (On hand: {i.quantityOnHand} {i.unit})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block font-medium text-[#0B1F3A]">Received Qty</label>
                  <Input
                    type="number"
                    min="1"
                    value={grnReceivedQty}
                    onChange={(e) => setGrnReceivedQty(e.target.value)}
                    className="text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#0B1F3A]">Accepted Qty</label>
                  <Input
                    type="number"
                    min="0"
                    value={grnAcceptedQty}
                    onChange={(e) => setGrnAcceptedQty(e.target.value)}
                    className="text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#0B1F3A]">Rejected / Damaged</label>
                  <Input
                    type="number"
                    min="0"
                    value={grnRejectedQty}
                    onChange={(e) => setGrnRejectedQty(e.target.value)}
                    className="text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Inspection Notes</label>
                <Input
                  value={grnNotes}
                  onChange={(e) => setGrnNotes(e.target.value)}
                  placeholder="Condition check & bin placement..."
                  className="text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => setGrnModalOpen(false)}>
                  Cancel
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={itemizedGrnMutation.isPending || !grnPoId || !grnItemId || !grnRef.trim()}
                  onClick={() => itemizedGrnMutation.mutate()}
                >
                  {itemizedGrnMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Post Itemized GRN
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Inventory Item</label>
                <Select value={grnItemCode} onValueChange={setGrnItemCode}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {procData.inventory.map((i) => (
                      <SelectItem key={i.id} value={i.itemCode}>
                        {i.itemCode} — {i.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => setGrnModalOpen(false)}>
                  Cancel
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={wf05Mutation.isPending}
                  onClick={() =>
                    wf05Mutation.mutate({
                      eventType: 'GRN_POSTED',
                      payload: { item_code: grnItemCode },
                    })
                  }
                >
                  {wf05Mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Post GRN via WF05
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Quotations Comparison & Create PO Modal */}
      <Dialog open={Boolean(quotePrTarget)} onOpenChange={(o) => !o && setQuotePrTarget(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Vendor Quotations &amp; PO — {quotePrTarget?.referenceNumber}
            </DialogTitle>
            <DialogDescription>
              Compare vendor quotes (lowest evaluated highlighted; human selects vendor with mandatory reason). Only approved PRs can issue POs.
            </DialogDescription>
          </DialogHeader>
          {quotePrTarget && (
            <div className="space-y-4 text-xs">
              {/* Add Quotation Form */}
              <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
                <p className="mb-2 font-semibold text-[#0B1F3A]">Add Vendor Quotation</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <Select value={quoteVendorId} onValueChange={setQuoteVendorId}>
                    <SelectTrigger className="bg-white text-xs sm:col-span-2">
                      <SelectValue placeholder="Select vendor..." />
                    </SelectTrigger>
                    <SelectContent>
                      {vendors.map((v) => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.name} ({v.vendorCode})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    type="number"
                    value={quoteSubtotal}
                    onChange={(e) => setQuoteSubtotal(e.target.value)}
                    placeholder="Subtotal ₹"
                    className="bg-white text-xs"
                  />
                  <Input
                    type="number"
                    value={quoteTax}
                    onChange={(e) => setQuoteTax(e.target.value)}
                    placeholder="Tax ₹"
                    className="bg-white text-xs"
                  />
                  <Input
                    type="number"
                    value={quoteDeliveryDays}
                    onChange={(e) => setQuoteDeliveryDays(e.target.value)}
                    placeholder="Delivery days"
                    className="bg-white text-xs"
                  />
                  <Input
                    value={quoteNotes}
                    onChange={(e) => setQuoteNotes(e.target.value)}
                    placeholder="Terms / warranty notes..."
                    className="bg-white text-xs sm:col-span-2"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={addQuoteMutation.isPending || !quoteVendorId}
                    onClick={() => addQuoteMutation.mutate()}
                  >
                    {addQuoteMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Add Quote
                  </Button>
                </div>
              </div>

              {/* Comparison List */}
              {prQuotations.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-slate-500">
                  No quotations captured for {quotePrTarget.referenceNumber} yet. Add up to 3 vendor quotes above.
                </p>
              ) : (
                <div className="space-y-2">
                  {prQuotations.map((q) => {
                    const isLowest = q.id === lowestQuoteId;
                    const isPicked = selectedQuoteId === q.id || q.isSelected;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => setSelectedQuoteId(q.id)}
                        className={cn(
                          'flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors',
                          isPicked
                            ? 'border-[#0B1F3A] bg-[#F6EFE2]/50'
                            : 'border-slate-200 bg-white hover:bg-[#F5F7FA]'
                        )}
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[#0B1F3A]">{q.vendorName}</span>
                            {isLowest && <Badge variant="teal">Lowest Evaluated</Badge>}
                            {q.isSelected && <Badge variant="gold">Selected</Badge>}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Delivery: {q.deliveryDays} day(s) · Sub {formatINR(q.quotedSubtotal)} + Tax {formatINR(q.taxAmount)}
                            {q.notes ? ` · ${q.notes}` : ''}
                          </p>
                        </div>
                        <p className="font-kpi text-sm font-semibold tabular-nums text-[#0B1F3A]">
                          {formatINR(q.quotedTotal)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Create PO Section */}
              {prQuotations.length > 0 && (
                <div className="space-y-2.5 rounded-xl border border-slate-200 p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-medium text-[#0B1F3A]">
                        Selection Justification (Mandatory)
                      </label>
                      <Input
                        value={selectionReason}
                        onChange={(e) => setSelectionReason(e.target.value)}
                        placeholder="e.g. Lowest compliant quote with 7-day SLA"
                        className="text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-[#0B1F3A]">
                        Expected Delivery Date
                      </label>
                      <Input
                        type="date"
                        value={poExpectedDelivery}
                        onChange={(e) => setPoExpectedDelivery(e.target.value)}
                        className="text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-500">
                      {quotePrTarget.status !== 'approved'
                        ? 'Approve the PR first before creating a Purchase Order.'
                        : 'Creates PO for formal approval & commitment locking.'}
                    </span>
                    <Button
                      size="sm"
                      variant="default"
                      disabled={
                        createPoMutation.isPending ||
                        quotePrTarget.status !== 'approved' ||
                        !selectedQuoteId ||
                        !selectionReason.trim()
                      }
                      onClick={() => {
                        const target = prQuotations.find((q) => q.id === selectedQuoteId);
                        if (target) createPoMutation.mutate(target);
                      }}
                    >
                      {createPoMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Create PO from Selected Quote
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Reject PR Modal */}
      <Dialog open={Boolean(rejectPrTarget)} onOpenChange={(o) => !o && setRejectPrTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Purchase Request</DialogTitle>
            <DialogDescription>
              Rejected requests cannot proceed to quotation selection or Purchase Orders.
            </DialogDescription>
          </DialogHeader>
          {rejectPrTarget && (
            <div className="space-y-3 text-xs">
              <Input
                value={rejectPrReason}
                onChange={(e) => setRejectPrReason(e.target.value)}
                placeholder="Reason for rejecting PR..."
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setRejectPrTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  className="bg-rose-700 hover:bg-rose-800"
                  disabled={prDecisionMutation.isPending || !rejectPrReason.trim()}
                  onClick={() =>
                    prDecisionMutation.mutate({
                      prId: rejectPrTarget.id,
                      action: 'reject',
                      reason: rejectPrReason,
                    })
                  }
                >
                  Confirm Reject PR
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Issue / Adjust Stock Modal */}
      <Dialog open={stockModalOpen} onOpenChange={setStockModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Issue or Adjust Inventory Stock</DialogTitle>
            <DialogDescription>
              Records stock issuance or physical count adjustments in `stock_transactions` and updates balances.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Inventory Item</label>
              <Select value={adjItemId} onValueChange={setAdjItemId}>
                <SelectTrigger className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {procData.inventory.map((i) => (
                    <SelectItem key={i.id} value={i.id}>
                      {i.itemCode} — {i.name} ({i.quantityOnHand} {i.unit})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Movement Type</label>
                <Select
                  value={adjType}
                  onValueChange={(v) =>
                    setAdjType(v as 'issue' | 'adjustment_in' | 'adjustment_out')
                  }
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="issue">Department Issue (-)</SelectItem>
                    <SelectItem value="adjustment_out">Damaged / Shrinkage (-)</SelectItem>
                    <SelectItem value="adjustment_in">Stock Count Addition (+)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Quantity</label>
                <Input
                  type="number"
                  min="1"
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Reference / Notes</label>
              <Input
                value={adjNotes}
                onChange={(e) => setAdjNotes(e.target.value)}
                placeholder="e.g. Issued to Class 10 Chemistry Lab"
                className="text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setStockModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={adjustStockMutation.isPending || !adjItemId}
                onClick={() => adjustStockMutation.mutate()}
              >
                {adjustStockMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Stock Movement
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
