import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 text-center">
      <p className="text-6xl font-bold text-slate-200">404</p>
      <p className="text-slate-500">This page wandered off.</p>
      <Link to="/chat">
        <Button variant="outline">Back to chat</Button>
      </Link>
    </div>
  );
}
