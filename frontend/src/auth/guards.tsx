import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { FullPageSpinner } from "@/components/ui/Spinner";

/** Requires any authenticated user. Redirects to /login otherwise. */
export function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <FullPageSpinner label="Checking your session…" />;
  if (!user)
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

/** Requires an admin. Sends non-admins back to the chat. */
export function RequireAdmin() {
  const { user, loading } = useAuth();

  if (loading) return <FullPageSpinner label="Checking permissions…" />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "admin") return <Navigate to="/chat" replace />;
  return <Outlet />;
}

/** For login/register: if already signed in, skip straight into the app. */
export function RedirectIfAuthed() {
  const { user, loading } = useAuth();
  if (loading) return <FullPageSpinner />;
  if (user) return <Navigate to={user.role === "admin" ? "/admin" : "/chat"} replace />;
  return <Outlet />;
}
