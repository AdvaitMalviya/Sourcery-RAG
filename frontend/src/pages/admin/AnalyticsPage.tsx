import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import {
  Coins,
  MessageSquareText,
  FileBarChart,
  AlertTriangle,
  Layers,
} from "lucide-react";
import { analyticsApi } from "@/api";
import { PageHeader } from "@/components/PageHeader";
import { RangeSelect } from "@/components/RangeSelect";
import { StatCard } from "@/components/StatCard";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState } from "@/components/ui/ErrorState";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { formatNumber, formatUSD, formatDateTime } from "@/lib/utils";

export function AnalyticsPage() {
  const [days, setDays] = useState(30);
  const [cluster, setCluster] = useState(false);

  const cost = useQuery({
    queryKey: ["analytics", "cost", days],
    queryFn: () => analyticsApi.cost(days),
  });
  const topQuestions = useQuery({
    queryKey: ["analytics", "top-questions", days, cluster],
    queryFn: () =>
      analyticsApi.topQuestions({ days, limit: 12, cluster }),
  });
  const topDocs = useQuery({
    queryKey: ["analytics", "top-documents", days],
    queryFn: () => analyticsApi.topDocuments(days, 10),
  });
  const failed = useQuery({
    queryKey: ["analytics", "failed", days],
    queryFn: () => analyticsApi.failedQueries(days, 15),
  });

  const chatBucket = cost.data?.by_action?.chat;
  const uploadBucket = cost.data?.by_action?.document_upload;

  return (
    <div>
      <PageHeader
        title="Analytics"
        description="Spend, demand, and quality signals across the system"
        actions={<RangeSelect value={days} onChange={setDays} />}
      />

      <div className="space-y-6 p-6">
        {/* Cost cards */}
        {cost.isError ? (
          <ErrorState error={cost.error} onRetry={() => cost.refetch()} />
        ) : (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard
              label="Spend (window)"
              value={formatUSD(cost.data?.total_cost_usd ?? 0, 2)}
              icon={Coins}
            />
            <StatCard
              label="All-time spend"
              value={formatUSD(cost.data?.all_time_cost_usd ?? 0, 2)}
              icon={Coins}
              tone="slate"
            />
            <StatCard
              label="Chat cost"
              value={formatUSD(chatBucket?.cost_usd ?? 0, 2)}
              hint={`${formatNumber(chatBucket?.count ?? 0)} queries · ${formatNumber(
                chatBucket?.tokens ?? 0
              )} tokens`}
              icon={MessageSquareText}
              tone="green"
            />
            <StatCard
              label="Upload cost"
              value={formatUSD(uploadBucket?.cost_usd ?? 0, 2)}
              hint={`${formatNumber(uploadBucket?.count ?? 0)} uploads · ${formatNumber(
                uploadBucket?.tokens ?? 0
              )} tokens`}
              icon={FileBarChart}
              tone="amber"
            />
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Top questions */}
          <div className="card flex flex-col p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-700">
                Top questions
              </h2>
              <button
                onClick={() => setCluster((c) => !c)}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                  cluster
                    ? "bg-brand-50 text-brand-700"
                    : "text-slate-500 hover:bg-slate-100"
                }`}
                title="Group semantically similar questions together"
              >
                <Layers className="h-3.5 w-3.5" />
                Cluster similar
              </button>
            </div>
            {topQuestions.isLoading ? (
              <CenterSpin />
            ) : topQuestions.isError ? (
              <ErrorState
                error={topQuestions.error}
                onRetry={() => topQuestions.refetch()}
              />
            ) : !topQuestions.data || topQuestions.data.length === 0 ? (
              <EmptyState title="No questions yet" />
            ) : (
              <ol className="space-y-2">
                {topQuestions.data.map((q, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50"
                  >
                    <span className="mt-0.5 text-xs font-semibold text-slate-300">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-700">{q.query}</p>
                      {q.variants && q.variants.length > 1 && (
                        <p className="text-xs text-slate-400">
                          +{q.variants.length - 1} similar
                        </p>
                      )}
                    </div>
                    <Badge tone="brand">{q.count}</Badge>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {/* Top documents */}
          <div className="card flex flex-col p-5">
            <h2 className="mb-4 text-sm font-semibold text-slate-700">
              Most retrieved documents
            </h2>
            {topDocs.isLoading ? (
              <CenterSpin />
            ) : topDocs.isError ? (
              <ErrorState error={topDocs.error} onRetry={() => topDocs.refetch()} />
            ) : !topDocs.data || topDocs.data.length === 0 ? (
              <EmptyState title="No retrievals yet" />
            ) : (
              <ResponsiveContainer width="100%" height={Math.max(240, topDocs.data.length * 34)}>
                <BarChart
                  layout="vertical"
                  data={topDocs.data.map((d) => ({
                    name: d.file_name ?? d.document_id.slice(0, 8),
                    retrievals: d.retrievals,
                  }))}
                  margin={{ left: 8, right: 16, top: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11, fill: "#94a3b8" }}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={120}
                    tick={{ fontSize: 11, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: "1px solid #e2e8f0",
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="retrievals"
                    fill="#3563ff"
                    radius={[0, 4, 4, 0]}
                    barSize={16}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Failed queries */}
        <div className="card p-5">
          <div className="mb-4 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-red-500" />
            <h2 className="text-sm font-semibold text-slate-700">
              Failed queries
            </h2>
            {failed.data && (
              <Badge tone={failed.data.total > 0 ? "red" : "slate"}>
                {failed.data.total} total
              </Badge>
            )}
          </div>
          {failed.isLoading ? (
            <CenterSpin />
          ) : failed.isError ? (
            <ErrorState error={failed.error} onRetry={() => failed.refetch()} />
          ) : !failed.data || failed.data.recent.length === 0 ? (
            <EmptyState title="No failures 🎉" description="Nothing errored in this window." />
          ) : (
            <div className="space-y-2">
              {failed.data.recent.map((f, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-red-100 bg-red-50/40 px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-medium text-slate-700">
                      {f.query || "(no query captured)"}
                    </p>
                    <span className="shrink-0 text-xs text-slate-400">
                      {formatDateTime(f.timestamp)}
                    </span>
                  </div>
                  {f.error && (
                    <p className="mt-0.5 truncate text-xs text-red-500">
                      {f.error}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CenterSpin() {
  return (
    <div className="flex h-40 items-center justify-center">
      <Spinner />
    </div>
  );
}
