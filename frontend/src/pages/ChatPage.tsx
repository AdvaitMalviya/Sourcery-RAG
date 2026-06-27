import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  Plus,
  SendHorizontal,
  Globe,
  Sparkles,
  Trash2,
  MessageSquare,
  PanelLeftOpen,
  PanelLeftClose,
  FileDown,
} from "lucide-react";
import { chatApi, submitRating } from "@/api";
import { useAuth } from "@/auth/AuthContext";
import { useChatSessions } from "@/hooks/useChatSessions";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { errorMessage } from "@/components/ui/ErrorState";
import { cn, formatRelative, downloadBlob } from "@/lib/utils";
import type { AskResponse } from "@/lib/types";
import { ChatMessage, type UiMessage } from "./chat/ChatMessage";

const MAX_SOURCES = 6;

export function ChatPage() {
  const { user, isAdmin } = useAuth();
  const toast = useToast();
  const { sessions, upsert, remove } = useChatSessions();

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [webSearch, setWebSearch] = useState(false);
  const [sending, setSending] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [railOpen, setRailOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, sending]);

  const newChat = () => {
    setSessionId(null);
    setMessages([]);
    setInput("");
    setRailOpen(false);
    taRef.current?.focus();
  };

  const openSession = async (id: string) => {
    setRailOpen(false);
    if (id === sessionId) return;
    setSessionId(id);
    setMessages([]);
    setLoadingHistory(true);
    try {
      const history = await chatApi.session(id);
      setMessages(
        history.messages.map((m) => ({
          role: m.role,
          content: m.content,
        }))
      );
    } catch (err) {
      toast.error(errorMessage(err));
      setSessionId(null);
    } finally {
      setLoadingHistory(false);
    }
  };

  const deleteSession = (id: string) => {
    remove(id);
    if (id === sessionId) newChat();
  };

  const send = async () => {
    const query = input.trim();
    if (!query || sending) return;

    setMessages((m) => [...m, { role: "user", content: query }]);
    setInput("");
    setSending(true);

    try {
      const res: AskResponse = await chatApi.ask({
        query,
        limit: 6,
        session_id: sessionId,
        enable_web_search: webSearch,
      });

      setSessionId(res.session_id);
      upsert(); // re-pull the server's session list (it owns titles/order)

      setMessages((m) => [
        ...m,
        { role: "assistant", content: res.answer, meta: res },
      ]);
    } catch (err) {
      toast.error(errorMessage(err));
      setMessages((m) => [
        ...m,
        {
          role: "assistant",
          content: `⚠️ ${errorMessage(err)}`,
          isError: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const exportPdf = async () => {
    if (!sessionId || exporting) return;
    setExporting(true);
    try {
      const blob = await chatApi.exportPdf(sessionId);
      downloadBlob(blob, `conversation_${sessionId}.pdf`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const onFeedback = async (
    messageIndex: number,
    rating: "up" | "down",
    comment?: string
  ) => {
    if (!sessionId) return;
    try {
      await submitRating(sessionId, rating, messageIndex, comment);
      toast.success("Thanks for the feedback!");
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <div className="flex h-full min-h-0">
      {/* Session rail */}
      <SessionRail
        open={railOpen}
        onClose={() => setRailOpen(false)}
        sessions={sessions}
        activeId={sessionId}
        onNew={newChat}
        onOpen={openSession}
        onDelete={deleteSession}
      />

      {/* Conversation */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            onClick={() => setRailOpen(true)}
            aria-label="Open history"
          >
            <PanelLeftOpen className="h-5 w-5" />
          </Button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-700">
              {messages.find((m) => m.role === "user")?.content ?? "New conversation"}
            </p>
          </div>
          {isAdmin && (
            <Button
              variant="outline"
              size="sm"
              onClick={exportPdf}
              loading={exporting}
              disabled={!sessionId || sending}
              title={
                sessionId
                  ? "Export this conversation as a PDF"
                  : "Send a message first to start a conversation"
              }
            >
              <FileDown className="h-4 w-4" /> Export PDF
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={newChat}>
            <Plus className="h-4 w-4" /> New chat
          </Button>
        </div>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          {loadingHistory ? (
            <div className="flex h-full items-center justify-center">
              <Spinner className="h-6 w-6" />
            </div>
          ) : messages.length === 0 ? (
            <ChatWelcome
              username={user?.username}
              onPick={(q) => {
                setInput(q);
                taRef.current?.focus();
              }}
            />
          ) : (
            <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
              {messages.map((m, i) => (
                <ChatMessage
                  key={i}
                  message={m}
                  maxSources={MAX_SOURCES}
                  onFeedback={
                    m.role === "assistant" && !m.isError
                      ? (rating, comment) => onFeedback(i, rating, comment)
                      : undefined
                  }
                />
              ))}
              {sending && <ThinkingBubble />}
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="border-t border-slate-200 bg-white px-4 py-3">
          <form onSubmit={onSubmit} className="mx-auto max-w-3xl">
            <div className="flex items-end gap-2 rounded-2xl border border-slate-300 bg-white p-2 shadow-sm focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-100">
              <textarea
                ref={taRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  e.target.style.height = "auto";
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
                }}
                onKeyDown={onKeyDown}
                placeholder="Ask anything about your documents…"
                className="max-h-40 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-slate-400"
              />
              <Button
                type="submit"
                size="icon"
                disabled={!input.trim() || sending}
                aria-label="Send"
                className="rounded-xl"
              >
                <SendHorizontal className="h-4 w-4" />
              </Button>
            </div>
            <div className="mt-2 flex items-center justify-between px-1">
              <button
                type="button"
                onClick={() => setWebSearch((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition",
                  webSearch
                    ? "bg-brand-50 text-brand-700"
                    : "text-slate-500 hover:bg-slate-100"
                )}
                title="Allow the assistant to fall back to live web search when your documents don't cover the question"
              >
                <Globe className="h-3.5 w-3.5" />
                Web search {webSearch ? "on" : "off"}
              </button>
              <span className="text-[11px] text-slate-400">
                Enter to send · Shift+Enter for newline
              </span>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

function SessionRail({
  open,
  onClose,
  sessions,
  activeId,
  onNew,
  onOpen,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  sessions: ReturnType<typeof useChatSessions>["sessions"];
  activeId: string | null;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-20 bg-slate-900/30 md:hidden"
          onClick={onClose}
        />
      )}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-30 flex w-72 flex-col border-r border-slate-200 bg-slate-50 transition-transform md:static md:z-0 md:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex items-center justify-between px-4 py-3">
          <p className="text-sm font-semibold text-slate-700">Conversations</p>
          <Button variant="ghost" size="icon" onClick={onClose} className="md:hidden">
            <PanelLeftClose className="h-5 w-5" />
          </Button>
        </div>
        <div className="px-3">
          <Button variant="outline" className="w-full justify-start" onClick={onNew}>
            <Plus className="h-4 w-4" /> New chat
          </Button>
        </div>
        <div className="mt-2 flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
          {sessions.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-slate-400">
              Your conversations will appear here.
            </p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.session_id}
                className={cn(
                  "group flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm transition",
                  s.session_id === activeId
                    ? "bg-white shadow-sm"
                    : "hover:bg-white/70"
                )}
              >
                <button
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => onOpen(s.session_id)}
                >
                  <MessageSquare className="h-4 w-4 shrink-0 text-slate-400" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-slate-700">
                      {s.title}
                    </span>
                    <span className="block text-[11px] text-slate-400">
                      {formatRelative(s.updated_at)}
                    </span>
                  </span>
                </button>
                <button
                  onClick={() => onDelete(s.session_id)}
                  className="rounded p-1 text-slate-300 opacity-0 transition hover:bg-red-50 hover:text-red-500 group-hover:opacity-100"
                  aria-label="Remove from history"
                  title="Remove from history"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </aside>
    </>
  );
}

function ChatWelcome({
  username,
  onPick,
}: {
  username?: string;
  onPick: (q: string) => void;
}) {
  const suggestions = [
    "Summarize the key points across my documents",
    "What are the main risks mentioned?",
    "List the action items and owners",
    "Explain this topic to a new team member",
  ];
  return (
    <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-4 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50">
        <Sparkles className="h-7 w-7 text-brand-600" />
      </div>
      <h2 className="text-xl font-semibold text-slate-800">
        Hi {username ?? "there"} 👋
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        Ask a question and I'll answer from the documents you have access to —
        with sources.
      </p>
      <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
        {suggestions.map((s) => (
          <button
            key={s}
            onClick={() => onPick(s)}
            className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-sm text-slate-600 transition hover:border-brand-300 hover:bg-brand-50/40"
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

function ThinkingBubble() {
  return (
    <div className="flex items-center gap-2 text-sm text-slate-400">
      <Sparkles className="h-4 w-4 animate-pulse text-brand-400" />
      <span className="inline-flex gap-1">
        Searching & reasoning
        <span className="animate-bounce [animation-delay:-0.3s]">.</span>
        <span className="animate-bounce [animation-delay:-0.15s]">.</span>
        <span className="animate-bounce">.</span>
      </span>
    </div>
  );
}
