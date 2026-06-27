import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  MessagesSquare,
  Users,
  Timer,
  AlertTriangle,
  ThumbsUp,
  Coins,
  Lock,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import { analyticsApi } from "@/api";
import { PageHeader } from "@/components/PageHeader";
import { StatCard } from "@/components/StatCard";
import { RangeSelect } from "@/components/RangeSelect";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState } from "@/components/ui/ErrorState";
import { formatNumber, formatUSD } from "@/lib/utils";

export function DashboardPage() {
  const [days, setDays] = useState(30);

  const overview = useQuery({
    queryKey: ["analytics", "overview", days],
    queryFn: () => analyticsApi.overview(days),
  });
  const cost = useQuery({
    queryKey: ["analytics", "cost", days],
    queryFn: () => analyticsApi.cost(days),
  });
  const trends = useQuery({
    queryKey: ["analytics", "trends", days],
    queryFn: () => analyticsApi.usageTrends(days, "day"),
  });

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description="System health and usage at a glance"
        actions={<RangeSelect value={days} onChange={setDays} />}
      />

      <div className="space-y-6 p-6">
        {overview.isError ? (
          <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
        ) : overview.isLoading || !overview.data ? (
          <CardsSkeleton />
        ) : (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard
              label="Total chats"
              value={formatNumber(overview.data.total_chats)}
              icon={MessagesSquare}
            />
            <StatCard
              label="Active users"
              value={formatNumber(overview.data.active_users)}
              icon={Users}
              tone="green"
            />
            <StatCard
              label="Avg latency"
              value={
                overview.data.avg_latency_ms != null
                  ? `${formatNumber(Math.round(overview.data.avg_latency_ms))} ms`
                  : "—"
              }
              icon={Timer}
              tone="amber"
            />
            <StatCard
              label="Errors"
              value={formatNumber(overview.data.errors)}
              icon={AlertTriangle}
              tone={overview.data.errors > 0 ? "red" : "slate"}
            />
            <StatCard
              label="Positive feedback"
              value={
                overview.data.feedback.positive_ratio != null
                  ? `${Math.round(overview.data.feedback.positive_ratio * 100)}%`
                  : "—"
              }
              hint={`${overview.data.feedback.up}↑ / ${overview.data.feedback.down}↓`}
              icon={ThumbsUp}
              tone="green"
            />
            <StatCard
              label="Spend (window)"
              value={formatUSD(cost.data?.total_cost_usd ?? 0, 2)}
              hint={`All-time ${formatUSD(cost.data?.all_time_cost_usd ?? 0, 2)}`}
              icon={Coins}
            />
            <StatCard
              label="Access denied"
              value={formatNumber(overview.data.no_access)}
              icon={Lock}
              tone="slate"
            />
          </div>
        )}

        {/* Usage trend */}
        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-700">Usage trend</h2>
            <span className="text-xs text-slate-400">Chats per day</span>
          </div>
          {trends.isLoading ? (
            <div className="flex h-64 items-center justify-center">
              <Spinner />
            </div>
          ) : trends.isError ? (
            <ErrorState error={trends.error} onRetry={() => trends.refetch()} />
          ) : !trends.data || trends.data.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-sm text-slate-400">
              No activity in this window.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <AreaChart
                data={trends.data.map((p) => ({
                  ...p,
                  label: new Date(p.period).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  }),
                }))}
                margin={{ top: 4, right: 8, left: -16, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="chats" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#3563ff" stopOpacity={0.3} />
                    <stop offset="100%" stopColor="#3563ff" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: "#94a3b8" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "#94a3b8" }}
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: "1px solid #e2e8f0",
                    fontSize: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="chats"
                  stroke="#3563ff"
                  strokeWidth={2}
                  fill="url(#chats)"
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
}

function CardsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {Array.from({ length: 7 }).map((_, i) => (
        <div key={i} className="card h-20 animate-pulse bg-slate-100/60" />
      ))}
    </div>
  );
}
