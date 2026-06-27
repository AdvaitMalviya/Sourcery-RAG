import { apiRequest, apiBlob } from "@/lib/api";
import type {
  AskRequest,
  AskResponse,
  AnalyticsOverview,
  AuditLogsReport,
  CostReport,
  CurrentUser,
  DocumentPermissions,
  DocumentSummary,
  FailedQueriesReport,
  FeedbackCreate,
  FeedbackEntry,
  GroupDetail,
  GroupSummary,
  Rating,
  Role,
  SessionHistory,
  SessionSummary,
  TopDocument,
  TopQuestion,
  UploadResult,
  UsageTrendPoint,
  UserDirectoryEntry,
  Visibility,
} from "@/lib/types";

// ---------------- Auth ----------------

export const authApi = {
  register: (data: { username: string; email: string; password: string }) =>
    apiRequest<{ message: string }>("/auth/register", {
      method: "POST",
      body: data,
    }),

  login: (data: { email: string; password: string }) =>
    apiRequest<{ message: string }>("/auth/login", {
      method: "POST",
      body: data,
    }),

  logout: () => apiRequest<{ message: string }>("/auth/logout", { method: "POST" }),

  me: () => apiRequest<CurrentUser>("/auth/me"),

  listUsers: () => apiRequest<UserDirectoryEntry[]>("/auth/users"),

  setRole: (data: { user_id: string; role: Role }) =>
    apiRequest<{ message: string }>("/auth/set-role", {
      method: "POST",
      body: data,
    }),
};

// ---------------- Chat ----------------

export const chatApi = {
  ask: (data: AskRequest, signal?: AbortSignal) =>
    apiRequest<AskResponse>("/chat/ask", {
      method: "POST",
      body: data,
      signal,
    }),

  session: (sessionId: string) =>
    apiRequest<SessionHistory>(`/chat/sessions/${encodeURIComponent(sessionId)}`),

  listSessions: () => apiRequest<SessionSummary[]>("/chat/sessions"),

  deleteSession: (sessionId: string) =>
    apiRequest<{ message: string }>(
      `/chat/sessions/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" }
    ),

  exportPdf: (sessionId: string) =>
    apiBlob(`/chat/export/${encodeURIComponent(sessionId)}`),
};

// ---------------- Feedback ----------------

export const feedbackApi = {
  submit: (data: FeedbackCreate) =>
    apiRequest<{ _id: string; status: string }>("/feedback", {
      method: "POST",
      body: data,
    }),

  list: (rating?: Rating) =>
    apiRequest<FeedbackEntry[]>("/feedback", { query: { rating } }),
};

// convenience
export const submitRating = (
  sessionId: string,
  rating: Rating,
  messageIndex?: number,
  comment?: string
) =>
  feedbackApi.submit({
    session_id: sessionId,
    rating,
    message_index: messageIndex ?? null,
    comment: comment ?? null,
  });

// ---------------- Documents ----------------

export const documentsApi = {
  list: () => apiRequest<DocumentSummary[]>("/documents"),

  upload: (
    files: File[],
    opts: {
      visibility: Visibility;
      allowed_users: string[];
      allowed_groups: string[];
    }
  ) => {
    const form = new FormData();
    const multiple = files.length > 1;
    for (const f of files) form.append(multiple ? "files" : "file", f);
    form.append("visibility", opts.visibility);
    for (const u of opts.allowed_users) form.append("allowed_users", u);
    for (const g of opts.allowed_groups) form.append("allowed_groups", g);
    const path = multiple ? "/documents/upload-multiple" : "/documents/upload";
    return apiRequest<UploadResult | { results: UploadResult[] }>(path, {
      method: "POST",
      body: form,
    });
  },

  remove: (documentId: string) =>
    apiRequest<{ message: string; chunks_removed: number }>(
      `/documents/${encodeURIComponent(documentId)}`,
      { method: "DELETE" }
    ),

  getPermissions: (documentId: string) =>
    apiRequest<DocumentPermissions>(
      `/documents/${encodeURIComponent(documentId)}/permissions`
    ),

  setPermissions: (
    documentId: string,
    data: {
      visibility: Visibility;
      allowed_users: string[];
      allowed_groups: string[];
    }
  ) =>
    apiRequest<{ message: string; document_id: string }>(
      `/documents/${encodeURIComponent(documentId)}/permissions`,
      { method: "PATCH", body: data }
    ),
};

// ---------------- Groups ----------------

export const groupsApi = {
  list: () => apiRequest<GroupSummary[]>("/groups"),

  create: (name: string) =>
    apiRequest<{ group_id: string; name: string }>("/groups", {
      method: "POST",
      body: { name },
    }),

  get: (groupId: string) =>
    apiRequest<GroupDetail>(`/groups/${encodeURIComponent(groupId)}`),

  addMember: (groupId: string, userId: string) =>
    apiRequest<{ message: string }>(
      `/groups/${encodeURIComponent(groupId)}/members`,
      { method: "POST", body: { user_id: userId } }
    ),

  removeMember: (groupId: string, userId: string) =>
    apiRequest<{ message: string }>(
      `/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`,
      { method: "DELETE" }
    ),

  remove: (groupId: string) =>
    apiRequest<{ message: string }>(`/groups/${encodeURIComponent(groupId)}`, {
      method: "DELETE",
    }),
};

// ---------------- Analytics ----------------

export const analyticsApi = {
  overview: (days: number) =>
    apiRequest<AnalyticsOverview>("/analytics/overview", { query: { days } }),

  cost: (days: number) =>
    apiRequest<CostReport>("/analytics/cost", { query: { days } }),

  usageTrends: (days: number, granularity: "day" | "week") =>
    apiRequest<UsageTrendPoint[]>("/analytics/usage-trends", {
      query: { days, granularity },
    }),

  topQuestions: (params: {
    days: number;
    limit: number;
    cluster?: boolean;
    similarity_threshold?: number;
  }) => apiRequest<TopQuestion[]>("/analytics/top-questions", { query: params }),

  topDocuments: (days: number, limit: number) =>
    apiRequest<TopDocument[]>("/analytics/top-documents", {
      query: { days, limit },
    }),

  failedQueries: (days: number, limit: number) =>
    apiRequest<FailedQueriesReport>("/analytics/failed-queries", {
      query: { days, limit },
    }),

  auditLogs: (params: {
    days: number;
    action?: string;
    actor_id?: string;
    limit: number;
    skip: number;
  }) => apiRequest<AuditLogsReport>("/analytics/audit-logs", { query: params }),
};
