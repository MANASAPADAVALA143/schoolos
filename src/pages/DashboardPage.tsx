import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  Sparkles,
  TrendingUp,
  Wallet,
  XCircle,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import { useDashboardRealtime } from '@/hooks/useDashboardRealtime';
import { formatDateTime, formatDurationMs, formatINR, formatINRCompact } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { PageSkeleton } from '@/components/ui/skeleton';

const AGEING_COLORS = ['#14B8A6', '#C9A96E', '#F59E0B', '#E11D48'];

export function DashboardPage() {
  const { role, schoolId } = useAppStore();
  useDashboardRealtime(schoolId);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['dashboard', schoolId],
    queryFn: () => api.getDashboardSummary(schoolId),
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">Principal Dashboard</h1>
            <p className="text-xs text-slate-500">Loading school fee intelligence...</p>
          </div>
        </div>
        <PageSkeleton />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <ErrorState
        title="Could not load Principal Dashboard"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  }

  const kpiCards = [
    {
      label: 'Total Fee Demand',
      value: formatINRCompact(data.kpis.totalDemand),
      sub: `${formatINR(data.kpis.totalDemand)} billed (${data.academicYear})`,
      accent: 'border-t-[#0B1F3A]',
      valueClass: 'text-[#0B1F3A]',
      icon: Wallet,
    },
    {
      label: 'Total Collected',
      value: formatINRCompact(data.kpis.totalCollected),
      sub: `${formatINR(data.kpis.totalCollected)} verified receipts`,
      accent: 'border-t-[#14B8A6]',
      valueClass: 'text-[#0F766E]',
      icon: CheckCircle2,
    },
    {
      label: 'Total Outstanding',
      value: formatINRCompact(data.kpis.totalOutstanding),
      sub: `${formatINR(data.kpis.totalOutstanding)} pending recovery`,
      accent: 'border-t-[#C9A96E]',
      valueClass: 'text-[#9A7838]',
      icon: AlertTriangle,
    },
    {
      label: 'Collection Rate',
      value: `${data.kpis.collectionRate.toFixed(1)}%`,
      sub: 'Target benchmark: 85.0%',
      accent: 'border-t-[#14B8A6]',
      valueClass: 'text-[#0B1F3A]',
      icon: TrendingUp,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold tracking-tight text-[#0B1F3A]">
            Principal Dashboard
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            {data.schoolName} · {data.academicYear} · Fee Collection Intelligence
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500">
            Last updated: <strong className="font-medium text-[#0B1F3A]">{formatDateTime(data.lastUpdated)}</strong>
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label} className={`border-t-2 ${kpi.accent}`}>
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">{kpi.label}</span>
                  <Icon className="h-4 w-4 text-[#C9A96E]" />
                </div>
                <p className={`font-kpi mt-2 text-3xl font-semibold tabular-nums ${kpi.valueClass}`}>
                  {kpi.value}
                </p>
                <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">{kpi.sub}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Management Insight AI Commentary */}
      <Card className="border-[#C9A96E]/45 bg-gradient-to-r from-[#0B1F3A] to-[#112A4D] text-white">
        <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#C9A96E]/50 bg-[#07152B] text-[#C9A96E]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#C9A96E]">
                  Management Insight
                </h2>
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300">
                  AI Commentary
                </span>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-100">
                {data.managementInsight}
              </p>
            </div>
          </div>
          <Link to="/intelligence" className="shrink-0">
            <Button variant="gold" size="sm">
              Open Intelligence
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </CardContent>
      </Card>

      {/* Charts Row: Monthly Trend + Ageing Buckets */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Monthly Collection Trend</CardTitle>
              <CardDescription>Actual verified receipts vs monthly target ({data.academicYear})</CardDescription>
            </div>
            <Link to="/fee-overview" className="text-xs font-medium text-[#9A7838] hover:underline">
              Fee Overview →
            </Link>
          </CardHeader>
          <CardContent>
            {data.monthlyTrend.length === 0 ? (
              <EmptyState
                title="No payment receipts yet"
                description="Monthly collection trend appears once verified receipts are recorded."
              />
            ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.monthlyTrend} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="tealGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#14B8A6" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#14B8A6" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tickFormatter={(v) => formatINRCompact(v)}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    width={64}
                  />
                  <Tooltip
                    formatter={(val: number) => formatINR(val)}
                    contentStyle={{
                      borderRadius: '10px',
                      borderColor: '#C9A96E',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="target"
                    name="Monthly Target"
                    stroke="#C9A96E"
                    strokeDasharray="4 4"
                    fill="none"
                    strokeWidth={1.8}
                  />
                  <Area
                    type="monotone"
                    dataKey="collected"
                    name="Collected"
                    stroke="#14B8A6"
                    fill="url(#tealGrad)"
                    strokeWidth={2.2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            )}
          </CardContent>
        </Card>

        {/* Ageing Buckets Donut */}
        <Card>
          <CardHeader>
            <CardTitle>Outstanding Ageing Buckets</CardTitle>
            <CardDescription>Overdue distribution across 0–90+ days</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={data.ageingBuckets}
                    dataKey="amount"
                    nameKey="label"
                    innerRadius={48}
                    outerRadius={72}
                    paddingAngle={3}
                  >
                    {data.ageingBuckets.map((_, idx) => (
                      <Cell key={idx} fill={AGEING_COLORS[idx % AGEING_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val: number) => formatINR(val)} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-2 space-y-2">
              {data.ageingBuckets.map((b, idx) => (
                <div key={b.bucket} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: AGEING_COLORS[idx] }}
                    />
                    <span className="text-slate-600">{b.label}</span>
                  </div>
                  <div className="flex items-center gap-2 tabular-nums">
                    <span className="text-[11px] text-slate-400">{b.studentCount} std</span>
                    <span className="font-semibold text-[#0B1F3A]">{formatINRCompact(b.amount)}</span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Collection by Grade + Exceptions Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Collection by Grade</CardTitle>
            <CardDescription>Collected vs outstanding fee balances across grades</CardDescription>
          </CardHeader>
          <CardContent>
            {data.collectionByGrade.length === 0 ? (
              <EmptyState
                title="No grade data yet"
                description="Import student fee invoices via WF01 to view grade-wise breakdown."
              />
            ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.collectionByGrade} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="grade" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tickFormatter={(v) => formatINRCompact(v)}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    width={60}
                  />
                  <Tooltip formatter={(val: number) => formatINR(val)} />
                  <Bar dataKey="collected" name="Collected" fill="#0B1F3A" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="outstanding" name="Outstanding" fill="#C9A96E" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            )}
          </CardContent>
        </Card>

        {/* Exceptions Panel */}
        <Card>
          <CardHeader>
            <CardTitle>Exceptions &amp; Attention Queue</CardTitle>
            <CardDescription>
              {data.kpis.unresolvedExceptions ?? 0} unresolved reconciliation exception(s)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Link
              to={hasPermission(role, 'payments.reconcile') ? '/reconciliation?tab=possible' : '/students'}
              className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/60 p-3 transition-colors hover:bg-amber-50"
            >
              <div>
                <p className="text-xs font-semibold text-amber-950">Possible Matches</p>
                <p className="text-[11px] text-amber-700">Ambiguous credits awaiting review</p>
              </div>
              <Badge variant="amber" className="tabular-nums">
                {data.exceptions.possibleMatchesCount}
              </Badge>
            </Link>

            <Link
              to={hasPermission(role, 'payments.reconcile') ? '/reconciliation?tab=unmatched' : '/students'}
              className="flex items-center justify-between rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 transition-colors hover:border-[#C9A96E]"
            >
              <div>
                <p className="text-xs font-semibold text-[#0B1F3A]">Unmatched Transactions</p>
                <p className="text-[11px] text-slate-500">No student identifier found</p>
              </div>
              <Badge variant="default" className="tabular-nums">
                {data.exceptions.unmatchedCount}
              </Badge>
            </Link>

            <Link
              to={hasPermission(role, 'payments.reconcile') ? '/reconciliation?tab=duplicate' : '/students'}
              className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/50 p-3 transition-colors hover:bg-rose-50"
            >
              <div>
                <p className="text-xs font-semibold text-rose-950">Duplicate Bank References</p>
                <p className="text-[11px] text-rose-700">Blocked from double-posting</p>
              </div>
              <Badge variant="rose" className="tabular-nums">
                {data.exceptions.duplicateCount}
              </Badge>
            </Link>

            <Link
              to="/reminders"
              className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/50 p-3 transition-colors hover:bg-rose-50"
            >
              <div>
                <p className="text-xs font-semibold text-rose-950">Failed / Blocked Reminders</p>
                <p className="text-[11px] text-rose-700">Consent, phone, or gateway errors</p>
              </div>
              <Badge variant="rose" className="tabular-nums">
                {data.exceptions.failedRemindersCount + data.exceptions.blockedRemindersCount}
              </Badge>
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Recent Workflow Runs */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Recent Workflow Executions</CardTitle>
            <CardDescription>Live n8n automation log (WF01–WF07)</CardDescription>
          </div>
          <Link to="/workflows" className="text-xs font-medium text-[#9A7838] hover:underline">
            View Workflow Monitor →
          </Link>
        </CardHeader>
        <CardContent>
          {data.recentWorkflowRuns.length === 0 ? (
            <EmptyState
              title="No workflow executions yet"
              description="Run a fee import, bank reconciliation, analysis, or daily report to see live runs here."
            />
          ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-2.5 pr-4">Workflow</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 pr-4">Triggered By</th>
                  <th className="py-2.5 pr-4">Started</th>
                  <th className="py-2.5 pr-4">Duration</th>
                  <th className="py-2.5">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentWorkflowRuns.map((run) => (
                  <tr key={run.id} className="hover:bg-[#F5F7FA]/70">
                    <td className="py-3 pr-4 font-medium text-[#0B1F3A]">
                      <span className="mr-1.5 rounded bg-[#0B1F3A]/5 px-1.5 py-0.5 text-[10px] font-semibold text-[#0B1F3A]">
                        {run.workflowCode}
                      </span>
                      {run.workflowName}
                    </td>
                    <td className="py-3 pr-4">
                      {run.status === 'success' && (
                        <Badge variant="teal">
                          <CheckCircle2 className="h-3 w-3" /> Success
                        </Badge>
                      )}
                      {run.status === 'running' && (
                        <Badge variant="amber">
                          <Clock className="h-3 w-3 animate-spin" /> Running
                        </Badge>
                      )}
                      {(run.status === 'failed' || run.status === 'timed_out') && (
                        <Badge variant="rose">
                          <XCircle className="h-3 w-3" /> {run.status === 'timed_out' ? 'Timed out' : 'Failed'}
                        </Badge>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-slate-600">{run.triggeredBy}</td>
                    <td className="py-3 pr-4 tabular-nums text-slate-500">
                      {formatDateTime(run.startedAt)}
                    </td>
                    <td className="py-3 pr-4 tabular-nums text-slate-600">
                      {formatDurationMs(run.durationMs)}
                    </td>
                    <td className="py-3 text-slate-600">{run.summary}</td>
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
