import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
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
  Bus,
  CheckCircle2,
  Loader2,
  PackageOpen,
  Play,
  ReceiptIndianRupee,
  RefreshCw,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import { operationsApi } from '@/api/operationsApi';
import { useDashboardRealtime } from '@/hooks/useDashboardRealtime';
import { useWorkflowRunTracker } from '@/hooks/useWorkflowRunTracker';
import {
  formatDateTime,
  formatINR,
  formatINRCompact,
  toPaise,
} from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { PageSkeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';

const AGEING_COLORS = ['#14B8A6', '#C9A96E', '#F59E0B', '#E11D48'];

export function DashboardPage() {
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();
  const [wf06RunId, setWf06RunId] = useState<string | null>(null);

  useDashboardRealtime(schoolId);

  const wf06Tracker = useWorkflowRunTracker(wf06RunId, {
    onSuccess: () => setWf06RunId(null),
    onError: () => setWf06RunId(null),
  });

  const wf06Mutation = useMutation({
    mutationFn: () =>
      operationsApi.triggerWf06Sweep(
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setWf06RunId(res.runId);
      toast({
        variant: 'info',
        title: 'Daily Sweep Started (WF06)',
        description: `Generating ageing buckets, fleet expiry checks & executive digest (${res.batchId})...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Could Not Trigger WF06',
        description: err instanceof Error ? err.message : 'Trigger failed.',
      });
    },
  });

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

  const { data: cmdMetrics } = useQuery({
    queryKey: ['command-center', schoolId],
    queryFn: () => operationsApi.getCommandCenterMetrics(schoolId),
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
              Executive Command Center
            </h1>
            <p className="text-xs text-slate-500">Loading school operations intelligence...</p>
          </div>
        </div>
        <PageSkeleton />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <ErrorState
        title="Could not load Executive Command Dashboard"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  }

  const totalDemand = cmdMetrics?.totalDemand ?? data.kpis.totalDemand;
  const totalCollected = cmdMetrics?.totalCollected ?? data.kpis.totalCollected;
  const overdueBalance = cmdMetrics?.overdueBalance ?? data.kpis.totalOutstanding;
  const ageing = cmdMetrics?.ageingBreakdown ?? {
    d1_30: data.ageingBuckets[0]?.amount ?? 0,
    d31_60: data.ageingBuckets[1]?.amount ?? 0,
    d61_90: data.ageingBuckets[2]?.amount ?? 0,
    d90Plus: data.ageingBuckets[3]?.amount ?? 0,
  };
  const ageingTotalP = Math.max(
    1,
    toPaise(ageing.d1_30) + toPaise(ageing.d31_60) + toPaise(ageing.d61_90) + toPaise(ageing.d90Plus)
  );
  const pct = (val: number) => Math.round((toPaise(val) / ageingTotalP) * 100);

  const openVendorPayables = cmdMetrics?.openVendorPayables ?? 0;
  const openVendorCount = cmdMetrics?.openVendorInvoicesCount ?? 0;
  const lowStockCount = cmdMetrics?.lowStockItemsCount ?? 0;
  const fleetAvail = cmdMetrics?.fleetAvailableCount ?? 0;
  const fleetTotal = cmdMetrics?.fleetTotalCount ?? 0;

  const digestBullets =
    cmdMetrics?.digestBullets && cmdMetrics.digestBullets.length > 0
      ? cmdMetrics.digestBullets
      : [data.managementInsight];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold tracking-tight text-[#0B1F3A]">
            Executive Command Dashboard
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            {data.schoolName} · {data.academicYear} · Finance, Payables, Inventory &amp; Fleet Operations
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-xs text-slate-500">
            Updated:{' '}
            <strong className="font-medium text-[#0B1F3A]">
              {formatDateTime(cmdMetrics?.lastWf06RunAt ?? data.lastUpdated)}
            </strong>
          </span>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* 6 Enterprise KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Card className="border-t-2 border-t-[#0B1F3A]">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Total Fee Demand</span>
              <Wallet className="h-4 w-4 text-[#0B1F3A]" />
            </div>
            <p className="font-kpi mt-2 text-2xl font-semibold tabular-nums text-[#0B1F3A]">
              {formatINR(totalDemand)}
            </p>
            <p className="mt-1.5 text-[11px] text-slate-500">
              Billed across {data.academicYear} ·{' '}
              <Link to="/fees" className="font-medium text-[#9A7838] hover:underline">
                Open Fee Ledger →
              </Link>
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-[#14B8A6]">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Collected Amount</span>
              <CheckCircle2 className="h-4 w-4 text-[#14B8A6]" />
            </div>
            <p className="font-kpi mt-2 text-2xl font-semibold tabular-nums text-[#0F766E]">
              {formatINR(totalCollected)}
            </p>
            <p className="mt-1.5 text-[11px] text-slate-500">
              {totalDemand > 0 ? ((totalCollected / totalDemand) * 100).toFixed(1) : '0.0'}% realization against demand
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-[#C9A96E]">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Overdue Balance</span>
              <AlertTriangle className="h-4 w-4 text-[#C9A96E]" />
            </div>
            <p className="font-kpi mt-2 text-2xl font-semibold tabular-nums text-[#9A7838]">
              {formatINR(overdueBalance)}
            </p>
            {/* 1-30 / 31-60 / 61-90 / 90+ Ageing Breakdown Bar */}
            <div className="mt-2.5">
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  style={{ width: `${pct(ageing.d1_30)}%` }}
                  className="bg-teal-500"
                  title={`1-30d: ${formatINR(ageing.d1_30)}`}
                />
                <div
                  style={{ width: `${pct(ageing.d31_60)}%` }}
                  className="bg-[#C9A96E]"
                  title={`31-60d: ${formatINR(ageing.d31_60)}`}
                />
                <div
                  style={{ width: `${pct(ageing.d61_90)}%` }}
                  className="bg-amber-500"
                  title={`61-90d: ${formatINR(ageing.d61_90)}`}
                />
                <div
                  style={{ width: `${pct(ageing.d90Plus)}%` }}
                  className="bg-rose-600"
                  title={`90+d: ${formatINR(ageing.d90Plus)}`}
                />
              </div>
              <div className="mt-1.5 grid grid-cols-4 gap-1 text-[10px] tabular-nums text-slate-500">
                <span>1–30: {formatINRCompact(ageing.d1_30)}</span>
                <span>31–60: {formatINRCompact(ageing.d31_60)}</span>
                <span>61–90: {formatINRCompact(ageing.d61_90)}</span>
                <span className="font-medium text-rose-700">90+: {formatINRCompact(ageing.d90Plus)}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-amber-500">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Open Vendor Payables</span>
              <ReceiptIndianRupee className="h-4 w-4 text-amber-600" />
            </div>
            <p className="font-kpi mt-2 text-2xl font-semibold tabular-nums text-[#0B1F3A]">
              {formatINR(openVendorPayables)}
            </p>
            <p className="mt-1.5 text-[11px] text-slate-500">
              {openVendorCount} pending/approved bills ·{' '}
              <Link to="/vendor-payables" className="font-medium text-[#9A7838] hover:underline">
                3-Way Match →
              </Link>
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-rose-500">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Low-Stock Items Count</span>
              <PackageOpen className="h-4 w-4 text-rose-600" />
            </div>
            <p className="font-kpi mt-2 text-2xl font-semibold tabular-nums text-rose-700">
              {lowStockCount}
            </p>
            <p className="mt-1.5 text-[11px] text-slate-500">
              Below reorder threshold ·{' '}
              <Link to="/procurement-inventory" className="font-medium text-[#9A7838] hover:underline">
                Procurement &amp; Stock →
              </Link>
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-[#0F766E]">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Fleet Readiness</span>
              <Bus className="h-4 w-4 text-[#0F766E]" />
            </div>
            <p className="font-kpi mt-2 text-2xl font-semibold tabular-nums text-[#0B1F3A]">
              {fleetAvail} / {fleetTotal}
            </p>
            <p className="mt-1.5 text-[11px] text-slate-500">
              Available vehicles on active routes ·{' '}
              <Link to="/transport" className="font-medium text-[#9A7838] hover:underline">
                Fleet Compliance →
              </Link>
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Today's Executive Digest Card (Latest WF06 Run) */}
      <Card className="border-[#C9A96E]/45 bg-gradient-to-r from-[#0B1F3A] to-[#112A4D] text-white">
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#C9A96E]/50 bg-[#07152B] text-[#C9A96E]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#C9A96E]">
                  Today&apos;s Executive Digest (WF06)
                </h2>
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300">
                  {cmdMetrics?.lastWf06RunAt
                    ? `Latest sweep: ${formatDateTime(cmdMetrics.lastWf06RunAt)}`
                    : 'Live Summary'}
                </span>
              </div>
              <ul className="space-y-1.5 text-xs leading-relaxed text-slate-100 sm:text-sm">
                {digestBullets.slice(0, 3).map((bullet, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#C9A96E]" />
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <Button
            variant="gold"
            size="sm"
            className="shrink-0"
            disabled={wf06Mutation.isPending || wf06Tracker.isTracking}
            onClick={() => wf06Mutation.mutate()}
          >
            {wf06Mutation.isPending || wf06Tracker.isTracking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {wf06Tracker.isTracking ? `Running (${wf06Tracker.elapsedSeconds}s)` : 'Run WF06 Sweep'}
          </Button>
        </CardContent>
      </Card>

      {/* Charts Row: Monthly Trend + Ageing Buckets */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Monthly Collection Trend</CardTitle>
              <CardDescription>
                Actual verified receipts vs monthly target ({data.academicYear})
              </CardDescription>
            </div>
            <Link to="/fee-overview" className="text-xs font-medium text-[#9A7838] hover:underline">
              Fee Analytics →
            </Link>
          </CardHeader>
          <CardContent>
            {data.monthlyTrend.length === 0 ? (
              <EmptyState
                title="No payment receipts yet"
                description="Monthly collection trend appears once verified receipts are recorded."
              />
            ) : data.monthlyTrend.length === 1 ? (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.monthlyTrend} margin={{ top: 10, right: 12, left: 0, bottom: 0 }} barSize={44}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <YAxis
                      tickFormatter={(v) => formatINRCompact(v)}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      tickLine={false}
                      width={72}
                    />
                    <Tooltip
                      formatter={(val: number) => formatINR(val)}
                      contentStyle={{
                        borderRadius: '10px',
                        borderColor: '#C9A96E',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="target" name="Monthly Target" fill="#C9A96E" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="collected" name="Collected" fill="#14B8A6" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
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
                      width={72}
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
                      dot={{ r: 3.5, strokeWidth: 1.5, fill: '#FFFFFF' }}
                      activeDot={{ r: 5 }}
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
                    <span className="font-semibold text-[#0B1F3A]">{formatINR(b.amount)}</span>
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
                      width={72}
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
              to={hasPermission(role, 'payments.reconcile') ? '/reconciliation?tab=possible' : '/fees'}
              className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/60 p-3 transition-colors hover:bg-amber-50"
            >
              <div>
                <p className="text-xs font-semibold text-amber-950">Possible Matches</p>
                <p className="text-[11px] text-amber-700">AI-flagged credits awaiting review</p>
              </div>
              <Badge variant="amber" className="tabular-nums">
                {data.exceptions.possibleMatchesCount}
              </Badge>
            </Link>

            <Link
              to={hasPermission(role, 'payments.reconcile') ? '/reconciliation?tab=unmatched' : '/fees'}
              className="flex items-center justify-between rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 transition-colors hover:border-[#C9A96E]"
            >
              <div>
                <p className="text-xs font-semibold text-[#0B1F3A]">Unmatched Bank Txns</p>
                <p className="text-[11px] text-slate-500">Requires manual student assignment</p>
              </div>
              <Badge variant="default" className="tabular-nums">
                {data.exceptions.unmatchedCount}
              </Badge>
            </Link>

            <Link
              to="/vendor-payables"
              className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/50 p-3 transition-colors hover:bg-rose-50"
            >
              <div>
                <p className="text-xs font-semibold text-rose-950">Open Vendor Payables</p>
                <p className="text-[11px] text-rose-700">3-way match &amp; OCR queue</p>
              </div>
              <Badge variant="rose" className="tabular-nums">
                {openVendorCount}
              </Badge>
            </Link>

            <Link
              to="/procurement-inventory"
              className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/40 p-3 transition-colors hover:bg-amber-50"
            >
              <div>
                <p className="text-xs font-semibold text-amber-950">Low Stock Items</p>
                <p className="text-[11px] text-amber-700">Items at or below reorder level</p>
              </div>
              <Badge variant="amber" className="tabular-nums">
                {lowStockCount}
              </Badge>
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
