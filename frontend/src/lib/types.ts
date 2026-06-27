// TypeScript mirrors of the FastAPI response/request models. Keeping these in
// one place means the whole app speaks the backend's exact shapes.

export type Role = "admin" | "user";

export interface CurrentUser {
  user_id: string;
  username: string;
  email: string;
  role: Role;
}

export interface UserDirectoryEntry {
  user_id: string;
  username: string;
  email: string;
  role: Role;
}

// ---- Chat ----

export type PageNumber = number | string | null;

export interface MatchResult {
  score: number;
  text: string;
  document_id: string;
  chunk_index: number;
  file_name: string | null;
  page_number: PageNumber;
  rerank_score?: number;
}

export interface AskRequest {
  query: string;
  limit: number; // 2..10
  session_id?: string | null;
  history_limit?: number; // 1..50
  enable_web_search?: boolean;
}

export interface AskResponse {
  query: string;
  multi_query: string[];
  answer: string;
  matches: MatchResult[];
  session_id: string;
  verified?: boolean;
  attempts?: number;
  verification_reason?: string;
  embedding_tokens?: number;
  llm_input_tokens?: number;
  llm_output_tokens?: number;
  total_tokens?: number;
  cost_usd?: number;
  budget_usd?: number;
  budget_exceeded?: boolean;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: string;
}

export interface SessionHistory {
  session_id: string;
  messages: ConversationMessage[];
  created_at: string;
  last_active: string;
}

export interface SessionSummary {
  session_id: string;
  title: string;
  last_active: string;
}

// ---- Documents ----

export type Visibility = "public" | "restricted";

export interface DocumentSummary {
  document_id: string;
  file_name: string;
  file_type: string;
  uploaded_by: string;
  chunks: number;
}

export interface DocumentPermissions {
  document_id: string;
  visibility: Visibility;
  allowed_users: string[];
  allowed_groups: string[];
}

export interface UploadResult {
  message: string;
  document_id?: string;
  chunks?: number;
  tokens_consumed?: number;
  cost_usd?: number;
  file_name?: string;
  uploaded_by?: string;
  error?: string;
}

// ---- Groups ----

export interface GroupSummary {
  group_id: string;
  name: string;
  member_count: number;
}

export interface GroupDetail {
  group_id: string;
  group_name: string;
  members: string[];
  created_at: string;
}

// ---- Feedback ----

export type Rating = "up" | "down";

export interface FeedbackCreate {
  session_id: string;
  rating: Rating;
  message_index?: number | null;
  comment?: string | null;
}

export interface FeedbackEntry {
  _id: string;
  session_id: string;
  rating: Rating;
  message_index: number | null;
  comment: string | null;
  user_id: string;
  created_at: string;
}

// ---- Analytics ----

export interface AnalyticsOverview {
  total_chats: number;
  active_users: number;
  avg_latency_ms: number | null;
  errors: number;
  no_access: number;
  feedback: {
    up: number;
    down: number;
    total: number;
    positive_ratio: number | null;
  };
  window_days: number;
}

export interface CostBucket {
  count: number;
  cost_usd: number;
  tokens: number;
}

export interface CostReport {
  window_days: number;
  by_action: Record<string, CostBucket>;
  total_cost_usd: number;
  all_time_cost_usd: number;
}

export interface UsageTrendPoint {
  period: string;
  chats: number;
  active_users: number;
  errors: number;
}

export interface TopQuestion {
  query: string;
  count: number;
  variants?: string[];
}

export interface TopDocument {
  document_id: string;
  retrievals: number;
  file_name: string | null;
}

export interface FailedQuery {
  timestamp: string;
  actor_id: string;
  query?: string;
  error?: string;
  latency_ms?: number;
}

export interface FailedQueriesReport {
  total: number;
  recent: FailedQuery[];
  window_days: number;
}

export interface AuditLogEntry {
  timestamp: string;
  action: string;
  actor_id?: string;
  actor_role?: string;
  target_type?: string;
  target_id?: string;
  status?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditLogsReport {
  total: number;
  skip: number;
  limit: number;
  logs: AuditLogEntry[];
}
