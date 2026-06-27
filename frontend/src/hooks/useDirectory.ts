import { useQuery } from "@tanstack/react-query";
import { authApi, groupsApi } from "@/api";

/** Admin user directory — cached app-wide and reused by docs/groups/users. */
export function useUsers() {
  return useQuery({
    queryKey: ["users"],
    queryFn: authApi.listUsers,
    staleTime: 60_000,
  });
}

export function useGroups() {
  return useQuery({
    queryKey: ["groups"],
    queryFn: groupsApi.list,
    staleTime: 60_000,
  });
}
