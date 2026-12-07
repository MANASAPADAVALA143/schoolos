import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Clock, Play, Sparkles } from 'lucide-react';
import { api } from '@/api/endpoints';
import type { CollectionIntelligenceData } from '@/api/types';
import { useWorkflowPolling } from '@/hooks/useWorkflowPolling';
import { formatDateTime, formatINR, formatINRCompact } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { PageSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

function heatCellClass(amount: number) {
  if (amount === 0) return 'bg-slate-50 text-slate-400';
  if (amount >= 300_000) return 'bg-rose-100 text-rose-900 font-semibold';
  if (amount >= 150_000) return 'bg-amber-100 text-amber-900 font-medium';
  return 'bg-[#F6EFE2] text-[#0B1F3A]';
}

export function IntelligencePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const canRunAnalysis = hasPermission(role, 'fees.read');
  const canRequestReminders = hasPermission(role, 'reminders.prepare');
  const { toast } = useToast();

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [reminderRunId, setReminderRunId] = useState<string | null>(null);
  const [liveOverride, setLiveOverride] = useState<CollectionIntelligenceData | null>(null);

  useEffect(() => {
    setLiveOverride(null);
    setSelectedIds(new Set());
  }, [schoolId]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['intelligence', schoolId],
    queryFn: () => api.getCollectionIntelligence(schoolId),
  });

  const pollQuery = useWorkflowPolling(activeRunId, {
    onSuccess: (run) => {
      setActiveRunId(null);
      if (run.resultPayload) {
        const mapped = api.mapAnalysisResultPayload(
          run.executedAt ?? new Date().toISOString(),
          run.resultPayload
        );
        setLiveOverride(mapped);
        queryClient.setQueryData(['intelligence', schoolId], mapped);
      }
      void queryClient.invalidateQueries({ queryKey: ['intelligence', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Collection Analysis Updated (WF03)',
        description: run.summary,
      });
    },
    onError: () => {
      // Keep activeRunId until user dismisses so timeout/error banner remains visible
    },
  });

  useWorkflowPolling(reminderRunId, {
    onSuccess: () => {
      setReminderRunId(null);
      setSelectedIds(new Set());
      toast({
        variant: 'success',
        title: 'Reminder Previews Generated',
        description: 'Review consent & message previews in Reminder Centre.',
      });
      navigate('/reminders');
    },
    onError: () => {
      setReminderRunId(null);
    },
  });

  const runAnalysisMutation = useMutation({
    mutationFn: () =>
      api.runCollectionAnalysis(
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setActiveRunId(res.runId);
      toast({
        variant: 'info',
        title: 'WF03 Collection Analysis Started',
        description: 'Recalculating ageing buckets, grade breakdown, and AI commentary...',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Could not start analysis',
        description: err instanceof Error ? err.message : 'Service unavailable',
      });
    },
  });

  const prepareRemindersMutation = useMutation({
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
          title: `Prepared ${res.created.length} Reminder(s)`,
          description: 'Review consent & message previews in Reminder Centre.',
        });
        navigate('/reminders');
        return;
      }
      setReminderRunId(res.runId);
      toast({
        variant: 'info',
        title: 'Generating Reminder Previews (WF04)',
        description: `Staging reminders for ${selectedIds.size} selected student(s)...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Failed to prepare reminders',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    },
  });

  if (isLoading) return <PageSkeleton />;
  const activeData = liveOverride ?? data;
  if (isError || !activeData) {
    return (
      <ErrorState
        title="Unable to load Collection Intelligence"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  }

  const isRunning = pollQuery.isRunning;
  const topAccounts = activeData.priorityAccounts.slice(0, 35);
  const buckets = activeData.ageingBuckets ?? {
    current_not_due: 0,
    days_1_30: 0,
    days_31_60: 0,
    days_61_90: 0,
    days_90_plus: 0,
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const ageingCards = [
    { label: 'Current (Not Due)', value: buckets.current_not_due, accent: 'border-t-teal-500' },
    { label: '1–30 Days Overdue', value: buckets.days_1_30, accent: 'border-t-[#C9A96E]' },
    { label: '31–60 Days Overdue', value: buckets.days_31_60, accent: 'border-t-amber-500' },
    { label: '61–90 Days Overdue', value: buckets.days_61_90, accent: 'border-t-orange-500' },
    { label: '90+ Days Overdue', value: buckets.days_90_plus, accent: 'border-t-rose-600' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Outstanding Fee Intelligence
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            {activeData.lastAnalyzedAt
              ? `Last analyzed: ${formatDateTime(activeData.lastAnalyzedAt)}`
              : 'Live ledger baseline · Run WF03 for AI analysis'}{' '}
            · Risk-ranked follow-up queue (WF03)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!canRunAnalysis && (
            <Badge variant="amber">
              {role}: View-only · Analysis restricted
            </Badge>
          )}
          {selectedIds.size > 0 && canRequestReminders && (
            <Button
              variant="gold"
              size="sm"
              disabled={prepareRemindersMutation.isPending || Boolean(reminderRunId)}
              onClick={() => prepareRemindersMutation.mutate(Array.from(selectedIds))}
            >
              <BellRing className="h-3.5 w-3.5" />
              {reminderRunId
                ? 'Staging Reminders...'
                : `Prepare Reminders (${selectedIds.size})`}
            </Button>
          )}
          <Button
            variant="default"
            size="sm"
            disabled={!canRunAnalysis || isRunning || runAnalysisMutation.isPending}
            onClick={() => runAnalysisMutation.mutate()}
          >
            {isRunning || runAnalysisMutation.isPending ? (
              <>
                <Clock className="h-3.5 w-3.5 animate-spin" />
                Running WF03...
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                Run Collection Analysis
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Live workflow progress */}
      {pollQuery.run && isRunning && (
        <Card className="border-[#C9A96E] bg-[#F6EFE2]/50">
          <CardContent className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5 text-xs">
              <Sparkles className="h-4 w-4 text-[#9A7838]" />
              <span className="font-semibold text-[#0B1F3A]">
                {pollQuery.run.workflowCode}: {pollQuery.statusMessage || pollQuery.run.summary}
              </span>
            </div>
            <Badge variant="amber">{pollQuery.run.rawStatus ?? pollQuery.run.status}</Badge>
          </CardContent>
        </Card>
      )}

      {(pollQuery.isFailed || pollQuery.isTimedOut || pollQuery.error) && (
        <div className="flex items-center justify-between gap-3 rounded-[14px] border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          <span>
            {pollQuery.error ||
              pollQuery.statusMessage ||
              'WF03 Collection Analysis failed or timed out.'}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              pollQuery.reset();
              setActiveRunId(null);
            }}
          >
            Dismiss
          </Button>
        </div>
      )}

      {/* 5 Ageing Bucket Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {ageingCards.map((c) => (
          <Card key={c.label} className={`border-t-2 ${c.accent}`}>
            <CardContent className="p-4">
              <p className="text-[11px] font-medium text-slate-500">{c.label}</p>
              <p className="font-kpi mt-1.5 text-xl font-semibold tabular-nums text-[#0B1F3A]">
                {formatINRCompact(c.value)}
              </p>
              <p className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                {formatINR(c.value)}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* AI Commentary */}
      {activeData.aiCommentary && (
        <Card className="border-[#C9A96E]/45 bg-gradient-to-r from-[#0B1F3A] to-[#112A4D] text-white">
          <CardContent className="flex items-start gap-3 p-5">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#C9A96E]/50 bg-[#07152B] text-[#C9A96E]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#C9A96E]">
                AI Collection Commentary (WF03)
              </h2>
              <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-slate-100">
                {activeData.aiCommentary}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Grade × Ageing Bucket Heatmap */}
      <Card>
        <CardHeader>
          <CardTitle>Grade × Ageing Bucket Heatmap</CardTitle>
          <CardDescription>
            Outstanding fee concentration across grades and overdue ageing bands
          </CardDescription>
        </CardHeader>
        <CardContent>
          {activeData.gradeAgeingHeatmap.length === 0 ? (
            <EmptyState
              title="No grade breakdown yet"
              description="Click 'Run Collection Analysis' to compute grade-level ageing buckets via WF03."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 pr-4">Grade</th>
                    <th className="px-3 py-2.5 text-right">1–30 Days</th>
                    <th className="px-3 py-2.5 text-right">31–60 Days</th>
                    <th className="px-3 py-2.5 text-right">61–90 Days</th>
                    <th className="px-3 py-2.5 text-right">90+ Days</th>
                    <th className="py-2.5 pl-3 text-right">Total Outstanding</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeData.gradeAgeingHeatmap.map((row) => (
                    <tr key={row.grade}>
                      <td className="py-2.5 pr-4 font-semibold text-[#0B1F3A]">{row.grade}</td>
                      <td className="p-1.5 text-right tabular-nums">
                        <span className={`inline-block w-full rounded-md px-2.5 py-1.5 ${heatCellClass(row.b0_30)}`}>
                          {formatINRCompact(row.b0_30)}
                        </span>
                      </td>
                      <td className="p-1.5 text-right tabular-nums">
                        <span className={`inline-block w-full rounded-md px-2.5 py-1.5 ${heatCellClass(row.b31_60)}`}>
                          {formatINRCompact(row.b31_60)}
                        </span>
                      </td>
                      <td className="p-1.5 text-right tabular-nums">
                        <span className={`inline-block w-full rounded-md px-2.5 py-1.5 ${heatCellClass(row.b61_90)}`}>
                          {formatINRCompact(row.b61_90)}
                        </span>
                      </td>
                      <td className="p-1.5 text-right tabular-nums">
                        <span className={`inline-block w-full rounded-md px-2.5 py-1.5 ${heatCellClass(row.b90Plus)}`}>
                          {formatINRCompact(row.b90Plus)}
                        </span>
                      </td>
                      <td className="py-2.5 pl-3 text-right font-semibold tabular-nums text-[#0B1F3A]">
                        {formatINR(row.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Priority Follow-Up Queue */}
      <Card>
        <CardHeader>
          <CardTitle>Priority Follow-Up Accounts</CardTitle>
          <CardDescription>
            Ranked by overdue days and outstanding balance. Select students to prepare reminders.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {topAccounts.length === 0 ? (
            <EmptyState
              title="No overdue accounts"
              description="All student fees are currently settled or run WF03 to refresh rankings."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="w-10 py-3 pr-2">Select</th>
                    <th className="py-3 pr-3">Student</th>
                    <th className="py-3 pr-3">Class</th>
                    <th className="py-3 pr-3 text-right">Outstanding</th>
                    <th className="py-3 pr-3 text-right">Overdue</th>
                    <th className="py-3 pr-3">Recommended Action</th>
                    <th className="py-3">AI / Rule Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {topAccounts.map((acc) => (
                    <tr key={acc.studentId || acc.admissionNumber} className="hover:bg-[#F5F7FA]">
                      <td className="py-3 pr-2">
                        <Checkbox
                          checked={selectedIds.has(acc.studentId)}
                          onCheckedChange={() => acc.studentId && toggleSelect(acc.studentId)}
                          aria-label={`Select ${acc.name}`}
                        />
                      </td>
                      <td className="py-3 pr-3">
                        <button
                          type="button"
                          onClick={() => acc.studentId && navigate(`/students/${acc.studentId}`)}
                          className="text-left font-semibold text-[#0B1F3A] hover:text-[#9A7838] hover:underline"
                        >
                          {acc.name}
                        </button>
                        <p className="font-mono text-[10px] text-slate-400">
                          {acc.admissionNumber}
                        </p>
                      </td>
                      <td className="py-3 pr-3 text-slate-600">
                        {acc.section ? `Gr ${acc.grade || '—'}-${acc.section}` : `Gr ${acc.grade || '—'}`}
                      </td>
                      <td className="py-3 pr-3 text-right font-semibold tabular-nums text-[#0B1F3A]">
                        {formatINR(acc.outstandingAmount)}
                      </td>
                      <td className="py-3 pr-3 text-right tabular-nums">
                        <Badge
                          variant={
                            acc.overdueDays > 90
                              ? 'rose'
                              : acc.overdueDays > 60
                                ? 'amber'
                                : 'gold'
                          }
                        >
                          {acc.overdueDays}d
                        </Badge>
                      </td>
                      <td className="py-3 pr-3 font-medium text-[#0B1F3A]">
                        {acc.recommendedAction}
                      </td>
                      <td className="py-3 text-slate-600">{acc.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
