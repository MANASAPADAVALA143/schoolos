import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BellPlus,
  Check,
  CheckCircle2,
  Eye,
  Loader2,
  MessageSquare,
  Send,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import type { ReminderItem, ReminderStatusDb } from '@/api/types';
import { useWorkflowPolling } from '@/hooks/useWorkflowPolling';
import { formatDateTime, formatINR } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { getSupabaseClient, USE_MOCKS } from '@/lib/supabase';
import { useAppStore } from '@/store/appStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { TableSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

type FilterTab = 'all' | ReminderStatusDb;

export function RemindersPage() {
  const queryClient = useQueryClient();
  const { user, role, schoolId, school } = useAppStore();
  const canRequestPreviews = hasPermission(role, 'reminders.prepare');
  const canApproveRoutine = hasPermission(role, 'reminders.approve', { isEscalation: false });
  const canApproveEscalated = role === 'PRINCIPAL' && hasPermission(role, 'reminders.approve', { isEscalation: true });
  const [escalationMode, setEscalationMode] = useState(false);
  const canApproveInCurrentMode = canApproveRoutine || (canApproveEscalated && escalationMode);
  const { toast } = useToast();

  const [statusFilter, setStatusFilter] = useState<FilterTab>('all');
  const [previewItem, setPreviewItem] = useState<ReminderItem | null>(null);
  const [stageModalOpen, setStageModalOpen] = useState(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activeMode, setActiveMode] = useState<'preview' | 'dispatch' | null>(null);
  const [stageChannel, setStageChannel] = useState<'EMAIL' | 'WHATSAPP'>('EMAIL');
  const [rejectTarget, setRejectTarget] = useState<ReminderItem | null>(null);
  const [rejectReason, setRejectReason] = useState('Rejected during approval review');

  const { data: reminders, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['reminders', schoolId],
    queryFn: () => api.getReminders(undefined, schoolId),
  });

  const { data: overdueStudentsData, isLoading: loadingOverdue } = useQuery({
    queryKey: ['overdue-students-for-reminders', schoolId],
    queryFn: () =>
      api.getStudents({
        schoolId,
        minBalance: 1,
        sortBy: 'outstandingBalance',
        sortDir: 'desc',
        page: 1,
        pageSize: 100,
      }),
    enabled: stageModalOpen,
  });

  // Realtime subscription on reminders so rows flip to SENT live
  useEffect(() => {
    if (USE_MOCKS) return;
    const client = getSupabaseClient();
    const channel = client
      .channel(`reminders-live-${schoolId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'reminders',
          filter: `school_id=eq.${schoolId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['reminders', schoolId] });
          void queryClient.invalidateQueries({ queryKey: ['exceptions-badge'] });
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [schoolId, queryClient]);

  const wf04Polling = useWorkflowPolling(activeRunId, {
    onSuccess: (run) => {
      const mode = activeMode;
      setActiveRunId(null);
      setActiveMode(null);
      void queryClient.invalidateQueries({ queryKey: ['reminders', schoolId] });
      toast({
        variant: 'success',
        title:
          mode === 'preview'
            ? 'Reminder Previews Staged (WF04)'
            : 'Approved Reminders Dispatched (WF04)',
        description: run.summary,
      });
    },
    onError: () => {
      setActiveMode(null);
    },
  });

  const previewMutation = useMutation({
    mutationFn: (studentIds: string[]) =>
      api.previewReminders(
        studentIds,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId,
        stageChannel
      ),
    onSuccess: (res) => {
      setStageModalOpen(false);
      setSelectedStudentIds(new Set());
      if (res.created) {
        void queryClient.invalidateQueries({ queryKey: ['reminders', schoolId] });
        toast({
          variant: 'success',
          title: `Generated ${res.created.length} Reminder Preview(s)`,
        });
        return;
      }
      setActiveMode('preview');
      setActiveRunId(res.runId);
      toast({
        variant: 'info',
        title: 'Generating Reminder Previews (WF04)',
        description: 'Checking consent & contact validity before staging...',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Failed to generate previews',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    },
  });

  const approveMutation = useMutation({
    mutationFn: (reminderId: string) =>
      api.approveReminder(
        reminderId,
        user.email,
        schoolId,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        canApproveEscalated && escalationMode
      ),
    onSuccess: () => {
      setPreviewItem(null);
      void queryClient.invalidateQueries({ queryKey: ['reminders', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Reminder Approved',
        description: `Approved by ${user.email}. Ready for batch dispatch.`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Approval Failed',
        description: err instanceof Error ? err.message : 'Unable to approve reminder',
      });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (args: { reminderId: string; reason: string }) =>
      api.rejectReminder(
        args.reminderId,
        args.reason,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId,
        canApproveEscalated && escalationMode
      ),
    onSuccess: () => {
      setRejectTarget(null);
      setPreviewItem(null);
      void queryClient.invalidateQueries({ queryKey: ['reminders', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['exceptions-badge'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'info',
        title: 'Reminder Rejected',
        description: 'Reminder marked rejected and logged in Audit Trail.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Rejection Failed',
        description: err instanceof Error ? err.message : 'Unable to reject reminder',
      });
    },
  });

  const dispatchMutation = useMutation({
    mutationFn: () =>
      api.dispatchApprovedReminders(
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId,
        'dhruvikautomation@gmail.com',
        canApproveEscalated && escalationMode
      ),
    onSuccess: (res) => {
      setActiveMode('dispatch');
      setActiveRunId(res.runId);
      toast({
        variant: 'info',
        title: 'Dispatching Approved Reminders (WF04)',
        description: 'Sending approved WhatsApp messages...',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Dispatch Failed',
        description: err instanceof Error ? err.message : 'Unable to dispatch reminders',
      });
    },
  });

  const allItems = reminders ?? [];
  const resolveStatusDb = (item: ReminderItem): ReminderStatusDb => {
    if (item.statusDb) return item.statusDb;
    if (item.status === 'sent') return 'SENT';
    if (item.status === 'approved') return 'APPROVED';
    if (item.status === 'rejected') return 'REJECTED';
    if (item.status === 'blocked') {
      return item.consentStatus !== 'granted' ? 'BLOCKED_NO_CONSENT' : 'BLOCKED_INVALID_CONTACT';
    }
    return 'PENDING_APPROVAL';
  };

  const filtered =
    statusFilter === 'all'
      ? allItems
      : allItems.filter((r) => resolveStatusDb(r) === statusFilter);

  const countByDb = (st: ReminderStatusDb) =>
    allItems.filter((r) => resolveStatusDb(r) === st).length;

  const approvedCount = countByDb('APPROVED');
  const overdueStudents = overdueStudentsData?.items ?? [];

  const toggleStudent = (id: string) => {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Reminder Centre
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Consent-gated WhatsApp reminders · Stage previews (WF04), approve manually, then dispatch
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {role === 'SCHOOL_ADMIN' && (
            <Badge variant="amber">Prepare Previews Only · Pending Finance Manager Approval</Badge>
          )}
          {role === 'PRINCIPAL' && (
            <Button
              type="button"
              variant={escalationMode ? 'gold' : 'outline'}
              size="sm"
              onClick={() => setEscalationMode((prev) => !prev)}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {escalationMode ? 'Escalated Mode Active (Principal)' : 'Routine Owned by Finance · Enable Escalation'}
            </Button>
          )}
          {canRequestPreviews && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setStageModalOpen(true)}
              disabled={wf04Polling.isRunning}
            >
              <BellPlus className="h-3.5 w-3.5" />
              Generate Reminder Previews
            </Button>
          )}
          {canApproveInCurrentMode && (
            <Button
              variant="teal"
              size="sm"
              disabled={
                approvedCount === 0 ||
                dispatchMutation.isPending ||
                wf04Polling.isRunning
              }
              onClick={() => dispatchMutation.mutate()}
            >
              {wf04Polling.isRunning && activeMode === 'dispatch' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Dispatching WF04...
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  {escalationMode ? `Dispatch Escalated (${approvedCount})` : `Send Approved Reminders (${approvedCount})`}
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {/* Status Tabs */}
      <Tabs value={statusFilter} onValueChange={(v) => setStatusFilter(v as FilterTab)}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="all">All ({allItems.length})</TabsTrigger>
          <TabsTrigger value="PENDING_APPROVAL">
            PENDING_APPROVAL ({countByDb('PENDING_APPROVAL')})
          </TabsTrigger>
          <TabsTrigger value="APPROVED">
            APPROVED ({approvedCount})
          </TabsTrigger>
          <TabsTrigger value="SENT">
            SENT ({countByDb('SENT')})
          </TabsTrigger>
          <TabsTrigger value="REJECTED">
            REJECTED ({countByDb('REJECTED')})
          </TabsTrigger>
          <TabsTrigger value="BLOCKED_NO_CONSENT">
            BLOCKED_NO_CONSENT ({countByDb('BLOCKED_NO_CONSENT')})
          </TabsTrigger>
          <TabsTrigger value="BLOCKED_INVALID_CONTACT">
            BLOCKED_INVALID_CONTACT ({countByDb('BLOCKED_INVALID_CONTACT')})
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {(wf04Polling.isRunning || wf04Polling.isTimedOut || wf04Polling.isFailed) &&
        (wf04Polling.error || wf04Polling.statusMessage) && (
        <div
          className={`flex items-center justify-between gap-3 rounded-[14px] border px-4 py-2.5 text-xs ${
            wf04Polling.isTimedOut || wf04Polling.isFailed
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-[#C9A96E] bg-[#F6EFE2]/60 text-[#0B1F3A]'
          }`}
        >
          <span className="flex items-center gap-2">
            {wf04Polling.isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#9A7838]" />}
            {wf04Polling.error || wf04Polling.statusMessage}
          </span>
          {(wf04Polling.isTimedOut || wf04Polling.isFailed) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                wf04Polling.reset();
                setActiveRunId(null);
              }}
            >
              Dismiss
            </Button>
          )}
        </div>
      )}

      {/* Queue */}
      {isLoading ? (
        <Card>
          <TableSkeleton rows={6} />
        </Card>
      ) : isError ? (
        <ErrorState
          title="Unable to load Reminder Centre"
          message={error instanceof Error ? error.message : undefined}
          onRetry={() => refetch()}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No reminders in this status"
          description="Click 'Generate Reminder Previews' to stage WhatsApp reminders for overdue students."
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const dbStatus = resolveStatusDb(item);
            const isPendingApproval = dbStatus === 'PENDING_APPROVAL';

            return (
              <Card key={item.id}>
                <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#0B1F3A]">
                        {item.studentName}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {item.admissionNumber}
                      </span>
                      <Badge variant="default">
                        Gr {item.grade || '—'}-{item.section}
                      </Badge>
                      <Badge variant="slate">{item.channel}</Badge>
                      {dbStatus === 'SENT' && (
                        <Badge variant="teal">
                          <CheckCircle2 className="h-3 w-3" /> SENT
                        </Badge>
                      )}
                      {dbStatus === 'APPROVED' && (
                        <Badge variant="gold">APPROVED</Badge>
                      )}
                      {dbStatus === 'PENDING_APPROVAL' && (
                        <Badge variant="amber">PENDING_APPROVAL</Badge>
                      )}
                      {dbStatus === 'REJECTED' && (
                        <Badge variant="rose">
                          <XCircle className="h-3 w-3" /> REJECTED
                        </Badge>
                      )}
                      {(dbStatus === 'BLOCKED_NO_CONSENT' ||
                        dbStatus === 'BLOCKED_INVALID_CONTACT') && (
                        <Badge variant="rose">
                          <ShieldAlert className="h-3 w-3" /> {dbStatus}
                        </Badge>
                      )}
                    </div>

                    <p className="text-xs text-slate-600">
                      Guardian: <strong>{item.guardianName}</strong> ({item.guardianContact}) ·
                      Consent: <strong>{item.consentStatus.toUpperCase()}</strong> · Due:{' '}
                      <strong className="tabular-nums text-[#0B1F3A]">
                        {formatINR(item.outstandingAmount)}
                      </strong>
                    </p>

                    <p className="line-clamp-2 text-xs text-slate-500">{item.messagePreview}</p>

                    {item.blockReason && (
                      <p className="flex items-center gap-1.5 text-xs text-rose-700">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        {item.blockReason}
                      </p>
                    )}
                    {item.approvedBy && (
                      <p className="text-[11px] text-slate-500">
                        Approved by: <strong>{item.approvedBy}</strong>
                      </p>
                    )}
                    {dbStatus === 'SENT' && item.sentAt && (
                      <p className="text-[11px] text-teal-700">
                        Sent at {formatDateTime(item.sentAt)}
                        {item.providerMessageId ? ` · Msg ID: ${item.providerMessageId}` : ''}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => setPreviewItem(item)}>
                      <Eye className="h-3.5 w-3.5" />
                      Preview
                    </Button>
                    {isPendingApproval && canApproveInCurrentMode && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          className="border-rose-200 text-rose-700 hover:border-rose-300 hover:bg-rose-50"
                          disabled={
                            approveMutation.isPending ||
                            rejectMutation.isPending
                          }
                          onClick={() => {
                            setRejectReason('Rejected during approval review');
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
                            approveMutation.isPending ||
                            rejectMutation.isPending
                          }
                          onClick={() => approveMutation.mutate(item.id)}
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve
                        </Button>
                      </>
                    )}
                    {isPendingApproval && !canApproveInCurrentMode && (
                      <Badge variant="amber">
                        {role === 'PRINCIPAL'
                          ? 'Routine: Finance Manager Approval'
                          : 'Pending Finance Manager Approval'}
                      </Badge>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Stage Reminder Previews Modal (WF04 mode: preview) */}
      <Dialog open={stageModalOpen} onOpenChange={setStageModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Generate Reminder Previews (WF04)</DialogTitle>
            <DialogDescription>
              Select channel and students with overdue balances to generate consent-validated
              message previews.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-medium text-[#0B1F3A]">Channel:</span>
              {(['EMAIL', 'WHATSAPP'] as const).map((ch) => (
                <Button
                  key={ch}
                  type="button"
                  size="sm"
                  variant={stageChannel === ch ? 'gold' : 'outline'}
                  onClick={() => setStageChannel(ch)}
                >
                  {ch}
                </Button>
              ))}
            </div>
            {loadingOverdue ? (
              <TableSkeleton rows={4} />
            ) : overdueStudents.length === 0 ? (
              <EmptyState
                title="No students with outstanding balances"
                description="All student accounts are settled."
              />
            ) : (
              <div className="max-h-72 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2">
                {overdueStudents.map((st) => (
                  <label
                    key={st.id}
                    className="flex cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-xs hover:bg-[#F5F7FA]"
                  >
                    <div className="flex items-center gap-2.5">
                      <Checkbox
                        checked={selectedStudentIds.has(st.id)}
                        onCheckedChange={() => toggleStudent(st.id)}
                      />
                      <div>
                        <p className="font-semibold text-[#0B1F3A]">
                          {st.name} ({st.admissionNumber})
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Gr {st.grade}-{st.section} · Consent: {st.consentStatus.toUpperCase()}
                        </p>
                      </div>
                    </div>
                    <span className="font-semibold tabular-nums text-[#9A7838]">
                      {formatINR(st.outstandingBalance)}
                    </span>
                  </label>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStageModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="gold"
                size="sm"
                disabled={selectedStudentIds.size === 0 || previewMutation.isPending}
                onClick={() => previewMutation.mutate(Array.from(selectedStudentIds))}
              >
                {previewMutation.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Triggering WF04...
                  </>
                ) : (
                  <>
                    <BellPlus className="h-3.5 w-3.5" />
                    Generate Reminder Previews ({selectedStudentIds.size})
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* WhatsApp-style Message Preview Dialog */}
      <Dialog open={Boolean(previewItem)} onOpenChange={(o) => !o && setPreviewItem(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-[#14B8A6]" />
              Reminder Message Preview
            </DialogTitle>
            <DialogDescription>
              {previewItem?.channel} · To {previewItem?.guardianName} ({previewItem?.guardianContact})
            </DialogDescription>
          </DialogHeader>

          {previewItem && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-xs">
                <span>Status</span>
                <Badge variant="gold">{resolveStatusDb(previewItem)}</Badge>
              </div>

              <div className="rounded-2xl bg-[#E7F8F2] p-4 shadow-inner">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-teal-800">
                  {school.name} · {previewItem.channel}
                </p>
                <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-800">
                  {previewItem.messagePreview}
                </p>
              </div>

              {previewItem.blockReason && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <strong>Blocked:</strong> {previewItem.blockReason}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setPreviewItem(null)}>
                  Close
                </Button>
                {canApproveInCurrentMode &&
                  resolveStatusDb(previewItem) === 'PENDING_APPROVAL' && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-rose-200 text-rose-700 hover:border-rose-300 hover:bg-rose-50"
                        disabled={approveMutation.isPending || rejectMutation.isPending}
                        onClick={() => {
                          setRejectReason('Rejected during approval review');
                          setRejectTarget(previewItem);
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                        Reject
                      </Button>
                      <Button
                        variant="teal"
                        size="sm"
                        disabled={approveMutation.isPending || rejectMutation.isPending}
                        onClick={() => approveMutation.mutate(previewItem.id)}
                      >
                        <Check className="h-3.5 w-3.5" />
                        Approve
                      </Button>
                    </>
                  )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Reject Reminder Confirmation Dialog */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Reminder Draft</DialogTitle>
            <DialogDescription>
              {rejectTarget?.studentName} ({rejectTarget?.admissionNumber}) · Guardian:{' '}
              {rejectTarget?.guardianName}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="reminder-reject-reason" className="text-xs font-medium text-[#0B1F3A]">
                Rejection Reason
              </label>
              <Input
                id="reminder-reject-reason"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Enter reason for rejecting reminder..."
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
                    reminderId: rejectTarget.id,
                    reason: rejectReason.trim() || 'Rejected by reviewer',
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
