import { useState } from "react";
import Markdown, { type Components } from "react-markdown";
import {
  ThumbsUp,
  ThumbsDown,
  FileText,
  Globe,
  ChevronDown,
  ShieldCheck,
  ShieldAlert,
  Coins,
  Repeat2,
  Copy,
  Check,
  SendHorizontal,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { cn, formatUSD, formatNumber } from "@/lib/utils";
import type { AskResponse, MatchResult } from "@/lib/types";

export interface UiMessage {
  role: "user" | "assistant";
  content: string;
  meta?: AskResponse;
  isError?: boolean;
}

// Tailwind-styled renderers for the markdown the assistant emits. Done via the
// components map (not @tailwindcss/typography) to avoid pulling in the plugin
// for a handful of elements.
const mdComponents: Components = {
  p: ({ node, ...props }) => <p className="mb-2 last:mb-0" {...props} />,
  ul: ({ node, ...props }) => (
    <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0" {...props} />
  ),
  ol: ({ node, ...props }) => (
    <ol className="mb-2 list-decimal space-y-1 pl-5 last:mb-0" {...props} />
  ),
  li: ({ node, ...props }) => <li className="leading-relaxed" {...props} />,
  strong: ({ node, ...props }) => (
    <strong className="font-semibold text-slate-900" {...props} />
  ),
  em: ({ node, ...props }) => <em className="italic" {...props} />,
  a: ({ node, ...props }) => (
    <a
      className="font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700"
      target="_blank"
      rel="noreferrer"
      {...props}
    />
  ),
  h1: ({ node, ...props }) => (
    <h1 className="mb-2 mt-3 text-base font-semibold text-slate-900 first:mt-0" {...props} />
  ),
  h2: ({ node, ...props }) => (
    <h2 className="mb-2 mt-3 text-base font-semibold text-slate-900 first:mt-0" {...props} />
  ),
  h3: ({ node, ...props }) => (
    <h3 className="mb-1 mt-3 text-sm font-semibold text-slate-900 first:mt-0" {...props} />
  ),
  blockquote: ({ node, ...props }) => (
    <blockquote
      className="mb-2 border-l-2 border-slate-200 pl-3 italic text-slate-500 last:mb-0"
      {...props}
    />
  ),
  hr: ({ node, ...props }) => <hr className="my-3 border-slate-200" {...props} />,
  pre: ({ node, ...props }) => (
    <pre
      className="mb-2 overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs leading-relaxed text-slate-100 last:mb-0"
      {...props}
    />
  ),
  code: ({ node, className, children, ...props }) => {
    // Fenced blocks carry a `language-*` class and live inside the styled <pre>;
    // everything else is inline and gets the pill. (A fenced block with no
    // language falls back to the inline style — rare and harmless.)
    const isBlock = /language-/.test(className ?? "");
    return isBlock ? (
      <code className="font-mono" {...props}>
        {children}
      </code>
    ) : (
      <code
        className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.85em] text-slate-800"
        {...props}
      >
        {children}
      </code>
    );
  },
};

export function ChatMessage({
  message,
  maxSources,
  onFeedback,
}: {
  message: UiMessage;
  maxSources: number;
  onFeedback?: (rating: "up" | "down", comment?: string) => void;
}) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-brand-600 px-4 py-2.5 text-sm text-white shadow-sm">
          {message.content}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div
        className={cn(
          "max-w-[92%] rounded-2xl rounded-bl-sm border px-4 py-3 text-sm leading-relaxed shadow-sm",
          message.isError
            ? "whitespace-pre-wrap border-red-100 bg-red-50 text-red-700"
            : "border-slate-200 bg-white text-slate-700"
        )}
      >
        {message.isError ? (
          message.content
        ) : (
          <Markdown components={mdComponents}>{message.content}</Markdown>
        )}
      </div>

      {message.meta && <AssistantFooter meta={message.meta} maxSources={maxSources} />}

      {/* Feedback is decoupled from `meta` so it shows on history messages too
          (which carry no meta), not just freshly-generated answers. */}
      {onFeedback && !message.isError && <FeedbackControls onFeedback={onFeedback} />}
    </div>
  );
}

