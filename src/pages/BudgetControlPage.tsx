import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  Check,
  Edit3,
  Eye,
  Loader2,
  Plus,
  Receipt,
  ShieldAlert,
  X,
} from 'lucide-react';
import { operationsApi } from '@/api/operationsApi';
import type { BudgetSummaryItem, ExpenseRequestItem } from '@/api/types';
import { useDashboardRealtime } from '@/hooks/useDashboardRealtime';
import { addMoney, formatDate, formatDateTime, formatINR, sumMoney, toPaise } from '@/lib/formatters';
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

export function BudgetControlPage() {
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();
  useDashboardRealtime(schoolId);

  const actor = {
    userId: user.id,
    userName: user.name,
    userRole: role,
    userEmail: user.email,
  };

  const [activeTab, setActiveTab] = useState<'overview' | 'expenses' | 'commitments'>('overview');

  // Create / Edit Budget Modal
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState<BudgetSummaryItem | null>(null);
  const [budgetDeptId, setBudgetDeptId] = useState('');
  const [budgetCategory, setBudgetCategory] = useState('Equipment & Consumables');
  const [budgetApprovedStr, setBudgetApprovedStr] = useState('250000');
  const [budgetThresholdStr, setBudgetThresholdStr] = useState('80');

  // Budget Detail Modal
  const [detailBudget, setDetailBudget] = useState<BudgetSummaryItem | null>(null);

  // Submit Expense Request Modal
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expBudgetId, setExpBudgetId] = useState('');
  const [expVendorId, setExpVendorId] = useState('none');
  const [expTitle, setExpTitle] = useState('');
  const [expAmountStr, setExpAmountStr] = useState('15000');
  const [expRequiredDate, setExpRequiredDate] = useState(
    () => new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10)
  );

  // Reject / Pay Expense Modals
  const [rejectExpTarget, setRejectExpTarget] = useState<ExpenseRequestItem | null>(null);
  const [rejectExpNote, setRejectExpNote] = useState('Exceeds quarterly department ceiling');
  const [payExpTarget, setPayExpTarget] = useState<ExpenseRequestItem | null>(null);
  const [payExpRef, setPayExpRef] = useState('');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['budgets', schoolId],
    queryFn: () => operationsApi.getBudgetsAndCommitments(schoolId),
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['departments', schoolId],
    queryFn: () => operationsApi.getDepartments(schoolId),
  });

  const { data: vendors = [] } = useQuery({
    queryKey: ['vendors', schoolId],
    queryFn: () => operationsApi.getVendors(schoolId),
  });

  const { data: expenseRequests = [] } = useQuery({
    queryKey: ['expense-requests', schoolId],
    queryFn: () => operationsApi.getExpenseRequests(schoolId),
  });

  const invalidateBudgetQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['budgets', schoolId] }),
      queryClient.invalidateQueries({ queryKey: ['expense-requests', schoolId] }),
      queryClient.invalidateQueries({ queryKey: ['command-center'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['audit-logs'] }),
    ]);
  };

  const upsertBudgetMutation = useMutation({
    mutationFn: () =>
      operationsApi.upsertBudget(
        {
          id: editingBudget?.id,
          departmentId: editingBudget?.departmentId || budgetDeptId || departments[0]?.id || '',
          costCategory: budgetCategory,
          approvedAmount: Number(budgetApprovedStr) || 0,
          warningThresholdPct: Number(budgetThresholdStr) || 80,
        },
        actor,
        schoolId
      ),
    onSuccess: async () => {
      setBudgetModalOpen(false);
      setEditingBudget(null);
      await invalidateBudgetQueries();
      toast({
        variant: 'success',
        title: editingBudget ? 'Budget Updated' : 'Budget Created',
        description: 'Department allocation & utilization thresholds recalculated.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Budget Save Failed',
        description: err instanceof Error ? err.message : 'Unable to save budget.',
      });
    },
  });

  const selectedExpBudget = useMemo(
    () => (data?.budgets ?? []).find((b) => b.id === expBudgetId) ?? data?.budgets[0] ?? null,
    [data?.budgets, expBudgetId]
  );

  const expAmountNum = Number(expAmountStr) || 0;
  const liveBudgetCheck = useMemo<'within_budget' | 'near_threshold' | 'over_budget'>(() => {
    if (!selectedExpBudget) return 'within_budget';
    const threshold = selectedExpBudget.warningThresholdPct ?? 80;
    const projectedUsed = addMoney(
      addMoney(selectedExpBudget.actualSpend, selectedExpBudget.openCommitments),
      expAmountNum
    );
    if (projectedUsed > selectedExpBudget.approvedAmount || expAmountNum > selectedExpBudget.availableAmount) {
      return 'over_budget';
    }
    const pct =
      selectedExpBudget.approvedAmount > 0
        ? (projectedUsed / selectedExpBudget.approvedAmount) * 100
        : 100;
    return pct >= threshold ? 'near_threshold' : 'within_budget';
  }, [selectedExpBudget, expAmountNum]);

  const createExpenseMutation = useMutation({
    mutationFn: () => {
      if (!selectedExpBudget) {
        throw new Error('Select a department budget before submitting an expense request.');
      }
      return operationsApi.createExpenseRequest(
        {
          departmentId: selectedExpBudget.departmentId || departments[0]?.id || '',
          budgetId: selectedExpBudget.id,
          vendorId: expVendorId !== 'none' ? expVendorId : null,
          title: expTitle,
          amount: expAmountNum,
          requiredDate: expRequiredDate,
          budgetCheckStatus: liveBudgetCheck,
        },
        actor,
        schoolId
      );
    },
    onSuccess: async () => {
      setExpenseModalOpen(false);
      setExpTitle('');
      await invalidateBudgetQueries();
      toast({
        variant: liveBudgetCheck === 'over_budget' ? 'info' : 'success',
        title: 'Expense Request Submitted',
        description:
          liveBudgetCheck === 'over_budget'
            ? 'Over-budget request flagged for explicit Principal-level approval.'
            : 'Budget availability checked and routed to approval queue.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Expense Submission Failed',
        description: err instanceof Error ? err.message : 'Unable to submit expense request.',
      });
    },
  });

  const decideExpenseMutation = useMutation({
    mutationFn: (args: { req: ExpenseRequestItem; action: 'approve' | 'reject'; note: string }) =>
      operationsApi.decideExpenseRequest(args.req, args.action, args.note, actor, schoolId),
    onSuccess: async (_res, vars) => {
      setRejectExpTarget(null);
      await invalidateBudgetQueries();
      toast({
        variant: vars.action === 'approve' ? 'success' : 'info',
        title: vars.action === 'approve' ? 'Expense Approved (Commitment Locked)' : 'Expense Rejected',
        description:
          vars.action === 'approve'
            ? 'Open budget commitment created without double-counting actual spend.'
            : 'Rejected with zero budget impact and logged to audit trail.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Decision Failed',
        description: err instanceof Error ? err.message : 'Could not update expense request.',
      });
    },
  });

  const markExpensePaidMutation = useMutation({
    mutationFn: (args: { req: ExpenseRequestItem; ref: string }) =>
      operationsApi.markExpenseRequestPaid(args.req, args.ref, actor, schoolId),
    onSuccess: async () => {
      setPayExpTarget(null);
      setPayExpRef('');
      await invalidateBudgetQueries();
      toast({
        variant: 'success',
        title: 'Expense Marked Paid (Commitment Converted)',
        description: 'Open commitment converted to actual spend with zero double-counting.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Payment Conversion Failed',
        description: err instanceof Error ? err.message : 'Unable to record expense payment.',
      });
    },
  });

  if (isLoading) return <PageSkeleton />;
  if (isError || !data) {
    return (
      <ErrorState
        title="Unable to load Budget Control"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  }

  const totalApproved = sumMoney(data.budgets.map((b) => b.approvedAmount));
  const totalActual = sumMoney(data.budgets.map((b) => b.actualSpend));
  const totalCommitted = sumMoney(data.budgets.map((b) => b.openCommitments));
  const totalAvailable = sumMoney(data.budgets.map((b) => b.availableAmount));
  const overallUtilPct =
    totalApproved > 0
      ? Math.round(((totalActual + totalCommitted) / totalApproved) * 100)
      : 0;

  const exceptionBudgets = data.budgets.filter((b) => {
    const used = addMoney(b.actualSpend, b.openCommitments);
    const pct = b.approvedAmount > 0 ? (used / b.approvedAmount) * 100 : 0;
    return b.availableAmount < 0 || pct >= (b.warningThresholdPct ?? 80);
  });

  const openExpenseRequests = expenseRequests.filter((r) => r.status === 'submitted');
  const overBudgetExpenseCount = expenseRequests.filter(
    (r) => r.budgetCheckStatus === 'over_budget' && r.status === 'submitted'
  ).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Budget Control &amp; Expense Governance
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            AY 2026-27 · INR (₹) · Available = Approved − Actual Spend − Open Commitments
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setEditingBudget(null);
              setBudgetDeptId(departments[0]?.id ?? '');
              setBudgetCategory('Equipment & Consumables');
              setBudgetApprovedStr('250000');
              setBudgetThresholdStr('80');
              setBudgetModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Add Budget
          </Button>
          <Button
            variant="gold"
            size="sm"
            disabled={data.budgets.length === 0}
            onClick={() => {
              setExpBudgetId(data.budgets[0]?.id ?? '');
              setExpVendorId('none');
              setExpenseModalOpen(true);
            }}
          >
            <Receipt className="h-4 w-4" />
            Submit Expense Request
          </Button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Approved Budget</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0B1F3A]">
              {formatINR(totalApproved)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Actual Spend</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0F766E]">
              {formatINR(totalActual)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Open Commitments</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-amber-700">
              {formatINR(totalCommitted)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Available Headroom</p>
            <p
              className={cn(
                'font-kpi mt-1 text-xl font-semibold tabular-nums',
                totalAvailable < 0 ? 'text-rose-700' : 'text-[#9A7838]'
              )}
            >
              {formatINR(totalAvailable)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Utilisation &amp; Exceptions</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0B1F3A]">
              {overallUtilPct}% · {exceptionBudgets.length + overBudgetExpenseCount} alerts
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Exception Panel */}
      {(exceptionBudgets.length > 0 || overBudgetExpenseCount > 0) && (
        <Card className="border-amber-200 bg-amber-50/60">
          <CardContent className="flex flex-col gap-2 p-4 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <p className="font-semibold text-amber-950">
                  Budget Exceptions ({exceptionBudgets.length} department budget(s) near/over threshold, {overBudgetExpenseCount} over-budget request(s))
                </p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {exceptionBudgets.map((eb) => (
                    <button
                      key={eb.id}
                      type="button"
                      onClick={() => setDetailBudget(eb)}
                      className="rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                    >
                      {eb.departmentCode} ({eb.costCategory}) · Avail {formatINR(eb.availableAmount)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Navigation Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'overview' | 'expenses' | 'commitments')}>
        <TabsList>
          <TabsTrigger value="overview">
            Department Budgets ({data.budgets.length})
          </TabsTrigger>
          <TabsTrigger value="expenses">
            Expense Approval &amp; Register ({openExpenseRequests.length} pending / {expenseRequests.length} total)
          </TabsTrigger>
          <TabsTrigger value="commitments">
            Commitments Ledger ({data.commitments.length})
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {activeTab === 'overview' && (
        <Card>
          <CardHeader>
            <CardTitle>Department Budget Utilization</CardTitle>
            <CardDescription>
              Actual Spend (Teal) vs Open Commitments (Amber) vs Available (Slate) · Click Inspect for variance breakdown
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {data.budgets.length === 0 ? (
              <EmptyState
                title="No budgets configured"
                description="Click Add Budget above to configure department cost-category allocations."
              />
            ) : (
              data.budgets.map((b) => {
                const appP = Math.max(1, toPaise(b.approvedAmount));
                const actPct = Math.min(100, Math.round((toPaise(b.actualSpend) / appP) * 100));
                const cmtPct = Math.min(
                  100 - actPct,
                  Math.round((toPaise(b.openCommitments) / appP) * 100)
                );
                const threshold = b.warningThresholdPct ?? 80;
                const utilPct = Math.round(
                  ((toPaise(b.actualSpend) + toPaise(b.openCommitments)) / appP) * 100
                );
                const isOver = b.availableAmount < 0;
                const isNear = !isOver && utilPct >= threshold;

                return (
                  <div key={b.id} className="space-y-2 rounded-xl border border-slate-100 p-4">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-[#0B1F3A]">
                            {b.departmentName}{' '}
                            <span className="font-mono text-xs text-slate-400">
                              ({b.departmentCode})
                            </span>
                          </p>
                          {isOver ? (
                            <Badge variant="rose">Over Budget</Badge>
                          ) : isNear ? (
                            <Badge variant="amber">Near Limit ({utilPct}% &ge; {threshold}%)</Badge>
                          ) : (
                            <Badge variant="teal">Within Budget ({utilPct}%)</Badge>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {b.costCategory} · FY {b.academicYear} · Alert threshold {threshold}%
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="text-right text-xs tabular-nums">
                          <span className="text-slate-500">Approved: </span>
                          <strong className="text-[#0B1F3A]">{formatINR(b.approvedAmount)}</strong>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setDetailBudget(b)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Inspect
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingBudget(b);
                            setBudgetDeptId(b.departmentId ?? '');
                            setBudgetCategory(b.costCategory);
                            setBudgetApprovedStr(String(b.approvedAmount));
                            setBudgetThresholdStr(String(threshold));
                            setBudgetModalOpen(true);
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </Button>
                      </div>
                    </div>

                    <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        style={{ width: `${actPct}%` }}
                        className="bg-[#14B8A6]"
                        title={`Actual Spend: ${formatINR(b.actualSpend)}`}
                      />
                      <div
                        style={{ width: `${cmtPct}%` }}
                        className="bg-amber-400"
                        title={`Open Commitments: ${formatINR(b.openCommitments)}`}
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                      <span className="text-[#0F766E]">
                        Actual: <strong>{formatINR(b.actualSpend)}</strong>
                      </span>
                      <span className="text-amber-700">
                        Committed: <strong>{formatINR(b.openCommitments)}</strong>
                      </span>
                      <span
                        className={cn(
                          'text-right',
                          b.availableAmount < 0 ? 'text-rose-700' : 'text-[#0B1F3A]'
                        )}
                      >
                        Available: <strong>{formatINR(b.availableAmount)}</strong>
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'expenses' && (
        <Card>
          <CardHeader>
            <CardTitle>Expense Approval Queue &amp; Register</CardTitle>
            <CardDescription>
              Approving locks an open commitment; marking paid converts the commitment to actual spend without double-counting
            </CardDescription>
          </CardHeader>
          <CardContent>
            {expenseRequests.length === 0 ? (
              <EmptyState
                title="No expense requests submitted"
                description="Click Submit Expense Request to run a live budget check and route an expense for approval."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 pr-4">Expense &amp; Department</th>
                      <th className="py-2.5 pr-4">Required Date</th>
                      <th className="py-2.5 pr-4 text-right">Amount</th>
                      <th className="py-2.5 pr-4">Budget Check</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expenseRequests.map((req) => {
                      const isOverBudget = req.budgetCheckStatus === 'over_budget';
                      const canApproveOverBudget = !isOverBudget || role === 'PRINCIPAL';
                      return (
                        <tr key={req.id} className="hover:bg-[#F5F7FA]/60">
                          <td className="py-3 pr-4">
                            <p className="font-medium text-[#0B1F3A]">{req.title}</p>
                            <p className="text-[11px] text-slate-500">
                              {req.departmentCode} · {req.costCategory}
                              {req.vendorName ? ` · ${req.vendorName}` : ''}
                            </p>
                          </td>
                          <td className="py-3 pr-4 tabular-nums text-slate-600">
                            {formatDate(req.requiredDate)}
                          </td>
                          <td className="py-3 pr-4 text-right font-kpi font-semibold tabular-nums text-[#0B1F3A]">
                            {formatINR(req.amount)}
                          </td>
                          <td className="py-3 pr-4">
                            <Badge
                              variant={
                                req.budgetCheckStatus === 'over_budget'
                                  ? 'rose'
                                  : req.budgetCheckStatus === 'near_threshold'
                                    ? 'amber'
                                    : 'teal'
                              }
                            >
                              {req.budgetCheckStatus === 'over_budget'
                                ? 'Over Budget (Principal)'
                                : req.budgetCheckStatus === 'near_threshold'
                                  ? 'Near Threshold'
                                  : 'Within Budget'}
                            </Badge>
                          </td>
                          <td className="py-3 pr-4">
                            <Badge
                              variant={
                                req.status === 'paid' || req.status === 'approved'
                                  ? 'teal'
                                  : req.status === 'rejected'
                                    ? 'rose'
                                    : 'amber'
                              }
                            >
                              {req.status}
                            </Badge>
                          </td>
                          <td className="py-3 text-right">
                            {req.status === 'submitted' ? (
                              <div className="inline-flex items-center gap-1.5">
                                <Button
                                  size="sm"
                                  variant="default"
                                  disabled={decideExpenseMutation.isPending || !canApproveOverBudget}
                                  title={
                                    !canApproveOverBudget
                                      ? 'Over-budget expense requests require Principal role approval'
                                      : 'Approve and lock commitment'
                                  }
                                  onClick={() =>
                                    decideExpenseMutation.mutate({
                                      req,
                                      action: 'approve',
                                      note: 'Approved in Budget Control',
                                    })
                                  }
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  Approve
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="border-rose-200 text-rose-700 hover:bg-rose-50"
                                  disabled={decideExpenseMutation.isPending}
                                  onClick={() => {
                                    setRejectExpNote('Exceeds department allocation');
                                    setRejectExpTarget(req);
                                  }}
                                >
                                  <X className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            ) : req.status === 'approved' ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={markExpensePaidMutation.isPending}
                                onClick={() => {
                                  setPayExpRef(`EXP-DEMO-${Date.now().toString().slice(-5)}`);
                                  setPayExpTarget(req);
                                }}
                              >
                                <Banknote className="h-3.5 w-3.5" />
                                Mark Paid (Demo)
                              </Button>
                            ) : (
                              <span className="text-[11px] text-slate-400">Closed</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'commitments' && (
        <Card>
          <CardHeader>
            <CardTitle>Budget Commitments Ledger</CardTitle>
            <CardDescription>
              Tracks open PO &amp; Expense commitments and automatic conversion to actual spend without double-counting
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.commitments.length === 0 ? (
              <EmptyState
                title="No budget commitments"
                description="Approving a Purchase Order or Expense Request locks an open budget commitment."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 pr-4">Reference / Source</th>
                      <th className="py-2.5 pr-4">Department</th>
                      <th className="py-2.5 pr-4">Cost Category</th>
                      <th className="py-2.5 pr-4 text-right">Amount</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.commitments.map((c) => (
                      <tr key={c.id} className="hover:bg-[#F5F7FA]/60">
                        <td className="py-3 pr-4">
                          <span className="font-mono font-semibold text-[#0B1F3A]">
                            {c.poNumber || c.referenceNumber}
                          </span>
                          <span className="ml-1.5 text-[11px] text-slate-500">
                            ({c.referenceType})
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-slate-700">{c.departmentCode}</td>
                        <td className="py-3 pr-4 text-slate-600">{c.costCategory}</td>
                        <td className="py-3 pr-4 text-right font-semibold tabular-nums text-[#0B1F3A]">
                          {formatINR(c.amount)}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              c.status === 'converted_to_actual'
                                ? 'teal'
                                : c.status === 'open'
                                  ? 'amber'
                                  : 'default'
                            }
                          >
                            {c.status}
                          </Badge>
                        </td>
                        <td className="py-3 tabular-nums text-slate-500">
                          {formatDateTime(c.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Add / Edit Budget Modal */}
      <Dialog open={budgetModalOpen} onOpenChange={setBudgetModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingBudget ? `Edit Budget — ${editingBudget.departmentCode}` : 'Create Department Budget'}
            </DialogTitle>
            <DialogDescription>
              Configure annual budget ceiling and exception warning threshold percentage (%).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            {!editingBudget && (
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Department</label>
                <Select value={budgetDeptId} onValueChange={setBudgetDeptId}>
                  <SelectTrigger className="text-xs">
                    <SelectValue placeholder="Select department..." />
                  </SelectTrigger>
                  <SelectContent>
                    {departments.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Cost Category</label>
              <Input
                value={budgetCategory}
                onChange={(e) => setBudgetCategory(e.target.value)}
                className="text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Approved Amount (₹)</label>
                <Input
                  type="number"
                  min="0"
                  step="100"
                  value={budgetApprovedStr}
                  onChange={(e) => setBudgetApprovedStr(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Warning Threshold (%)</label>
                <Input
                  type="number"
                  min="10"
                  max="100"
                  value={budgetThresholdStr}
                  onChange={(e) => setBudgetThresholdStr(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setBudgetModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={upsertBudgetMutation.isPending || !budgetCategory.trim()}
                onClick={() => upsertBudgetMutation.mutate()}
              >
                {upsertBudgetMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {editingBudget ? 'Update Budget' : 'Save Budget'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Budget Detail Modal */}
      <Dialog open={Boolean(detailBudget)} onOpenChange={(o) => !o && setDetailBudget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {detailBudget?.departmentName} — {detailBudget?.costCategory}
            </DialogTitle>
            <DialogDescription>
              FY {detailBudget?.academicYear} · Currency: INR (₹) · Formula: Available = Approved − Actual − Open Commitments
            </DialogDescription>
          </DialogHeader>
          {detailBudget && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
                <div>
                  <span className="text-slate-500">Approved Ceiling:</span>
                  <p className="font-kpi font-semibold text-[#0B1F3A]">
                    {formatINR(detailBudget.approvedAmount)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Actual Spend:</span>
                  <p className="font-kpi font-semibold text-[#0F766E]">
                    {formatINR(detailBudget.actualSpend)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Open Commitments:</span>
                  <p className="font-kpi font-semibold text-amber-700">
                    {formatINR(detailBudget.openCommitments)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Available Headroom:</span>
                  <p
                    className={cn(
                      'font-kpi font-semibold',
                      detailBudget.availableAmount < 0 ? 'text-rose-700' : 'text-[#0B1F3A]'
                    )}
                  >
                    {formatINR(detailBudget.availableAmount)}
                  </p>
                </div>
              </div>

              <div>
                <p className="mb-1.5 font-semibold text-[#0B1F3A]">
                  Linked Commitments &amp; Expense Activity
                </p>
                <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                  {data.commitments
                    .filter((c) => c.budgetId === detailBudget.id)
                    .map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center justify-between rounded-lg border border-slate-100 px-2.5 py-1.5"
                      >
                        <span className="font-mono text-[#0B1F3A]">
                          {c.poNumber || c.referenceNumber} ({c.referenceType})
                        </span>
                        <div className="flex items-center gap-2">
                          <Badge variant={c.status === 'converted_to_actual' ? 'teal' : 'amber'}>
                            {c.status}
                          </Badge>
                          <span className="font-semibold tabular-nums">{formatINR(c.amount)}</span>
                        </div>
                      </div>
                    ))}
                  {data.commitments.filter((c) => c.budgetId === detailBudget.id).length === 0 && (
                    <p className="text-slate-500">No commitments logged under this budget yet.</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Submit Expense Request Modal */}
      <Dialog open={expenseModalOpen} onOpenChange={setExpenseModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Submit Expense Request</DialogTitle>
            <DialogDescription>
              Evaluates real-time department budget availability before routing for approval.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Department Budget</label>
              <Select value={expBudgetId} onValueChange={setExpBudgetId}>
                <SelectTrigger className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {data.budgets.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.departmentCode} · {b.costCategory} (Avail {formatINR(b.availableAmount)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Expense Description</label>
              <Input
                value={expTitle}
                onChange={(e) => setExpTitle(e.target.value)}
                placeholder="e.g. Science lab safety goggles & kits"
                className="text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Amount (₹)</label>
                <Input
                  type="number"
                  min="1"
                  step="0.01"
                  value={expAmountStr}
                  onChange={(e) => setExpAmountStr(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Required Date</label>
                <Input
                  type="date"
                  value={expRequiredDate}
                  onChange={(e) => setExpRequiredDate(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Vendor (Optional)</label>
              <Select value={expVendorId} onValueChange={setExpVendorId}>
                <SelectTrigger className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No specific vendor</SelectItem>
                  {vendors.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name} ({v.vendorCode})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {selectedExpBudget && (
              <div
                className={cn(
                  'rounded-xl border p-3',
                  liveBudgetCheck === 'over_budget'
                    ? 'border-rose-200 bg-rose-50 text-rose-900'
                    : liveBudgetCheck === 'near_threshold'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-teal-200 bg-teal-50 text-teal-900'
                )}
              >
                <p className="flex items-center gap-1.5 font-semibold">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Live Check: {liveBudgetCheck.replace(/_/g, ' ').toUpperCase()}
                </p>
                <p className="mt-1 text-[11px]">
                  Current available: {formatINR(selectedExpBudget.availableAmount)} · Requested: {formatINR(expAmountNum)}
                </p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setExpenseModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={createExpenseMutation.isPending || !expTitle.trim() || expAmountNum <= 0}
                onClick={() => createExpenseMutation.mutate()}
              >
                {createExpenseMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Submit Expense Request
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reject Expense Modal */}
      <Dialog open={Boolean(rejectExpTarget)} onOpenChange={(o) => !o && setRejectExpTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Expense Request</DialogTitle>
            <DialogDescription>
              Rejected requests create zero commitments and are logged to the audit trail.
            </DialogDescription>
          </DialogHeader>
          {rejectExpTarget && (
            <div className="space-y-3 text-xs">
              <Input
                value={rejectExpNote}
                onChange={(e) => setRejectExpNote(e.target.value)}
                placeholder="Reason for rejecting expense..."
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setRejectExpTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  className="bg-rose-700 hover:bg-rose-800"
                  disabled={decideExpenseMutation.isPending || !rejectExpNote.trim()}
                  onClick={() =>
                    decideExpenseMutation.mutate({
                      req: rejectExpTarget,
                      action: 'reject',
                      note: rejectExpNote,
                    })
                  }
                >
                  Confirm Reject
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Mark Expense Paid Modal */}
      <Dialog open={Boolean(payExpTarget)} onOpenChange={(o) => !o && setPayExpTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Mark Expense as Paid (Demo)</DialogTitle>
            <DialogDescription>
              Converts open commitment to actual spend without double-counting.
            </DialogDescription>
          </DialogHeader>
          {payExpTarget && (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
                <p>
                  <strong>Expense:</strong> {payExpTarget.title}
                </p>
                <p className="mt-1">
                  <strong>Amount:</strong> {formatINR(payExpTarget.amount)}
                </p>
              </div>
              <Input
                value={payExpRef}
                onChange={(e) => setPayExpRef(e.target.value)}
                placeholder="Simulated payment reference..."
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setPayExpTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={markExpensePaidMutation.isPending || !payExpRef.trim()}
                  onClick={() =>
                    markExpensePaidMutation.mutate({ req: payExpTarget, ref: payExpRef })
                  }
                >
                  Confirm Paid (Demo)
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
