import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

type ToastTone = "success" | "error" | "info";
interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  toast: (message: string, tone?: ToastTone) => void;
  success: (message: string) => void;
  error: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const remove = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const toast = useCallback(
    (message: string, tone: ToastTone = "info") => {
      const id = Date.now() + Math.random();
      setToasts((t) => [...t, { id, message, tone }]);
      setTimeout(() => remove(id), 4200);
    },
    [remove]
  );

  const value: ToastContextValue = {
    toast,
    success: (m) => toast(m, "success"),
    error: (m) => toast(m, "error"),
  };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-full max-w-sm flex-col gap-2">
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onClose={() => remove(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

const toneStyles: Record<ToastTone, { icon: ReactNode; bar: string }> = {
  success: {
    icon: <CheckCircle2 className="h-5 w-5 text-emerald-500" />,
    bar: "bg-emerald-500",
  },
  error: {
    icon: <AlertCircle className="h-5 w-5 text-red-500" />,
    bar: "bg-red-500",
  },
  info: { icon: <Info className="h-5 w-5 text-brand-500" />, bar: "bg-brand-500" },
};

function ToastItem({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  const s = toneStyles[toast.tone];
  return (
    <div className="pointer-events-auto flex animate-slide-in items-start gap-3 overflow-hidden rounded-lg border border-slate-200 bg-white p-3 pr-2 shadow-lg">
      <div className={cn("absolute left-0 top-0 h-full w-1", s.bar)} />
      {s.icon}
      <p className="flex-1 py-0.5 text-sm text-slate-700">{toast.message}</p>
      <button
        onClick={onClose}
        className="rounded p-1 text-slate-400 hover:bg-slate-100"
        aria-label="Dismiss"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}