function AssistantFooter({
  meta,
  maxSources,
}: {
  meta: AskResponse;
  maxSources: number;
}) {
  const [showSources, setShowSources] = useState(false);
  const [copied, setCopied] = useState(false);

  const sources = meta.matches?.slice(0, maxSources) ?? [];

  const copy = async () => {
    await navigator.clipboard.writeText(meta.answer);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-2 pl-1">
      {/* Metadata badges */}
      <div className="flex flex-wrap items-center gap-1.5">
        {meta.verified !== undefined &&
          (meta.verified ? (
            <Badge tone="green">
              <ShieldCheck className="h-3 w-3" /> Verified
            </Badge>
          ) : (
            <Badge tone="amber">
              <ShieldAlert className="h-3 w-3" /> Unverified
            </Badge>
          ))}
        {meta.attempts !== undefined && meta.attempts > 1 && (
          <Badge tone="slate">
            <Repeat2 className="h-3 w-3" /> {meta.attempts} attempts
          </Badge>
        )}
        {meta.cost_usd !== undefined && (
          <Badge tone="slate">
            <Coins className="h-3 w-3" /> {formatUSD(meta.cost_usd, 4)}
          </Badge>
        )}
        {meta.total_tokens !== undefined && meta.total_tokens > 0 && (
          <Badge tone="slate">{formatNumber(meta.total_tokens)} tokens</Badge>
        )}
        {meta.budget_exceeded && <Badge tone="red">Budget hit</Badge>}
      </div>

      {meta.verification_reason && !meta.verified && (
        <p className="text-xs italic text-amber-600">{meta.verification_reason}</p>
      )}

      {/* Actions */}
      <div className="flex items-center gap-1">
        {sources.length > 0 && (
          <button
            onClick={() => setShowSources((s) => !s)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
          >
            <FileText className="h-3.5 w-3.5" />
            {sources.length} source{sources.length > 1 ? "s" : ""}
            <ChevronDown
              className={cn("h-3.5 w-3.5 transition", showSources && "rotate-180")}
            />
          </button>
        )}
        <button
          onClick={copy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-500" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      {/* Sources */}
      {showSources && sources.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/60 p-2">
          {sources.map((s, i) => (
            <SourceRow key={`${s.document_id}-${s.chunk_index}-${i}`} source={s} />
          ))}
        </div>
      )}
    </div>
  );
}

function FeedbackControls({
  onFeedback,
}: {
  onFeedback: (rating: "up" | "down", comment?: string) => void;
}) {
  const [rated, setRated] = useState<"up" | "down" | null>(null);
  const [comment, setComment] = useState("");
  const [sent, setSent] = useState(false);

  // 👍 submits immediately; 👎 reveals an optional "what went wrong?" box first.
  const thumbUp = () => {
    if (rated) return;
    setRated("up");
    onFeedback("up");
    setSent(true);
  };
  const thumbDown = () => {
    if (rated) return;
    setRated("down");
  };
  const sendDown = () => {
    onFeedback("down", comment.trim() || undefined);
    setSent(true);
  };

  if (sent) {
    return <p className="pl-1 text-xs text-slate-400">Thanks for the feedback!</p>;
  }

  return (
    <div className="flex flex-col gap-1.5 pl-1">
      <div className="flex items-center gap-0.5">
        <FeedbackButton
          active={rated === "up"}
          disabled={rated !== null}
          onClick={thumbUp}
          icon={<ThumbsUp className="h-3.5 w-3.5" />}
          tone="up"
        />
        <FeedbackButton
          active={rated === "down"}
          disabled={rated !== null}
          onClick={thumbDown}
          icon={<ThumbsDown className="h-3.5 w-3.5" />}
          tone="down"
        />
      </div>
      {rated === "down" && (
        <div className="flex items-center gap-1.5">
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && sendDown()}
            placeholder="What went wrong? (optional)"
            autoFocus
            className="h-8 w-64 max-w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
          />
          <button
            onClick={sendDown}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
          >
            <SendHorizontal className="h-3.5 w-3.5" /> Send
          </button>
        </div>
      )}
    </div>
  );
}

function FeedbackButton({
  active,
  disabled,
  onClick,
  icon,
  tone,
}: {
  active: boolean;
  disabled: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  tone: "up" | "down";
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "rounded-md p-1.5 transition disabled:cursor-default",
        active
          ? tone === "up"
            ? "bg-emerald-50 text-emerald-600"
            : "bg-red-50 text-red-600"
          : "text-slate-400 hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent"
      )}
      aria-label={tone === "up" ? "Helpful" : "Not helpful"}
    >
      {icon}
    </button>
  );
}

function SourceRow({ source }: { source: MatchResult }) {
  const isWeb = source.document_id.startsWith("web-");
  const page =
    source.page_number !== null && source.page_number !== undefined
      ? typeof source.page_number === "number"
        ? `p.${source.page_number}`
        : source.page_number
      : null;

  return (
    <div className="flex items-start gap-2 rounded-md bg-white px-2.5 py-2 text-xs">
      {isWeb ? (
        <Globe className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-500" />
      ) : (
        <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-medium text-slate-600">
            {source.file_name ?? source.document_id}
          </span>
          {page && (
            <span className="shrink-0 rounded bg-slate-100 px-1 text-[10px] text-slate-500">
              {page}
            </span>
          )}
        </div>
        <p className="mt-0.5 line-clamp-2 text-slate-400">{source.text}</p>
      </div>
    </div>
  );
}
