import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Upload,
  FileText,
  Trash2,
  Shield,
  Globe,
  Lock,
  X,
  FileUp,
} from "lucide-react";
import { documentsApi } from "@/api";
import { useUsers, useGroups } from "@/hooks/useDirectory";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Input";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState, errorMessage } from "@/components/ui/ErrorState";
import { MultiSelect, type Option } from "@/components/MultiSelect";
import { useToast } from "@/components/ui/Toast";
import { formatNumber } from "@/lib/utils";
import type {
  DocumentSummary,
  UploadResult,
  Visibility,
} from "@/lib/types";

export function DocumentsPage() {
  const docs = useQuery({ queryKey: ["documents"], queryFn: documentsApi.list });
  const [uploadOpen, setUploadOpen] = useState(false);
  const [permsFor, setPermsFor] = useState<DocumentSummary | null>(null);
  const [deleteFor, setDeleteFor] = useState<DocumentSummary | null>(null);

  return (
    <div>
      <PageHeader
        title="Documents"
        description="Upload, organize, and control who can see each document"
        actions={
          <Button onClick={() => setUploadOpen(true)}>
            <Upload className="h-4 w-4" /> Upload
          </Button>
        }
      />

      <div className="p-6">
        {docs.isLoading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : docs.isError ? (
          <ErrorState error={docs.error} onRetry={() => docs.refetch()} />
        ) : !docs.data || docs.data.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No documents yet"
            description="Upload your first document to make it searchable."
            action={
              <Button onClick={() => setUploadOpen(true)} size="sm">
                <Upload className="h-4 w-4" /> Upload
              </Button>
            }
          />
        ) : (
          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3 font-medium">Document</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Chunks</th>
                  <th className="px-4 py-3 font-medium">Uploaded by</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {docs.data.map((d) => (
                  <tr key={d.document_id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                        <span className="font-medium text-slate-700">
                          {d.file_name}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone="slate">{d.file_type}</Badge>
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {formatNumber(d.chunks)}
                    </td>
                    <td className="px-4 py-3 text-slate-500">{d.uploaded_by}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setPermsFor(d)}
                        >
                          <Shield className="h-3.5 w-3.5" /> Permissions
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setDeleteFor(d)}
                          aria-label="Delete"
                        >
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {uploadOpen && <UploadModal onClose={() => setUploadOpen(false)} />}
      {permsFor && (
        <PermissionsModal doc={permsFor} onClose={() => setPermsFor(null)} />
      )}
      {deleteFor && (
        <DeleteModal doc={deleteFor} onClose={() => setDeleteFor(null)} />
      )}
    </div>
  );
}

// -------- Upload --------

function UploadModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const users = useUsers();
  const groups = useGroups();
  const fileRef = useRef<HTMLInputElement>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [visibility, setVisibility] = useState<Visibility>("restricted");
  const [allowedUsers, setAllowedUsers] = useState<string[]>([]);
  const [allowedGroups, setAllowedGroups] = useState<string[]>([]);

  const userOptions: Option[] = useMemo(
    () =>
      (users.data ?? []).map((u) => ({
        value: u.user_id,
        label: u.username,
        sublabel: u.email,
      })),
    [users.data]
  );
  const groupOptions: Option[] = useMemo(
    () =>
      (groups.data ?? []).map((g) => ({
        value: g.group_id,
        label: g.name,
        sublabel: `${g.member_count} members`,
      })),
    [groups.data]
  );

  const mutation = useMutation({
    mutationFn: () =>
      documentsApi.upload(files, {
        visibility,
        allowed_users: visibility === "restricted" ? allowedUsers : [],
        allowed_groups: visibility === "restricted" ? allowedGroups : [],
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["documents"] });
      const results: UploadResult[] = Array.isArray(
        (res as { results?: UploadResult[] }).results
      )
        ? (res as { results: UploadResult[] }).results
        : [res as UploadResult];
      const failed = results.filter((r) => r.error);
      if (failed.length) {
        toast.error(`${failed.length} file(s) failed to upload.`);
      } else {
        toast.success(
          results.length > 1
            ? `${results.length} documents uploaded.`
            : "Document uploaded."
        );
      }
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    setFiles((prev) => [...prev, ...Array.from(list)]);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Upload documents"
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            loading={mutation.isPending}
            disabled={files.length === 0}
          >
            Upload {files.length > 0 && `(${files.length})`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            addFiles(e.dataTransfer.files);
          }}
          onClick={() => fileRef.current?.click()}
          className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/50 px-6 py-8 text-center transition hover:border-brand-300 hover:bg-brand-50/30"
        >
          <FileUp className="h-7 w-7 text-slate-400" />
          <p className="text-sm text-slate-600">
            <span className="font-medium text-brand-600">Click to browse</span> or
            drag files here
          </p>
          <p className="text-xs text-slate-400">
            PDF, DOCX, XLSX, images, video, and more
          </p>
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => addFiles(e.target.files)}
          />
        </div>

        {files.length > 0 && (
          <div className="space-y-1.5">
            {files.map((f, i) => (
              <div
                key={i}
                className="flex items-center gap-2 rounded-lg border border-slate-100 bg-white px-3 py-2 text-sm"
              >
                <FileText className="h-4 w-4 text-slate-400" />
                <span className="min-w-0 flex-1 truncate text-slate-600">
                  {f.name}
                </span>
                <span className="text-xs text-slate-400">
                  {(f.size / 1024).toFixed(0)} KB
                </span>
                <button
                  onClick={() =>
                    setFiles((prev) => prev.filter((_, idx) => idx !== i))
                  }
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <Select
          label="Visibility"
          value={visibility}
          onChange={(e) => setVisibility(e.target.value as Visibility)}
        >
          <option value="restricted">Restricted — only chosen users/groups</option>
          <option value="public">Public — everyone can search it</option>
        </Select>

        {visibility === "restricted" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">Allowed users</label>
              <MultiSelect
                options={userOptions}
                selected={allowedUsers}
                onChange={setAllowedUsers}
                placeholder="Select users…"
                emptyText={users.isLoading ? "Loading…" : "No users"}
              />
            </div>
            <div>
              <label className="label">Allowed groups</label>
              <MultiSelect
                options={groupOptions}
                selected={allowedGroups}
                onChange={setAllowedGroups}
                placeholder="Select groups…"
                emptyText={groups.isLoading ? "Loading…" : "No groups"}
              />
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// -------- Permissions --------

function PermissionsModal({
  doc,
  onClose,
}: {
  doc: DocumentSummary;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const users = useUsers();
  const groups = useGroups();

  const perms = useQuery({
    queryKey: ["documents", doc.document_id, "permissions"],
    queryFn: () => documentsApi.getPermissions(doc.document_id),
  });

  const [visibility, setVisibility] = useState<Visibility | null>(null);
  const [allowedUsers, setAllowedUsers] = useState<string[]>([]);
  const [allowedGroups, setAllowedGroups] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);

  if (perms.data && !hydrated) {
    setVisibility(perms.data.visibility);
    setAllowedUsers(perms.data.allowed_users);
    setAllowedGroups(perms.data.allowed_groups);
    setHydrated(true);
  }

  const userOptions: Option[] = (users.data ?? []).map((u) => ({
    value: u.user_id,
    label: u.username,
    sublabel: u.email,
  }));
  const groupOptions: Option[] = (groups.data ?? []).map((g) => ({
    value: g.group_id,
    label: g.name,
    sublabel: `${g.member_count} members`,
  }));

  const mutation = useMutation({
    mutationFn: () =>
      documentsApi.setPermissions(doc.document_id, {
        visibility: visibility ?? "restricted",
        allowed_users: visibility === "public" ? [] : allowedUsers,
        allowed_groups: visibility === "public" ? [] : allowedGroups,
      }),
    onSuccess: () => {
      qc.invalidateQueries({
        queryKey: ["documents", doc.document_id, "permissions"],
      });
      toast.success("Permissions updated.");
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={`Permissions · ${doc.file_name}`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            loading={mutation.isPending}
            disabled={!hydrated}
          >
            Save
          </Button>
        </>
      }
    >
      {perms.isLoading || !hydrated ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : perms.isError ? (
        <ErrorState error={perms.error} onRetry={() => perms.refetch()} />
      ) : (
        <div className="space-y-4">
          <div className="flex gap-2">
            <VisibilityCard
              active={visibility === "restricted"}
              onClick={() => setVisibility("restricted")}
              icon={Lock}
              title="Restricted"
              desc="Only selected users & groups"
            />
            <VisibilityCard
              active={visibility === "public"}
              onClick={() => setVisibility("public")}
              icon={Globe}
              title="Public"
              desc="Everyone can search it"
            />
          </div>

          {visibility === "restricted" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">Allowed users</label>
                <MultiSelect
                  options={userOptions}
                  selected={allowedUsers}
                  onChange={setAllowedUsers}
                  placeholder="Select users…"
                />
              </div>
              <div>
                <label className="label">Allowed groups</label>
                <MultiSelect
                  options={groupOptions}
                  selected={allowedGroups}
                  onChange={setAllowedGroups}
                  placeholder="Select groups…"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function VisibilityCard({
  active,
  onClick,
  icon: Icon,
  title,
  desc,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Lock;
  title: string;
  desc: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-1 items-start gap-3 rounded-xl border p-3 text-left transition ${
        active
          ? "border-brand-500 bg-brand-50/50 ring-1 ring-brand-200"
          : "border-slate-200 hover:bg-slate-50"
      }`}
    >
      <Icon
        className={`mt-0.5 h-5 w-5 ${active ? "text-brand-600" : "text-slate-400"}`}
      />
      <div>
        <p className="text-sm font-medium text-slate-700">{title}</p>
        <p className="text-xs text-slate-400">{desc}</p>
      </div>
    </button>
  );
}

// -------- Delete --------

function DeleteModal({
  doc,
  onClose,
}: {
  doc: DocumentSummary;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const mutation = useMutation({
    mutationFn: () => documentsApi.remove(doc.document_id),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["documents"] });
      toast.success(`Deleted — ${formatNumber(res.chunks_removed)} chunks removed.`);
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="Delete document"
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
        Permanently delete <span className="font-medium">{doc.file_name}</span> and
        all of its indexed chunks? This can't be undone.
      </p>
    </Modal>
  );
}
