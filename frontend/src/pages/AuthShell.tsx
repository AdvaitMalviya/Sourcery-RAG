import type { ReactNode } from "react";
import { Sparkles } from "lucide-react";

export function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen">
      {/* Brand panel */}
      <div className="relative hidden w-1/2 flex-col justify-between overflow-hidden bg-brand-600 p-12 text-white lg:flex">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-brand-500/40 blur-3xl" />
        <div className="absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-brand-700/40 blur-3xl" />
        <div className="relative flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-lg font-bold">
            R
          </div>
          <span className="text-lg font-semibold">RAAGGGG</span>
        </div>
        <div className="relative max-w-md">
          <Sparkles className="mb-4 h-8 w-8 text-brand-200" />
          <h2 className="text-3xl font-semibold leading-tight">
            Ask anything across your documents.
          </h2>
          <p className="mt-3 text-brand-100">
            Hybrid search, agentic verification, and source-grounded answers —
            all permission-aware, so people only ever see what they should.
          </p>
        </div>
        <p className="relative text-sm text-brand-200">
          Secure · Role-based access · Audited
        </p>
      </div>

      {/* Form panel */}
      <div className="flex w-full items-center justify-center px-6 py-12 lg:w-1/2">
        <div className="w-full max-w-sm">
          <div className="mb-8">
            <h1 className="text-2xl font-semibold text-slate-800">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-slate-400">{subtitle}</p>}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
