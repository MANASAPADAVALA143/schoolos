import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Loader2,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import type { MatchStatus, MatchStatusDb, ReconciliationItem, StudentSummary } from '@/api/types';
import { useWorkflowPolling } from '@/hooks/useWorkflowPolling';
import { formatDate, formatINR } from '@/lib/formatters';
import {
  formatRoleLabel,
  hasPermission,
  HIGH_VALUE_OVERRIDE_THRESHOLD,
} from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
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

function matchBadgeVariant(status: MatchStatusDb): 'teal' | 'amber' | 'rose' | 'default' {
  switch (status) {
    case 'MATCHED':
      return 'teal';
    case 'POSSIBLE_MATCH':
      return 'amber';
    case 'DUPLICATE':
      return 'rose';
    case 'UNMATCHED':
    default:
      return 'default';
  }
}

export function ReconciliationPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();

  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'all' | MatchStatus>(
    initialTabParam && ['all', 'exact', 'possible', 'unmatched', 'duplicate'].includes(initialTabParam)
      ? (initialTabParam as 'all' | MatchStatus)
      : 'possible'
  );

  // Per-row selected student ID & search filter
  const [selectedStudentsByRow, setSelectedStudentsByRow] = useState<Record<string, string>>({});
  const [studentSearch, setStudentSearch] = useState('');
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [postingRowId, setPostingRowId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ReconciliationItem | null>(null);
  const [rejectNote, setRejectNote] = useState('Mismatch / rejected by finance reviewer');
  const [approveConfirm, setApproveConfirm] = useState<{
    row: ReconciliationItem;
    studentId: string;
  } | null>(null);
  const lastPostedReconRef = useRef<string | null>(null);

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t && ['all', 'exact', 'possible', 'unmatched', 'duplicate'].includes(t)) {
      setActiveTab(t as 'all' | MatchStatus);
    }
  }, [searchParams]);

  const canApproveDual = hasPermission(role, 'payments.adjust');
  const canRequestDual = role === 'FINANCE_MANAGER';
  const [dualRequestRow, setDualRequestRow] = useState<ReconciliationItem | null>(null);
  const [dualRequestReason, setDualRequestReason] = useState('');

  const { data: approvalRequests } = useQuery({
    queryKey: ['financial-approval-requests', schoolId, role],
    queryFn: () =>
      api.getFinancialApprovalRequests(
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
  });

  const requestDualMutation = useMutation({
    mutationFn: (args: { row: ReconciliationItem; studentId?: string; reason: string }) =>
      api.requestFinancialApproval(
        {
          requestType: args.row.amount >= HIGH_VALUE_OVERRIDE_THRESHOLD ? 'HIGH_VALUE_PAYMENT' : 'FEE_ADJUSTMENT',
          studentId: args.studentId || args.row.suggestedStudentId || null,
          transactionId: args.row.bankTransactionId,
          amount: args.row.amount,
          reason: args.reason,
          metadata: { bank_reference: args.row.bankReference, reconciliation_id: args.row.id },
        },
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      setDualRequestRow(null);
      setDualRequestReason('');
      void queryClient.invalidateQueries({ queryKey: ['financial-approval-requests', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Dual Approval Requested',
        description: 'Submitted to Principal queue for management authorization.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Request Failed',
        description: err instanceof Error ? err.message : 'Unable to submit approval request.',
      });
    },
  });

  const decideDualMutation = useMutation({
    mutationFn: (args: { id: string; decision: 'APPROVED' | 'REJECTED'; note: string }) =>
      api.decideFinancialApproval(
        args.id,
        args.decision,
        args.note,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['financial-approval-requests', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'info',
        title: `Dual Approval ${vars.decision}`,
        description: 'Decision recorded with immutable maker-checker audit trail.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Decision Failed',
        description: err instanceof Error ? err.message : 'Unable to record decision.',
      });
    },
  });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['reconciliation', schoolId, activeTab],
    queryFn: () =>
      api.getReconciliationTransactions(activeTab === 'all' ? undefined : activeTab, schoolId),
  });

  const { data: studentsData } = useQuery({
    queryKey: ['students-lookup', schoolId, studentSearch],
    queryFn: () =>
      api.getStudents({
        schoolId,
        search: studentSearch,
        page: 1,
        pageSize: 1000,
        sortBy: 'name',
        sortDir: 'asc',
      }),
  });

  const wf05Polling = useWorkflowPolling(activeRunId, {
    onSuccess: (run) => {
      const postedReconId = lastPostedReconRef.current;
      lastPostedReconRef.current = null;
      const paymentId =
        typeof run.resultPayload?.payment_id === 'string'
          ? run.resultPayload.payment_id
          : null;
      if (postedReconId) {
        void api
          .syncReconciliationAfterPayment(postedReconId, user.email, paymentId, schoolId)
          .then(() => {
            void queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
          });
      }
      setActiveRunId(null);
      setPostingRowId(null);
      void queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['exceptions-badge'] });
      toast({
        variant: 'success',
        title: 'Payment Posted & Reconciled (WF05)',
        description: 'Reconciliation ledger and student balances updated.',
      });
    },
    onError: () => {
      setPostingRowId(null);
    },
  });

  const approvePostMutation = useMutation({
    mutationFn: (args: { row: ReconciliationItem; studentId: string }) =>
      api.approveAndPostReconciliationPayment(
        {
          student_id: args.studentId,
          transaction_reference: args.row.bankReference,
          amount: args.row.amount,
          payment_date: args.row.transactionDate,
          approved_by: user.email,
          reconciliation_id: args.row.id,
        },
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res, vars) => {
      if (res.status === 'success') {
        setPostingRowId(null);
        void queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
        toast({
          variant: 'success',
          title: 'Payment Reconciled & Posted',
          description: `Posted ${formatINR(vars.row.amount)} via WF05.`,
        });
        return;
      }
      setActiveRunId(res.runId);
      toast({
        variant: 'info',
        title: 'WF05 Payment Update Queued',
        description: `Allocating ${formatINR(vars.row.amount)} and updating reconciliation...`,
      });
    },
    onError: (err) => {
      setPostingRowId(null);
      toast({
        variant: 'error',
        title: 'Failed to trigger WF05 Payment Update',
        description: err instanceof Error ? err.message : 'Unable to post payment.',
      });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (args: { row: ReconciliationItem; note: string }) =>
      api.rejectReconciliation(
        args.row.id,
        args.note,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (_res, vars) => {
      setRejectTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['exceptions-badge'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'info',
        title: 'Reconciliation Exception Rejected',
        description: `Marked ${vars.row.bankReference} as rejected and recorded in Audit Trail.`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Failed to reject reconciliation',
        description: err instanceof Error ? err.message : 'Unable to reject item.',
      });
    },
  });

  const counts = data?.counts ?? { exact: 0, possible: 0, unmatched: 0, duplicate: 0 };
  const items = data?.items ?? [];
  const allStudents: StudentSummary[] = studentsData?.items ?? [];

  const getSelectedStudentId = (item: ReconciliationItem): string => {
    return selectedStudentsByRow[item.id] ?? item.suggestedStudentId ?? '';
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
          Reconciliation Centre
        </h1>
        <p className="mt-0.5 text-xs text-slate-500">
          Deterministic bank-to-ledger matching with human-in-the-loop approval via WF05
        </p>
      </div>

      {/* Mandatory Control Banner */}
      <div className="flex flex-col gap-2 rounded-[14px] border border-[#C9A96E] bg-[#F6EFE2]/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5 text-xs font-medium text-[#0B1F3A]">
          <ShieldAlert className="h-4 w-4 shrink-0 text-[#9A7838]" />
          <span>
            {role === 'PRINCIPAL'
              ? `Principal Escalation Mode: Transactions < ₹${HIGH_VALUE_OVERRIDE_THRESHOLD.toLocaleString('en-IN')} are read-only. High-value overrides ≥ ₹${HIGH_VALUE_OVERRIDE_THRESHOLD.toLocaleString('en-IN')} and dual-approval waivers require your authorization.`
              : role === 'SCHOOL_ADMIN' || role === 'SYSTEM_ADMIN'
                ? 'View-Only Mode: Bank reconciliation, payment posting, and dual approvals are restricted.'
                : 'POSSIBLE_MATCH and UNMATCHED credits never post automatically. Select a student and approve to trigger WF05_PAYMENT_UPDATE (submit ≥ ₹25,000 adjustments for Principal dual approval).'}
          </span>
        </div>
        {(role === 'SCHOOL_ADMIN' || role === 'SYSTEM_ADMIN') && (
          <Badge variant="amber">Restricted</Badge>
        )}
        {role === 'PRINCIPAL' && (
          <Badge variant="gold">
            {formatRoleLabel(role)} · Overrides ≥ ₹25,000 Only
          </Badge>
        )}
      </div>

      {/* Dual-Approval Governance Queue */}
      {(approvalRequests?.length ?? 0) > 0 && (
        <Card className="border-[#C9A96E]/50">
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#0B1F3A]">
                  Dual-Approval Governance Queue (Maker: Finance Manager · Checker: Principal)
                </p>
                <p className="text-[11px] text-slate-500">
                  High-value exceptions (≥ ₹25,000), fee waivers, refunds, and ledger adjustments
                </p>
              </div>
              <Badge variant="gold">
                {(approvalRequests ?? []).filter((r) => r.status === 'PENDING').length} Pending
              </Badge>
            </div>
            <div className="space-y-2">
              {(approvalRequests ?? []).slice(0, 5).map((req) => (
                <div
                  key={req.id}
                  className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={req.status === 'APPROVED' ? 'teal' : req.status === 'REJECTED' ? 'rose' : 'amber'}>
                        {req.status}
                      </Badge>
                      <span className="font-semibold text-[#0B1F3A]">{req.request_type}</span>
                      <span className="font-mono font-semibold text-[#0B1F3A]">
                        {formatINR(Number(req.amount ?? 0))}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-600">{req.reason}</p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      Requested by {req.requested_by_role} · {formatDate(req.created_at)}
                    </p>
                  </div>
                  {req.status === 'PENDING' && canApproveDual && (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-rose-200 text-rose-700 hover:bg-rose-50"
                        disabled={decideDualMutation.isPending}
                        onClick={() =>
                          decideDualMutation.mutate({
                            id: req.id,
                            decision: 'REJECTED',
                            note: 'Rejected by Principal during dual-approval review',
                          })
                        }
                      >
                        Reject
                      </Button>
                      <Button
                        size="sm"
                        variant="gold"
                        disabled={decideDualMutation.isPending}
                        onClick={() =>
                          decideDualMutation.mutate({
                            id: req.id,
                            decision: 'APPROVED',
                            note: 'Approved by Principal (Dual-Approval Maker-Checker)',
                          })
                        }
                      >
                        Approve Exception
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {(wf05Polling.isRunning || wf05Polling.isTimedOut || wf05Polling.isFailed) &&
        (wf05Polling.error || wf05Polling.statusMessage) && (
        <div
          className={`flex items-center justify-between gap-3 rounded-[14px] border px-4 py-2.5 text-xs ${
            wf05Polling.isTimedOut || wf05Polling.isFailed
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-[#C9A96E] bg-[#F6EFE2]/60 text-[#0B1F3A]'
          }`}
        >
          <span className="flex items-center gap-2">
            {wf05Polling.isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#9A7838]" />}
            {wf05Polling.error || wf05Polling.statusMessage}
          </span>
          {(wf05Polling.isTimedOut || wf05Polling.isFailed) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                wf05Polling.reset();
                setActiveRunId(null);
              }}
            >
              Dismiss
            </Button>
          )}
        </div>
      )}

      {/* Tabs + Student Filter */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          value={activeTab}
          onValueChange={(v) => {
            const next = v as 'all' | MatchStatus;
            setActiveTab(next);
            setSearchParams({ tab: next });
          }}
        >
          <TabsList className="flex-wrap">
            <TabsTrigger value="all">
              ALL <Badge variant="slate">{counts.exact + counts.possible + counts.unmatched + counts.duplicate}</Badge>
            </TabsTrigger>
            <TabsTrigger value="possible">
              POSSIBLE_MATCH <Badge variant="amber">{counts.possible}</Badge>
            </TabsTrigger>
            <TabsTrigger value="unmatched">
              UNMATCHED <Badge variant="default">{counts.unmatched}</Badge>
            </TabsTrigger>
            <TabsTrigger value="duplicate">
              DUPLICATE <Badge variant="rose">{counts.duplicate}</Badge>
            </TabsTrigger>
            <TabsTrigger value="exact">
              MATCHED <Badge variant="teal">{counts.exact}</Badge>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {(activeTab === 'all' || activeTab === 'possible' || activeTab === 'unmatched') && (
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              placeholder="Filter student dropdown..."
              className="pl-8 text-xs"
            />
          </div>
        )}
      </div>

      {/* Content */}
      {isLoading ? (
        <Card>
          <TableSkeleton rows={6} />
        </Card>
      ) : isError ? (
        <ErrorState
          title="Unable to load reconciliation queue"
          message={error instanceof Error ? error.message : undefined}
          onRetry={() => refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={`No ${activeTab} transactions`}
          description="All items in this queue have been reviewed or none matched the filter."
        />
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const dbStatus: MatchStatusDb =
              item.matchStatusDb ??
              (item.matchStatus === 'exact'
                ? 'MATCHED'
                : item.matchStatus === 'possible'
                  ? 'POSSIBLE_MATCH'
                  : item.matchStatus === 'duplicate'
                    ? 'DUPLICATE'
                    : 'UNMATCHED');

            const isRejected = item.decision === 'rejected';
            const isActionable =
              (dbStatus === 'POSSIBLE_MATCH' || dbStatus === 'UNMATCHED') && !isRejected;
            const selectedStudentId = getSelectedStudentId(item);
            const isRowBusy =
              postingRowId === item.id &&
              (approvePostMutation.isPending || wf05Polling.isRunning);

            return (
              <Card key={item.id} className="overflow-hidden">
                <CardContent className="p-4 sm:p-5">
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-center">
                    {/* Bank Transaction Side */}
                    <div className="space-y-1 lg:col-span-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#0B1F3A]">
                          {item.bankReference}
                        </span>
                        <Badge variant={matchBadgeVariant(dbStatus)}>{dbStatus}</Badge>
                        <span className="text-[11px] text-slate-400">
                          {formatDate(item.transactionDate)}
                        </span>
                      </div>
                      <p className="font-kpi text-xl font-semibold tabular-nums text-[#0F766E]">
                        {formatINR(item.amount)}
                      </p>
                      <p className="text-xs text-slate-600">{item.description}</p>
                    </div>

                    {/* AI Notes & Candidate Side */}
                    <div className="space-y-2 rounded-xl border border-slate-200 bg-[#F5F7FA]/70 p-3 lg:col-span-5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          {item.suggestedStudentName ? 'Matched / Candidate Student' : 'AI & Rule Notes'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Badge
                            variant={
                              item.confidence >= 90
                                ? 'teal'
                                : item.confidence >= 70
                                  ? 'amber'
                                  : 'rose'
                            }
                          >
                            Conf: {item.confidence}%
                          </Badge>
                          <Badge variant={matchBadgeVariant(dbStatus)}>{dbStatus}</Badge>
                        </div>
                      </div>

                      {item.suggestedStudentName && (
                        <p className="text-xs font-semibold text-[#0B1F3A]">
                          {item.suggestedStudentName} ({item.suggestedAdmissionNo})
                          {item.suggestedInvoiceNumber ? ` · ${item.suggestedInvoiceNumber}` : ''}
                        </p>
                      )}

                      <p className="flex items-start gap-1.5 text-[11px] text-[#7A5B22]">
                        <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-[#C9A96E]" />
                        <span>{item.aiNotes || item.aiSuggestion}</span>
                      </p>

                      {isActionable && (
                        <div className="pt-1">
                          <label className="mb-1 block text-[11px] font-medium text-[#0B1F3A]">
                            Assign Student Ledger
                          </label>
                          <Select
                            value={selectedStudentId}
                            onValueChange={(val) =>
                              setSelectedStudentsByRow((prev) => ({ ...prev, [item.id]: val }))
                            }
                            disabled={
                              !hasPermission(role, 'payments.post', {
                                amount: item.amount,
                              }) || isRowBusy
                            }
                          >
                            <SelectTrigger className="bg-white text-xs">
                              <SelectValue placeholder="Select student to credit..." />
                            </SelectTrigger>
                            <SelectContent>
                              {allStudents.length === 0 ? (
                                <div className="px-3 py-2 text-xs text-slate-500">
                                  No students found in fee register — import students via WF01 first.
                                </div>
                              ) : (
                                allStudents.map((st) => (
                                  <SelectItem key={st.id} value={st.id}>
                                    {st.name} ({st.admissionNumber}) · Due {formatINR(st.outstandingBalance)}
                                  </SelectItem>
                                ))
                              )}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex flex-wrap items-center justify-end gap-2 lg:col-span-3">
                      {dbStatus === 'MATCHED' ? (
                        <div className="text-right">
                          <Badge variant="teal">MATCHED</Badge>
                          <p className="mt-1 text-[11px] text-slate-400">
                            {item.reviewedBy ? `Reviewed by ${item.reviewedBy}` : 'Auto-matched'}
                          </p>
                        </div>
                      ) : dbStatus === 'DUPLICATE' ? (
                        <div className="text-right">
                          <Badge variant="rose">DUPLICATE</Badge>
                          <p className="mt-1 text-[11px] text-rose-600">
                            Blocked from double-posting
                          </p>
                        </div>
                      ) : isRejected ? (
                        <div className="text-right">
                          <Badge variant="rose">REJECTED</Badge>
                          <p className="mt-1 text-[11px] text-slate-500">
                            {item.reviewedBy ? `Rejected by ${item.reviewedBy}` : 'Rejected by reviewer'}
                          </p>
                          {item.reviewNote && (
                            <p className="mt-0.5 max-w-[220px] truncate text-[11px] text-rose-700" title={item.reviewNote}>
                              {item.reviewNote}
                            </p>
                          )}
                        </div>
                      ) : role === 'SCHOOL_ADMIN' || role === 'SYSTEM_ADMIN' ? (
                        <div className="text-right">
                          <Badge variant="slate">Restricted</Badge>
                        </div>
                      ) : !hasPermission(role, 'payments.post', {
                          amount: item.amount,
                        }) ? (
                        <div className="text-right">
                          <Badge variant="amber">Read-Only (&lt; ₹25,000)</Badge>
                          <p className="mt-1 text-[11px] text-slate-500">
                            Finance Manager required for standard amounts
                          </p>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {canRequestDual && item.amount >= HIGH_VALUE_OVERRIDE_THRESHOLD && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="border-[#C9A96E] text-[#7A5B22] hover:bg-[#F6EFE2]"
                              onClick={() => {
                                setDualRequestReason(`High-value transaction verification for ${item.bankReference}`);
                                setDualRequestRow(item);
                              }}
                            >
                              Request Principal Approval
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            className="border-rose-200 text-rose-700 hover:border-rose-300 hover:bg-rose-50"
                            disabled={
                              isRowBusy ||
                              wf05Polling.isRunning ||
                              rejectMutation.isPending
                            }
                            onClick={() => {
                              setRejectNote('Mismatch / rejected by reviewer');
                              setRejectTarget(item);
                            }}
                          >
                            <X className="h-3.5 w-3.5" />
                            Reject
                          </Button>
                          <Button
                            variant="teal"
                            size="sm"
                            disabled={
                              !selectedStudentId ||
                              !allStudents.some((s) => s.id === selectedStudentId) ||
                              isRowBusy ||
                              wf05Polling.isRunning
                            }
                            onClick={() => {
                              if (!selectedStudentId || !allStudents.some((s) => s.id === selectedStudentId)) {
                                toast({
                                  variant: 'error',
                                  title: 'Select a Valid Student',
                                  description: 'Choose a student from the fee register before posting.',
                                });
                                return;
                              }
                              setApproveConfirm({
                                row: item,
                                studentId: selectedStudentId,
                              });
                            }}
                          >
                            {isRowBusy ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Posting WF05...
                              </>
                            ) : (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                {role === 'PRINCIPAL'
                                  ? 'Approve High-Value Escalation'
                                  : 'Approve & Post to Ledger'}
                              </>
                            )}
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Request Dual Approval Modal (Maker: Finance Manager) */}
      <Dialog open={Boolean(dualRequestRow)} onOpenChange={(o) => !o && setDualRequestRow(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Request Principal Dual Approval</DialogTitle>
            <DialogDescription>
              High-value transactions (≥ ₹25,000), waivers, or refunds are logged in{' '}
              <code>financial_approval_requests</code> for Principal authorization.
            </DialogDescription>
          </DialogHeader>
          {dualRequestRow && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 text-xs">
                <p>
                  <strong>Bank Reference:</strong> {dualRequestRow.bankReference}
                </p>
                <p>
                  <strong>Amount:</strong> {formatINR(dualRequestRow.amount)}
                </p>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#0B1F3A]">
                  Justification for Principal Review
                </label>
                <Input
                  value={dualRequestReason}
                  onChange={(e) => setDualRequestReason(e.target.value)}
                  placeholder="Enter reason for high-value exception or adjustment..."
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setDualRequestRow(null)}>
                  Cancel
                </Button>
                <Button
                  variant="gold"
                  size="sm"
                  disabled={requestDualMutation.isPending || !dualRequestReason.trim()}
                  onClick={() =>
                    requestDualMutation.mutate({
                      row: dualRequestRow,
                      studentId: getSelectedStudentId(dualRequestRow),
                      reason: dualRequestReason,
                    })
                  }
                >
                  Submit to Principal
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Approve & Post to Ledger Confirmation Modal */}
      <Dialog
        open={Boolean(approveConfirm)}
        onOpenChange={(o) => !o && setApproveConfirm(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Approve &amp; Post to Ledger (WF05)</DialogTitle>
            <DialogDescription>
              Confirm student allocation before posting verified payment to the fee ledger.
            </DialogDescription>
          </DialogHeader>

          {approveConfirm && (
            <div className="space-y-4">
              <div className="space-y-1.5 rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 text-xs">
                <p>
                  <strong>Bank Reference:</strong>{' '}
                  <span className="font-mono">{approveConfirm.row.bankReference}</span>
                </p>
                <p>
                  <strong>Amount:</strong> {formatINR(approveConfirm.row.amount)} (
                  {formatDate(approveConfirm.row.transactionDate)})
                </p>
                <p>
                  <strong>Selected Student:</strong>{' '}
                  {allStudents.find((s) => s.id === approveConfirm.studentId)?.name ??
                    approveConfirm.studentId}
                </p>
              </div>

              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setApproveConfirm(null)}>
                  Cancel
                </Button>
                <Button
                  variant="teal"
                  size="sm"
                  disabled={approvePostMutation.isPending}
                  onClick={() => {
                    const payload = approveConfirm;
                    setApproveConfirm(null);
                    setPostingRowId(payload.row.id);
                    lastPostedReconRef.current = payload.row.id;
                    approvePostMutation.mutate(payload);
                  }}
                >
                  <Check className="h-3.5 w-3.5" />
                  Confirm &amp; Post Payment
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Reject Reconciliation Confirmation Modal */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Reconciliation Exception</DialogTitle>
            <DialogDescription>
              Ref: {rejectTarget?.bankReference} · {rejectTarget ? formatINR(rejectTarget.amount) : ''}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="recon-reject-note" className="text-xs font-medium text-[#0B1F3A]">
                Rejection Reason / Audit Note
              </label>
              <Input
                id="recon-reject-note"
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder="Enter reason for rejecting match..."
                className="text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setRejectTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={rejectMutation.isPending}
                onClick={() => {
                  if (!rejectTarget) return;
                  rejectMutation.mutate({
                    row: rejectTarget,
                    note: rejectNote.trim() || 'Rejected by reviewer',
                  });
                }}
              >
                {rejectMutation.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Rejecting...
                  </>
                ) : (
                  <>
                    <X className="h-3.5 w-3.5" />
                    Confirm Reject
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
