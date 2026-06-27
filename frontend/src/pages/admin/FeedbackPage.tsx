import { useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { ThumbsUp, ThumbsDown, MessageSquare } from "lucide-react";
import { feedbackApi } from "@/api";
import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Select } from "@/components/ui/Input";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { formatDateTime } from "@/lib/utils";
import type { Rating } from "@/lib/types";

export function FeedbackPage() {
  const [rating, setRating] = useState<"" | Rating>("");

  const feedback = useQuery({
    queryKey: ["feedback", rating],
    queryFn: () => feedbackApi.list(rating || undefined),
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <PageHeader
        title="Feedback"
        description="What users thought of the assistant's answers"
        actions={
          <div className="w-44">
            <Select value={rating} onChange={(e) => setRating(e.target.value as "" | Rating)}>
              <option value="">All ratings</option>
              <option value="up">👍 Helpful</option>
              <option value="down">👎 Not helpful</option>
            </Select>
          </div>
        }
      />

      <div className="space-y-4 p-6">
        {feedback.isLoading && !feedback.data ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : feedback.isError ? (
          <ErrorState error={feedback.error} onRetry={() => feedback.refetch()} />
        ) : !feedback.data || feedback.data.length === 0 ? (
          <EmptyState
            icon={MessageSquare}
            title="No feedback yet"
            description="Ratings and comments from the chat will show up here."
          />
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3 font-medium">Time</th>
                  <th className="px-4 py-3 font-medium">Rating</th>
                  <th className="px-4 py-3 font-medium">Comment</th>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Session</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {feedback.data.map((f) => (
                  <tr key={f._id} className="align-top hover:bg-slate-50/60">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                      {formatDateTime(f.created_at)}
                    </td>
                    <td className="px-4 py-3">
                      {f.rating === "up" ? (
                        <Badge tone="green">
                          <ThumbsUp className="h-3 w-3" /> Helpful
                        </Badge>
                      ) : (
                        <Badge tone="red">
                          <ThumbsDown className="h-3 w-3" /> Not helpful
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {f.comment ? (
                        <span className="line-clamp-3">{f.comment}</span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">
                      {f.user_id}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-400">
                      {f.session_id}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
