import { useCallback, useEffect, useState } from "react";
import { chatApi } from "@/api";
import { useAuth } from "@/auth/AuthContext";

// Server-driven session list: the backend owns the user's conversations
// (GET/DELETE /chat/sessions), scoped to the authenticated user. This replaces
// the old per-user localStorage list, which collapsed to a shared "anon" bucket
// when /auth/me didn't return a user_id — so users saw each other's sessions.

export interface SavedSession {
  session_id: string;
  title: string;
  updated_at: string;
}

export function useChatSessions() {
  const { user } = useAuth();
  const [sessions, setSessions] = useState<SavedSession[]>([]);

  const refresh = useCallback(async () => {
    if (!user) {
      setSessions([]);
      return;
    }
    try {
      const list = await chatApi.listSessions();
      setSessions(
        list.map((s) => ({
          session_id: s.session_id,
          title: s.title || "New conversation",
          updated_at: s.last_active,
        }))
      );
    } catch {
      // Non-fatal: an empty/failed list just shows no history.
    }
  }, [user]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const remove = useCallback(async (session_id: string) => {
    setSessions((prev) => prev.filter((s) => s.session_id !== session_id));
    await chatApi.deleteSession(session_id).catch(() => {});
  }, []);

  // The server creates/updates a session on /chat/ask, so after a send we just
  // re-pull the authoritative list. Title/args are derived server-side and
  // ignored here (kept for call-site compatibility).
  const upsert = useCallback(() => {
    void refresh();
  }, [refresh]);

  return { sessions, upsert, remove, refresh };
}
