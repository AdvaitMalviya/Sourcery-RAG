import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Users2, Trash2, UserPlus, UserMinus } from "lucide-react";
import { groupsApi } from "@/api";
import { useUsers } from "@/hooks/useDirectory";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Input, Select } from "@/components/ui/Input";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState, errorMessage } from "@/components/ui/ErrorState";
import { useToast } from "@/components/ui/Toast";
import { initials } from "@/lib/utils";
import type { GroupSummary } from "@/lib/types";

export function GroupsPage() {
  const groups = useQuery({ queryKey: ["groups"], queryFn: groupsApi.list });
  const [createOpen, setCreateOpen] = useState(false);
  const [manageId, setManageId] = useState<string | null>(null);
  const [deleteGroup, setDeleteGroup] = useState<GroupSummary | null>(null);

  return (
    <div>
      <PageHeader
        title="Groups"
        description="Bundle users together to grant document access in one step"
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> New group
          </Button>
        }
      />

      <div className="p-6">
        {groups.isLoading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : groups.isError ? (
          <ErrorState error={groups.error} onRetry={() => groups.refetch()} />
        ) : !groups.data || groups.data.length === 0 ? (
          <EmptyState
            icon={Users2}
            title="No groups yet"
            description="Create a group to manage access for several people at once."
            action={
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" /> New group
              </Button>
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {groups.data.map((g) => (
              <div key={g.group_id} className="card flex flex-col p-4">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="rounded-lg bg-brand-50 p-2">
                      <Users2 className="h-5 w-5 text-brand-600" />
                    </div>
                    <div>
                      <p className="font-medium text-slate-800">{g.name}</p>
                      <Badge tone="slate">{g.member_count} members</Badge>
                    </div>
                  </div>
                  <button
                    onClick={() => setDeleteGroup(g)}
                    className="rounded p-1.5 text-slate-300 hover:bg-red-50 hover:text-red-500"
                    aria-label="Delete group"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4"
                  onClick={() => setManageId(g.group_id)}
                >
                  Manage members
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      {createOpen && <CreateGroupModal onClose={() => setCreateOpen(false)} />}
      {manageId && (
        <ManageMembersModal groupId={manageId} onClose={() => setManageId(null)} />
      )}
      {deleteGroup && (
        <DeleteGroupModal group={deleteGroup} onClose={() => setDeleteGroup(null)} />
      )}
    </div>
  );
}

function CreateGroupModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState("");

  const mutation = useMutation({
    mutationFn: () => groupsApi.create(name.trim()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["groups"] });
      toast.success("Group created.");
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="New group"
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            loading={mutation.isPending}
            disabled={!name.trim()}
          >
            Create
          </Button>
        </>
      }
    >
      <Input
        label="Group name"
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && name.trim() && mutation.mutate()}
        placeholder="e.g. Engineering"
      />
    </Modal>
  );
}

function ManageMembersModal({
  groupId,
  onClose,
}: {
  groupId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const users = useUsers();
  const [toAdd, setToAdd] = useState("");

  const group = useQuery({
    queryKey: ["groups", groupId],
    queryFn: () => groupsApi.get(groupId),
  });

  const usersById = useMemo(
    () => Object.fromEntries((users.data ?? []).map((u) => [u.user_id, u])),
    [users.data]
  );

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["groups", groupId] });
    qc.invalidateQueries({ queryKey: ["groups"] });
  };

  const addMember = useMutation({
    mutationFn: (userId: string) => groupsApi.addMember(groupId, userId),
    onSuccess: () => {
      invalidate();
      setToAdd("");
      toast.success("Member added.");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const removeMember = useMutation({
    mutationFn: (userId: string) => groupsApi.removeMember(groupId, userId),
    onSuccess: () => {
      invalidate();
      toast.success("Member removed.");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const members = group.data?.members ?? [];
  const candidates = (users.data ?? []).filter(
    (u) => !members.includes(u.user_id)
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={group.data ? `Members · ${group.data.group_name}` : "Members"}
      size="md"
    >
      {group.isLoading ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : group.isError ? (
        <ErrorState error={group.error} onRetry={() => group.refetch()} />
      ) : (
        <div className="space-y-4">
          {/* Add member */}
          <div className="flex items-end gap-2">
            <Select
              label="Add a member"
              value={toAdd}
              onChange={(e) => setToAdd(e.target.value)}
            >
              <option value="">Select a user…</option>
              {candidates.map((u) => (
                <option key={u.user_id} value={u.user_id}>
                  {u.username} ({u.email})
                </option>
              ))}
            </Select>
            <Button
              onClick={() => addMember.mutate(toAdd)}
              loading={addMember.isPending}
              disabled={!toAdd}
            >
              <UserPlus className="h-4 w-4" /> Add
            </Button>
          </div>

          {/* Member list */}
          <div>
            <p className="label">Current members ({members.length})</p>
            {members.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-3 py-6 text-center text-sm text-slate-400">
                No members yet.
              </p>
            ) : (
              <div className="space-y-1.5">
                {members.map((uid) => {
                  const u = usersById[uid];
                  return (
                    <div
                      key={uid}
                      className="flex items-center gap-2.5 rounded-lg border border-slate-100 px-3 py-2"
                    >
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">
                        {initials(u?.username ?? uid)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-700">
                          {u?.username ?? "Unknown user"}
                        </p>
                        <p className="truncate text-xs text-slate-400">
                          {u?.email ?? uid}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => removeMember.mutate(uid)}
                        aria-label="Remove member"
                      >
                        <UserMinus className="h-4 w-4 text-red-500" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function DeleteGroupModal({
  group,
  onClose,
}: {
  group: GroupSummary;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const mutation = useMutation({
    mutationFn: () => groupsApi.remove(group.group_id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["groups"] });
      toast.success("Group deleted.");
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="Delete group"
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => mutation.mutate()}
            loading={mutation.isPending}
          >
            Delete
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        Delete the group <span className="font-medium">{group.name}</span>? Members
        won't be deleted, but they'll lose any access granted through this group.
      </p>
    </Modal>
  );
}
