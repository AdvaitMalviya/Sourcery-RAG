import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Search, ShieldCheck, User as UserIcon } from "lucide-react";
import { authApi } from "@/api";
import { useUsers } from "@/hooks/useDirectory";
import { useAuth } from "@/auth/AuthContext";
import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState, errorMessage } from "@/components/ui/ErrorState";
import { useToast } from "@/components/ui/Toast";
import { initials } from "@/lib/utils";
import type { Role, UserDirectoryEntry } from "@/lib/types";

export function UsersPage() {
  const users = useUsers();
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState<UserDirectoryEntry | null>(null);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return (users.data ?? []).filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
    );
  }, [users.data, search]);

  return (
    <div>
      <PageHeader
        title="Users"
        description="Manage who can access the system and at what level"
      />

      <div className="space-y-4 p-6">
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or email…"
            className="input pl-9"
          />
        </div>

        {users.isLoading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : users.isError ? (
          <ErrorState error={users.error} onRetry={() => users.refetch()} />
        ) : (
          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Email</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {filtered.map((u) => (
                  <tr key={u.user_id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">
                          {initials(u.username)}
                        </div>
                        <span className="font-medium text-slate-700">
                          {u.username}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-500">{u.email}</td>
                    <td className="px-4 py-3">
                      {u.role === "admin" ? (
                        <Badge tone="purple">
                          <ShieldCheck className="h-3 w-3" /> Admin
                        </Badge>
                      ) : (
                        <Badge tone="slate">
                          <UserIcon className="h-3 w-3" /> User
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setTarget(u)}
                      >
                        Change role
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {target && (
        <ChangeRoleModal user={target} onClose={() => setTarget(null)} />
      )}
    </div>
  );
}

function ChangeRoleModal({
  user,
  onClose,
}: {
  user: UserDirectoryEntry;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { user: me, refresh } = useAuth();
  const [role, setRole] = useState<Role>(user.role);

  const isSelf = me?.user_id === user.user_id;

  const mutation = useMutation({
    mutationFn: () => authApi.setRole({ user_id: user.user_id, role }),
    onSuccess: async () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      toast.success(`${user.username} is now ${role}.`);
      // If we just changed our own role, refresh our session so the UI adapts.
      if (isSelf) await refresh();
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={`Change role · ${user.username}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            loading={mutation.isPending}
            disabled={role === user.role}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        {isSelf && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
            Heads up: you're editing your own role. Removing admin will revoke your
            access to this panel.
          </p>
        )}
        <RoleOption
          active={role === "user"}
          onClick={() => setRole("user")}
          title="User"
          desc="Can chat and search permitted documents."
        />
        <RoleOption
          active={role === "admin"}
          onClick={() => setRole("admin")}
          title="Admin"
          desc="Full access: documents, groups, users, analytics."
        />
      </div>
    </Modal>
  );
}

function RoleOption({
  active,
  onClick,
  title,
  desc,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  desc: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition ${
        active
          ? "border-brand-500 bg-brand-50/50 ring-1 ring-brand-200"
          : "border-slate-200 hover:bg-slate-50"
      }`}
    >
      <span
        className={`mt-1 h-3.5 w-3.5 shrink-0 rounded-full border-[3px] ${
          active ? "border-brand-600" : "border-slate-300"
        }`}
      />
      <div>
        <p className="text-sm font-medium text-slate-700">{title}</p>
        <p className="text-xs text-slate-400">{desc}</p>
      </div>
    </button>
  );
}
