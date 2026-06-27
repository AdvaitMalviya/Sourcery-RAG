import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { RequireAdmin, RequireAuth, RedirectIfAuthed } from "./auth/guards";
import { AppLayout } from "./components/Layout";
import { FullPageSpinner } from "./components/ui/Spinner";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ChatPage } from "./pages/ChatPage";
import { NotFoundPage } from "./pages/NotFoundPage";

// Admin pages are lazy-loaded: they pull in heavy deps (charts) that regular
// users never need, so they ship as separate chunks fetched only for admins.
const DashboardPage = lazy(() =>
  import("./pages/admin/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const DocumentsPage = lazy(() =>
  import("./pages/admin/DocumentsPage").then((m) => ({ default: m.DocumentsPage }))
);
const GroupsPage = lazy(() =>
  import("./pages/admin/GroupsPage").then((m) => ({ default: m.GroupsPage }))
);
const UsersPage = lazy(() =>
  import("./pages/admin/UsersPage").then((m) => ({ default: m.UsersPage }))
);
const AnalyticsPage = lazy(() =>
  import("./pages/admin/AnalyticsPage").then((m) => ({ default: m.AnalyticsPage }))
);
const AuditLogsPage = lazy(() =>
  import("./pages/admin/AuditLogsPage").then((m) => ({ default: m.AuditLogsPage }))
);
const FeedbackPage = lazy(() =>
  import("./pages/admin/FeedbackPage").then((m) => ({ default: m.FeedbackPage }))
);

export default function App() {
  return (
    <Routes>
      {/* Public auth screens */}
      <Route element={<RedirectIfAuthed />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
      </Route>

      {/* Authenticated app shell */}
      <Route element={<RequireAuth />}>
        <Route element={<AppLayout />}>
          <Route path="/chat" element={<ChatPage />} />

          {/* Admin-only area */}
          <Route element={<RequireAdmin />}>
            <Route
              path="/admin"
              element={
                <Suspense fallback={<FullPageSpinner />}>
                  <DashboardPage />
                </Suspense>
              }
            />
            <Route
              path="/admin/documents"
              element={
                <Suspense fallback={<FullPageSpinner />}>
                  <DocumentsPage />
                </Suspense>
              }
            />
            <Route
              path="/admin/groups"
              element={
                <Suspense fallback={<FullPageSpinner />}>
                  <GroupsPage />
                </Suspense>
              }
            />
            <Route
              path="/admin/users"
              element={
                <Suspense fallback={<FullPageSpinner />}>
                  <UsersPage />
                </Suspense>
              }
            />
            <Route
              path="/admin/analytics"
              element={
                <Suspense fallback={<FullPageSpinner />}>
                  <AnalyticsPage />
                </Suspense>
              }
            />
            <Route
              path="/admin/audit"
              element={
                <Suspense fallback={<FullPageSpinner />}>
                  <AuditLogsPage />
                </Suspense>
              }
            />
            <Route
              path="/admin/feedback"
              element={
                <Suspense fallback={<FullPageSpinner />}>
                  <FeedbackPage />
                </Suspense>
              }
            />
          </Route>
        </Route>
      </Route>

      <Route path="/" element={<Navigate to="/chat" replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
