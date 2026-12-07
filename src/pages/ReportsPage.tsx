import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Papa from 'papaparse';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Calendar,
  Download,
  FileCheck2,
  History,
  Loader2,
  Printer,
  Sparkles,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import type { HistoricalDailyReport } from '@/api/types';
import { useWorkflowPolling } from '@/hooks/useWorkflowPolling';
import { formatDateTime, formatINR, formatINRCompact } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { PageSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

export function ReportsPage() {
  const queryClient = useQueryClient();
  const { user, role, schoolId, school } = useAppStore();
  const canGenerateReport = hasPermission(role, 'reports.financial.read');
  const { toast } = useToast();

  const [reportType, setReportType] = useState<'daily' | 'ageing'>('daily');
  const [selectedDate, setSelectedDate] = useState(
    () => new Date().toISOString().slice(0, 10)
  );
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [liveReportPayload, setLiveReportPayload] = useState<Record<string, unknown> | null>(
    null
  );
  const [selectedHistoryItem, setSelectedHistoryItem] =
    useState<HistoricalDailyReport | null>(null);

  useEffect(() => {
    setLiveReportPayload(null);
    setSelectedHistoryItem(null);
  }, [schoolId, selectedDate]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['reports', schoolId, reportType, selectedDate],
    queryFn: () => api.getReportData(reportType, selectedDate, schoolId),
  });

  const { data: history } = useQuery({
    queryKey: ['daily-reports-history', schoolId],
    queryFn: () => api.getHistoricalDailyReports(schoolId),
  });

  const wf06Polling = useWorkflowPolling(activeRunId, {
    onSuccess: (run) => {
      setActiveRunId(null);
      if (run.resultPayload) {
        setLiveReportPayload(run.resultPayload);
        setSelectedHistoryItem(null);
      }
      void queryClient.invalidateQueries({ queryKey: ['reports', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['daily-reports-history', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Daily Report Generated (WF06)',
        description: run.summary,
      });
    },
    onError: () => {
      // Keep activeRunId until user dismisses so timeout/error banner remains visible
    },
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      api.generateDailyReport(
        selectedDate,
        {
          userId: user.id,
          userName: user.name,
          userRole: role,
          userEmail: user.email,
        },
        schoolId
      ),
    onSuccess: (res) => {
      setActiveRunId(res.runId);
      toast({
        variant: 'info',
        title: 'Generating Daily Report (WF06)',
        description: 'Triggering WF06_DAILY_REPORT in n8n...',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Could not generate report',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    },
  });

  const handleExportCsv = () => {
    if (!data) return;
    const csv = Papa.unparse(
      data.rows.map((r) => ({
        Segment: r.col1,
        Detail_1: r.col2,
        Detail_2: r.col3,
        Amount_INR: r.amount,
        Status: r.status,
      }))
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gnanova_${reportType}_report_${selectedDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({
      variant: 'success',
      title: 'CSV Exported',
      description: `Saved gnanova_${reportType}_report_${selectedDate}.csv`,
    });
  };

  if (isLoading) return <PageSkeleton />;
  if (isError || !data) {
    return (
      <ErrorState
        title="Unable to load Financial Reports"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  }

  const activeBrief =
    (typeof liveReportPayload?.executive_brief === 'string' &&
      liveReportPayload.executive_brief) ||
    selectedHistoryItem?.executiveBrief ||
    data.executiveBrief;

  const activeKpis =
    (liveReportPayload?.kpis && typeof liveReportPayload.kpis === 'object'
      ? (liveReportPayload.kpis as Record<string, unknown>)
      : liveReportPayload) ??
    selectedHistoryItem?.kpis ??
    data.kpis;

  const kpiEntries = activeKpis
    ? Object.entries(activeKpis).filter(
        ([key, val]) =>
          key !== 'executive_brief' &&
          (typeof val === 'string' || typeof val === 'number')
      )
    : [];

  return (
    <div className="space-y-6">
      <div className="hidden border-b border-[#0B1F3A]/20 pb-3 print:block">
        <p className="font-serif text-xl font-semibold text-[#0B1F3A]">
          {school.name} · {school.academicYear}
        </p>
        <p className="text-xs text-slate-600">
          {reportType === 'daily' ? 'Daily Collection Report' : 'Outstanding Fee Ageing Report'} ·
          Snapshot Date: {selectedDate}
        </p>
      </div>
      <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Financial Reports
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Management-ready Daily Collection &amp; Ageing Reports · Generated{' '}
            {formatDateTime(data.generatedAt)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Calendar className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="h-9 w-40 pl-8 text-xs"
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={data.rows.length === 0}
            onClick={handleExportCsv}
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" />
            Print / PDF
          </Button>
          {canGenerateReport && (
            <Button
              variant="gold"
              size="sm"
              disabled={wf06Polling.isRunning || generateMutation.isPending}
              onClick={() => generateMutation.mutate()}
            >
              {wf06Polling.isRunning || generateMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Running WF06...
                </>
              ) : (
                <>
                  <FileCheck2 className="h-3.5 w-3.5" />
                  Generate Daily Report
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {!canGenerateReport && (
        <div className="no-print flex items-center justify-end">
          <Badge variant="slate">
            SCHOOL ADMIN · Operational View Only
          </Badge>
        </div>
      )}

      {(wf06Polling.isRunning || wf06Polling.isTimedOut || wf06Polling.isFailed) && (
        <div
          className={`no-print flex items-center justify-between gap-3 rounded-[14px] border px-4 py-2.5 text-xs ${
            wf06Polling.isTimedOut || wf06Polling.isFailed
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-[#C9A96E] bg-[#F6EFE2]/60 text-[#0B1F3A]'
          }`}
        >
          <span className="flex items-center gap-2">
            {wf06Polling.isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#9A7838]" />}
            {wf06Polling.error || wf06Polling.statusMessage || 'Tracking WF06 Daily Report...'}
          </span>
          {(wf06Polling.isTimedOut || wf06Polling.isFailed) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                wf06Polling.reset();
                setActiveRunId(null);
              }}
            >
              Dismiss
            </Button>
          )}
        </div>
      )}

      {/* Executive Brief & WF06 Result Payload KPIs */}
      {(activeBrief || kpiEntries.length > 0) && (
        <Card className="border-[#C9A96E]/50 bg-gradient-to-r from-[#0B1F3A] to-[#112A4D] text-white">
          <CardContent className="space-y-4 p-5">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#C9A96E]/50 bg-[#07152B] text-[#C9A96E]">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#C9A96E]">
                    Executive Brief (WF06 Daily Report)
                  </h2>
                  {selectedHistoryItem && (
                    <Badge variant="gold">
                      Snapshot: {formatDateTime(selectedHistoryItem.timestamp)}
                    </Badge>
                  )}
                </div>
                {activeBrief && (
                  <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-slate-100">
                    {activeBrief}
                  </p>
                )}
              </div>
            </div>

            {kpiEntries.length > 0 && (
              <div className="grid grid-cols-2 gap-3 border-t border-white/10 pt-3 sm:grid-cols-4">
                {kpiEntries.slice(0, 8).map(([key, val]) => (
                  <div key={key} className="rounded-lg bg-white/5 px-3 py-2">
                    <p className="text-[10px] uppercase tracking-wider text-slate-300">
                      {key.replace(/_/g, ' ')}
                    </p>
                    <p className="mt-0.5 text-sm font-semibold tabular-nums text-white">
                      {typeof val === 'number' && /amount|collected|demand|outstanding/i.test(key)
                        ? formatINR(val)
                        : String(val)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="no-print">
        <Tabs value={reportType} onValueChange={(v) => setReportType(v as 'daily' | 'ageing')}>
          <TabsList>
            <TabsTrigger value="daily">Daily Collection Report</TabsTrigger>
            <TabsTrigger value="ageing">Ageing Report</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">
              {reportType === 'daily' ? 'Total Collected' : 'Total Outstanding'}
            </p>
            <p className="font-kpi mt-1 text-2xl font-semibold tabular-nums text-[#0B1F3A]">
              {formatINR(data.summary.totalAmount)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Overall Collection Rate</p>
            <p className="font-kpi mt-1 text-2xl font-semibold tabular-nums text-[#0F766E]">
              {data.summary.collectionRate.toFixed(1)}%
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Report Snapshot Date</p>
            <p className="font-kpi mt-1 text-2xl font-semibold tabular-nums text-[#9A7838]">
              {data.selectedDate}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Chart */}
      <Card>
        <CardHeader>
          <CardTitle>
            {reportType === 'daily'
              ? 'Collection vs Outstanding by Grade'
              : 'Outstanding by Ageing Bucket'}
          </CardTitle>
          <CardDescription>Visual breakdown for management review</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatINRCompact(v)}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  width={64}
                />
                <Tooltip formatter={(val: number) => formatINR(val)} />
                <Bar
                  dataKey="primary"
                  name={reportType === 'daily' ? 'Collected' : 'Outstanding'}
                  fill="#0B1F3A"
                  radius={[4, 4, 0, 0]}
                />
                {reportType === 'daily' && (
                  <Bar dataKey="secondary" name="Outstanding" fill="#C9A96E" radius={[4, 4, 0, 0]} />
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* Report Table */}
      <Card>
        <CardHeader>
          <CardTitle>Report Schedule</CardTitle>
        </CardHeader>
        <CardContent>
          {data.rows.length === 0 ? (
            <EmptyState
              title="No report rows available"
              description="Import fee invoices and payments, or trigger Generate Daily Report (WF06)."
            />
          ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-2.5 pr-4">Segment</th>
                  <th className="py-2.5 pr-4">Metric 1</th>
                  <th className="py-2.5 pr-4">Metric 2</th>
                  <th className="py-2.5 pr-4 text-right">Amount</th>
                  <th className="py-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 pr-4 font-semibold text-[#0B1F3A]">{r.col1}</td>
                    <td className="py-3 pr-4 text-slate-600">{r.col2}</td>
                    <td className="py-3 pr-4 text-slate-600">{r.col3}</td>
                    <td className="py-3 pr-4 text-right font-semibold tabular-nums text-[#0B1F3A]">
                      {formatINR(r.amount)}
                    </td>
                    <td className="py-3 text-right">
                      <Badge variant="gold">{r.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </CardContent>
      </Card>

      {/* Historical Reports from audit_logs */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#C9A96E]" />
            Historical Daily Reports
          </CardTitle>
          <CardDescription>
            Audit history from <code>DAILY_COLLECTION_REPORT_GENERATED</code> events
          </CardDescription>
        </CardHeader>
        <CardContent>
          {(history ?? []).length === 0 ? (
            <EmptyState
              title="No historical reports yet"
              description="Click 'Generate Daily Report' above to trigger WF06 and save an executive brief."
            />
          ) : (
            <div className="space-y-2">
              {(history ?? []).map((item) => {
                const isSelected = selectedHistoryItem?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setLiveReportPayload(null);
                      setSelectedHistoryItem(item);
                    }}
                    className={`w-full rounded-xl border p-3.5 text-left transition-colors ${
                      isSelected
                        ? 'border-[#C9A96E] bg-[#F6EFE2]/60'
                        : 'border-slate-200 bg-white hover:bg-[#F5F7FA]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#0B1F3A]">
                        {formatDateTime(item.timestamp)}
                      </span>
                      <Badge variant="gold">DAILY_COLLECTION_REPORT_GENERATED</Badge>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-xs text-slate-600">
                      {item.executiveBrief}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
