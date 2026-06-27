import { useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ScrollText } from "lucide-react";
import { analyticsApi } from "@/api";
import { PageHeader } from "@/components/PageHeader";
import { RangeSelect } from "@/components/RangeSelect";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Input";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { formatDateTime } from "@/lib/utils";

const ACTIONS = [
  "chat",
  "document_upload",
  "document_delete",
  "permission_change",
  "group_change",
  "role_change",
  "register",
  "login",
  "login_failed",
  "logout",
  "feedback",
];

const PAGE_SIZE = 25;

export function AuditLogsPage() {
  const [days, setDays] = useState(30);
  const [action, setAction] = useState("");
  const [actorId, setActorId] = useState("");
  const [page, setPage] = useState(0);

  const logs = useQuery({
    queryKey: ["audit", days, action, actorId, page],
    queryFn: () =>
      analyticsApi.auditLogs({
        days,
        action: action || undefined,
        actor_id: actorId || undefined,
        limit: PAGE_SIZE,
        skip: page * PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  });

  const total = logs.data?.total ?? 0;
  const maxPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);

  const resetTo = (fn: () => void) => {
    fn();
    setPage(0);
  };

  return (
    <div>
      <PageHeader
        title="Audit Logs"
        description="A tamper-evident trail of every sensitive action"
        actions={<RangeSelect value={days} onChange={(d) => resetTo(() => setDays(d))} />}
      />

      <div className="space-y-4 p-6">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-48">
            <Select
              label="Action"
              value={action}
              onChange={(e) => resetTo(() => setAction(e.target.value))}
            >
              <option value="">All actions</option>
              {ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-64">
            <label className="label">Actor ID</label>
            <input
              value={actorId}
              onChange={(e) => resetTo(() => setActorId(e.target.value))}
              placeholder="Filter by user id…"
              className="input"
            />
          </div>
        </div>

        {logs.isLoading && !logs.data ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : logs.isError ? (
          <ErrorState error={logs.error} onRetry={() => logs.refetch()} />
        ) : !logs.data || logs.data.logs.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title="No matching events"
            description="Try widening the time range or clearing filters."
          />
        ) : (
          <>
            <div className="card overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3 font-medium">Time</th>
                    <th className="px-4 py-3 font-medium">Action</th>
                    <th className="px-4 py-3 font-medium">Actor</th>
                    <th className="px-4 py-3 font-medium">Target</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {logs.data.logs.map((log, i) => (
                    <tr key={i} className="align-top hover:bg-slate-50/60">
                      <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                        {formatDateTime(log.timestamp)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone="brand">{log.action}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col">
                          <span className="font-mono text-xs text-slate-600">
                            {log.actor_id ?? "—"}
                          </span>
                          {log.actor_role && (
                            <span className="text-xs text-slate-400">
                              {log.actor_role}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {log.target_type ? (
                          <span>
                            {log.target_type}
                            <span className="block font-mono text-slate-400">
                              {log.target_id}
                            </span>
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {log.status === "failure" ? (
                          <Badge tone="red">failure</Badge>
                        ) : (
                          <Badge tone="green">success</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between text-sm text-slate-500">
              <span>
                {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of{" "}
                {total}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  <ChevronLeft className="h-4 w-4" /> Prev
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= maxPage}
                  onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
                >
                  Next <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
