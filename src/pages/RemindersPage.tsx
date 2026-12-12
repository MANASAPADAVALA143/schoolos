import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  Loader2,
  MessageSquare,
  Search,
  Send,
  ShieldX,
} from 'lucide-react';
import { operationsApi, type ReminderLedgerRow } from '@/api/operationsApi';
import { useWorkflowRunTracker } from '@/hooks/useWorkflowRunTracker';
import { formatDateTime, formatINR } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { getSupabaseClient, USE_MOCKS } from '@/lib/supabase';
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
import { TableSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';

function reminderStatusBadge(status: string): 'teal' | 'amber' | 'rose' | 'default' {
  const s = status.toLowerCase();
  if (s === 'sent_mock' || s === 'sent') return 'teal';
  if (s === 'skipped_no_consent' || s === 'failed' || s === 'rejected') return 'rose';
  if (s === 'skipped_cooldown' || s === 'pending_approval') return 'amber';
  return 'default';
}

export function RemindersPage() {
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();

  const canDispatch =
    hasPermission(role, 'reminders.dispatch') || hasPermission(role, 'reminders.prepare');

  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [selectedAdmissions, setSelectedAdmissions] = useState<Set<string>>(new Set());
  const [wf03RunId, setWf03RunId] = useState<string | null>(null);

  const {
    data: reminders = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['reminders', schoolId],
    queryFn: () => operationsApi.getRemindersLedger(schoolId),
  });

  const { data: overdueLedger = [], isLoading: loadingOverdue } = useQuery({
    queryKey: ['fee-ledger-for-reminders', schoolId],
    queryFn: () => operationsApi.getFeeInvoiceLedger(schoolId),
    enabled: dispatchOpen,
  });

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
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [schoolId, queryClient]);

  const wf03Tracker = useWorkflowRunTracker(wf03RunId, {
    onSuccess: () => {
      setWf03RunId(null);
      void queryClient.invalidateQueries({ queryKey: ['reminders', schoolId] });
    },
    onError: () => setWf03RunId(null),
  });

  const dispatchMutation = useMutation({
    mutationFn: (admissionNumbers: string[]) =>
      operationsApi.dispatchWf03Reminders(
        admissionNumbers,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setWf03RunId(res.runId);
      setDispatchOpen(false);
      setSelectedAdmissions(new Set());
      toast({
        variant: 'info',
        title: 'Collection Reminders Triggered (WF03)',
        description: `Dispatched batch ${res.batchId} via whatsapp_mock (72h cooldown).`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'WF03 Dispatch Failed',
        description: err instanceof Error ? err.message : 'Unable to trigger WF03.',
      });
    },
  });

  const counts = useMemo(() => {
    const sent = reminders.filter((r) => r.status === 'sent_mock' || r.status === 'sent').length;
    const noConsent = reminders.filter((r) => r.status === 'skipped_no_consent').length;
    const cooldown = reminders.filter((r) => r.status === 'skipped_cooldown').length;
    const zeroBal = reminders.filter((r) => r.status === 'skipped_zero_balance').length;
    return { sent, noConsent, cooldown, zeroBal };
  }, [reminders]);

  const filteredReminders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reminders.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.studentName.toLowerCase().includes(q) ||
        r.admissionNumber.toLowerCase().includes(q) ||
        r.messagePreview.toLowerCase().includes(q) ||
        (r.providerRef ?? '').toLowerCase().includes(q)
      );
    });
  }, [reminders, statusFilter, search]);

  const uniqueOverdueStudents = useMemo(() => {
    const map = new Map<
      string,
      {
        admissionNumber: string;
        studentName: string;
        balance: number;
        consent: string;
      }
    >();
    for (const row of overdueLedger) {
      if (row.balance <= 0) continue;
      const existing = map.get(row.admissionNumber);
      if (!existing) {
        map.set(row.admissionNumber, {
          admissionNumber: row.admissionNumber,
          studentName: row.studentName,
          balance: row.balance,
          consent: row.whatsappConsent,
        });
      } else {
        existing.balance += row.balance;
      }
    }
    return Array.from(map.values());
  }, [overdueLedger]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Collection Reminder Dispatcher (WF03)
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            WhatsApp mock dispatch with 72-hour cooldown, consent enforcement, and zero-balance guardrails
          </p>
        </div>
        {canDispatch && (
          <Button
            variant="gold"
            size="sm"
            disabled={wf03Tracker.isTracking}
            onClick={() => setDispatchOpen(true)}
          >
            {wf03Tracker.isTracking ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            {wf03Tracker.isTracking
              ? `Dispatching (${wf03Tracker.elapsedSeconds}s)`
              : 'Send WhatsApp Reminders (WF03)'}
          </Button>
        )}
      </div>

      {/* Status Breakdown Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Sent (whatsapp_mock)</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0F766E]">
              {counts.sent}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Skipped: No Consent</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-rose-700">
              {counts.noConsent}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Skipped: 72h Cooldown</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-amber-700">
              {counts.cooldown}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Skipped: Zero Balance</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-slate-600">
              {counts.zeroBal}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={statusFilter} onValueChange={setStatusFilter}>
          <TabsList className="flex-wrap">
            <TabsTrigger value="all">All ({reminders.length})</TabsTrigger>
            <TabsTrigger value="sent_mock">sent_mock ({counts.sent})</TabsTrigger>
            <TabsTrigger value="skipped_no_consent">
              skipped_no_consent ({counts.noConsent})
            </TabsTrigger>
            <TabsTrigger value="skipped_cooldown">
              skipped_cooldown ({counts.cooldown})
            </TabsTrigger>
            <TabsTrigger value="skipped_zero_balance">
              skipped_zero_balance ({counts.zeroBal})
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search student, admission no., ref..."
            className="pl-8 text-xs"
          />
        </div>
      </div>

      {/* Reminders Table */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <MessageSquare className="h-4 w-4 text-[#9A7838]" /> Reminder Dispatch Log
          </CardTitle>
          <CardDescription>
            Live records from `public.reminders` ordered by `created_at DESC`
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <TableSkeleton rows={6} />
          ) : isError ? (
            <ErrorState
              title="Unable to load reminders"
              message={error instanceof Error ? error.message : undefined}
              onRetry={() => refetch()}
            />
          ) : filteredReminders.length === 0 ? (
            <EmptyState
              title="No reminder records match"
              description="Click Send WhatsApp Reminders (WF03) to dispatch collection notices."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-4">Student</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">Provider Ref</th>
                    <th className="py-2.5 pr-4">Message Preview</th>
                    <th className="py-2.5">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReminders.map((r: ReminderLedgerRow) => (
                    <tr key={r.id} className="hover:bg-[#F5F7FA]/60">
                      <td className="py-3 pr-4">
                        <p className="font-medium text-[#0B1F3A]">{r.studentName}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {r.admissionNumber}
                          {r.invoiceNumber ? ` · ${r.invoiceNumber}` : ''}
                        </p>
                      </td>
                      <td className="py-3 pr-4">
                        <Badge variant={reminderStatusBadge(r.status)}>{r.status}</Badge>
                      </td>
                      <td className="py-3 pr-4 font-mono text-[11px] text-slate-500">
                        {r.providerRef || '—'}
                      </td>
                      <td className="max-w-md py-3 pr-4 text-slate-700">{r.messagePreview}</td>
                      <td className="py-3 tabular-nums text-slate-500">
                        {formatDateTime(r.sentAt ?? r.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Select Students Modal for WF03 */}
      <Dialog open={dispatchOpen} onOpenChange={setDispatchOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Dispatch WhatsApp Fee Reminders (WF03)</DialogTitle>
            <DialogDescription>
              Template: `FEE_DUE_REMINDER_V1` · Channel: `whatsapp_mock` · Cooldown: `72h`
            </DialogDescription>
          </DialogHeader>

          {loadingOverdue ? (
            <TableSkeleton rows={4} />
          ) : uniqueOverdueStudents.length === 0 ? (
            <EmptyState
              title="No overdue students found"
              description="All student fee invoices are currently settled."
            />
          ) : (
            <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {uniqueOverdueStudents.map((st) => {
                const checked = selectedAdmissions.has(st.admissionNumber);
                return (
                  <label
                    key={st.admissionNumber}
                    className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs hover:bg-[#F5F7FA]"
                  >
                    <div className="flex items-center gap-2.5">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(v) => {
                          setSelectedAdmissions((prev) => {
                            const next = new Set(prev);
                            if (v) next.add(st.admissionNumber);
                            else next.delete(st.admissionNumber);
                            return next;
                          });
                        }}
                      />
                      <div>
                        <p className="font-medium text-[#0B1F3A]">
                          {st.studentName}{' '}
                          <span className="font-mono text-[11px] text-slate-500">
                            ({st.admissionNumber})
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Balance: {formatINR(st.balance)}
                        </p>
                      </div>
                    </div>
                    {st.consent === 'granted' ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-teal-700">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Consent
                      </span>
                    ) : st.consent === 'pending' ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-amber-700">
                        <Clock className="h-3.5 w-3.5" /> Pending
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-rose-700">
                        <ShieldX className="h-3.5 w-3.5" /> Revoked
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setDispatchOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={selectedAdmissions.size === 0 || dispatchMutation.isPending}
              onClick={() => dispatchMutation.mutate(Array.from(selectedAdmissions))}
            >
              {dispatchMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Dispatch to {selectedAdmissions.size} Student(s)
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
