import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '@/api/endpoints';
import { useDashboardRealtime } from '@/hooks/useDashboardRealtime';
import { formatINR, formatINRCompact } from '@/lib/formatters';
import { useAppStore } from '@/store/appStore';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { PageSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';

export function FeeOverviewPage() {
  const { schoolId } = useAppStore();
  useDashboardRealtime(schoolId);
  const [view, setView] = useState<'category' | 'grade'>('category');
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['dashboard', schoolId],
    queryFn: () => api.getDashboardSummary(schoolId),
  });

  if (isLoading) return <PageSkeleton />;
  if (isError || !data) {
    return (
      <ErrorState
        title="Unable to load Fee Overview"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  }

  const rows =
    view === 'category'
      ? data.collectionByCategory.map((c) => ({
          label: c.category,
          demand: c.demand,
          collected: c.collected,
          outstanding: c.outstanding,
          rate: c.collectionRate,
        }))
      : data.collectionByGrade.map((g) => ({
          label: g.grade,
          demand: g.demand,
          collected: g.collected,
          outstanding: g.outstanding,
          rate: g.demand > 0 ? Number(((g.collected / g.demand) * 100).toFixed(1)) : 0,
        }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">Fee Overview</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            {data.schoolName} · {data.academicYear} · Demand vs collected vs outstanding breakdown by fee category and grade
          </p>
        </div>

        <Tabs value={view} onValueChange={(v) => setView(v as 'category' | 'grade')}>
          <TabsList>
            <TabsTrigger value="category">By Fee Category</TabsTrigger>
            <TabsTrigger value="grade">By Grade</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Total Demand</p>
            <p className="font-kpi mt-1 text-2xl font-semibold tabular-nums text-[#0B1F3A]">
              {formatINR(data.kpis.totalDemand)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Total Collected</p>
            <p className="font-kpi mt-1 text-2xl font-semibold tabular-nums text-[#0F766E]">
              {formatINR(data.kpis.totalCollected)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Total Outstanding</p>
            <p className="font-kpi mt-1 text-2xl font-semibold tabular-nums text-[#9A7838]">
              {formatINR(data.kpis.totalOutstanding)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Comparison Chart */}
      <Card>
        <CardHeader>
          <CardTitle>
            {view === 'category' ? 'Fee Category Comparison' : 'Grade-Wise Fee Comparison'}
          </CardTitle>
          <CardDescription>
            Grouped comparison of total demand, verified collections, and pending dues
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <EmptyState
              title="No fee breakdown available"
              description="Import student fee invoices via WF01 to view category and grade summaries."
            />
          ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => formatINRCompact(v)}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  width={64}
                />
                <Tooltip formatter={(val: number) => formatINR(val)} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="demand" name="Total Demand" fill="#0B1F3A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="collected" name="Collected" fill="#14B8A6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="outstanding" name="Outstanding" fill="#C9A96E" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          )}
        </CardContent>
      </Card>

      {/* Detailed Summary Table */}
      <Card>
        <CardHeader>
          <CardTitle>Detailed Breakdown Table</CardTitle>
          <CardDescription>All figures in Indian Rupees (INR)</CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <EmptyState
              title="No breakdown rows"
              description="No fee records match the selected view."
            />
          ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-3 pr-4">{view === 'category' ? 'Fee Category' : 'Grade'}</th>
                  <th className="py-3 pr-4 text-right">Demand</th>
                  <th className="py-3 pr-4 text-right">Collected</th>
                  <th className="py-3 pr-4 text-right">Outstanding</th>
                  <th className="py-3 text-right">Collection %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.label} className="hover:bg-[#F5F7FA]">
                    <td className="py-3 pr-4 font-semibold text-[#0B1F3A]">{r.label}</td>
                    <td className="py-3 pr-4 text-right tabular-nums text-slate-700">
                      {formatINR(r.demand)}
                    </td>
                    <td className="py-3 pr-4 text-right tabular-nums font-medium text-[#0F766E]">
                      {formatINR(r.collected)}
                    </td>
                    <td className="py-3 pr-4 text-right tabular-nums font-medium text-[#9A7838]">
                      {formatINR(r.outstanding)}
                    </td>
                    <td className="py-3 text-right tabular-nums">
                      <Badge variant={r.rate >= 80 ? 'teal' : r.rate >= 70 ? 'gold' : 'rose'}>
                        {r.rate.toFixed(1)}%
                      </Badge>
                    </td>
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
